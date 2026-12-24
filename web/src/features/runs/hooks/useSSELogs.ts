import { useState, useEffect, useRef, useCallback } from 'react';

import type { TaskStatus } from '@/types';

export interface LogEntry {
  /** 全局自增序列号，保证同毫秒内多条日志 key 唯一 */
  seq: number;
  taskName: string;
  content: string;
  timestamp: number;
}

/** 任务状态变更事件 */
export interface TaskStatusUpdate {
  task_name: string;
  status: TaskStatus;
}

/**
 * v2 (2026-12): SSE 流的真实生命周期状态。
 *
 * 为什么不再只用 connected 布尔值：
 * - 运行结束（done 事件）时服务端主动结束流，旧逻辑把 connected 置 false 后
 *   界面仍显示「连接已断开，重连中…」，对已完成运行是误导（实际不会重连）；
 * - 初始建连与断线重连也需要区分，否则首屏会短暂展示错误的断开文案；
 * - connected 继续保留给既有调用与测试，streamState 只补充语义。
 */
export type SSEStreamState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'done';

/** 日志最大行数（DOM 性能保护） */
const MAX_LOG_LINES = 50000;

/**
 * v14 (2026-12): SSE 日志批处理窗口（ms）。
 *
 * 为什么批量合并再 setState：
 * - 服务端可能每秒推送几十到上百条日志事件，旧实现每条事件都触发一次整页
 *   （RunDetailPage + LogViewer 虚拟列表分析/偏移计算）重渲染；
 * - 缓冲最多 50ms 统一提交，既保证日志肉眼实时（≤50ms），又把渲染次数压到
 *   每秒最多约 20 次；`done` / 断线 / 清空 / 卸载时同步冲刷或丢弃缓冲，避免
 *   丢最后几行或把旧日志带进下一次连接。
 */
export const LOG_FLUSH_INTERVAL_MS = 50;

/** 全局日志序列号（模块级，避免 hook 重 mount 后 seq 回零导致冲突） */
let globalSeq = 0;

/** SSE 重连基础延迟（ms），实际延迟 = base * 2^attempt，上限 10s */
const RECONNECT_BASE_DELAY = 1000;
const RECONNECT_MAX_DELAY = 10000;

/** SSE 实时日志 hook */
export function useSSELogs(runId: string | undefined) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [connected, setConnected] = useState(false);
  // v2 (2026-12): 初始有 runId 视为即将建连，避免首帧短暂显示断开
  const [streamState, setStreamState] = useState<SSEStreamState>(
    runId ? 'connecting' : 'idle',
  );
  const [taskStatusMap, setTaskStatusMap] = useState<Record<string, TaskStatus>>({});
  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef(0);
  const runIdRef = useRef(runId);
  runIdRef.current = runId;
  // v14 (2026-12): 待提交日志缓冲与批处理定时器（见 LOG_FLUSH_INTERVAL_MS 注释）
  const pendingLogsRef = useRef<LogEntry[]>([]);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelPendingFlush = useCallback(() => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  }, []);

  const flushPendingLogs = useCallback(() => {
    cancelPendingFlush();
    const pending = pendingLogsRef.current;
    if (pending.length === 0) return;
    pendingLogsRef.current = [];
    setLogs((prev) => {
      const next = [...prev, ...pending];
      if (next.length <= MAX_LOG_LINES) return next;
      // 按 task 保留：每个 task 保留最后 N 行，避免顺序执行时
      // 前面 task 的日志被全局 slice 完全丢弃（"无匹配日志"问题）
      const buckets = new Map<string, LogEntry[]>();
      for (const l of next) {
        if (!buckets.has(l.taskName)) buckets.set(l.taskName, []);
        buckets.get(l.taskName)!.push(l);
      }
      const perTask = Math.max(1, Math.floor((MAX_LOG_LINES * 0.75) / buckets.size));
      const kept: LogEntry[] = [];
      for (const arr of buckets.values()) {
        kept.push(...arr.slice(-perTask));
      }
      kept.sort((a, b) => a.seq - b.seq);
      return kept;
    });
  }, [cancelPendingFlush]);

  const scheduleLogFlush = useCallback(() => {
    if (flushTimerRef.current !== null) return;
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null;
      flushPendingLogs();
    }, LOG_FLUSH_INTERVAL_MS);
  }, [flushPendingLogs]);

  const connect = useCallback(() => {
    const currentRunId = runIdRef.current;
    if (!currentRunId) return;

    setStreamState('connecting');

    // 清理旧连接
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }

    const es = new EventSource(`/api/runs/${currentRunId}/logs?follow=true`);
    eventSourceRef.current = es;

    es.onopen = () => {
      setConnected(true);
      setStreamState('connected');
      reconnectAttemptRef.current = 0;
    };

    es.addEventListener('log', (e) => {
      const data = e.data as string;
      if (!data) return;
      const colonIndex = data.indexOf(': ');
      const taskName = colonIndex > 0 ? data.substring(0, colonIndex) : '';
      const raw = colonIndex > 0 ? data.substring(colonIndex + 2) : data;

      // 按换行拆分，保留空行（日志空行有意义），去掉 \r
      const cleanRaw = raw.replace(/\r/g, '');
      const lines = cleanRaw.split('\n');
      // 仅去除 split 产生的末尾空元素，保留中间空行
      while (lines.length > 1 && lines[lines.length - 1] === '') {
        lines.pop();
      }
      if (lines.length === 0) return;

      // v14 (2026-12): 先入缓冲再定时批量提交，seq 在入缓冲时分配以保持全局严格递增
      for (const content of lines) {
        pendingLogsRef.current.push({
          seq: ++globalSeq,
          taskName,
          content,
          timestamp: Date.now(),
        });
      }
      scheduleLogFlush();
    });

    es.addEventListener('status', (e) => {
      const data = e.data as string;
      if (!data) return;
      try {
        const update: TaskStatusUpdate = JSON.parse(data);
        setTaskStatusMap((prev) => ({ ...prev, [update.task_name]: update.status }));
      } catch {
        // ignore malformed status events
      }
    });

    es.addEventListener('done', () => {
      // v14 (2026-12): 正常结束前同步提交尚未落盘的缓冲日志，避免最后一屏日志丢失
      flushPendingLogs();
      setConnected(false);
      // done 是服务端正常结束（运行已终态），不是断线：记录为 done 供 UI 展示真实状态
      setStreamState('done');
      es.close();
      eventSourceRef.current = null;
    });

    es.onerror = () => {
      setConnected(false);
      // 只有异常断开才进入重连流程，UI 据此展示「连接已断开，重连中…」
      setStreamState('reconnecting');
      es.close();
      eventSourceRef.current = null;

      // Issue #66: 重连时清空已有日志和 taskStatusMap。
      // 服务端 SSE 不支持断点续传，每次连接都从 position 0 重发全部日志。
      // 若不清空，重连后旧日志 + 重发日志 = 全部重复。
      // v14 (2026-12): 丢弃未提交缓冲并取消定时提交，避免重连清空后又被旧缓冲写回
      cancelPendingFlush();
      pendingLogsRef.current = [];
      setLogs([]);
      setTaskStatusMap({});

      // 指数退避重连
      const attempt = reconnectAttemptRef.current++;
      const delay = Math.min(RECONNECT_BASE_DELAY * 2 ** attempt, RECONNECT_MAX_DELAY);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = setTimeout(() => connect(), delay);
    };
  }, [cancelPendingFlush, flushPendingLogs, scheduleLogFlush]);

  useEffect(() => {
    // 2026-12：流水线详情页会在「同一次执行结束 / 日志弹窗开关」时切换 runId，
    // 旧实现不在 runId 变化时清空 logs/taskStatusMap，重连后服务端从 position 0
    // 重发全部日志，造成同屏重复行或把上一 run 的状态带到新 run。统一在切换时作废旧状态。
    cancelPendingFlush();
    pendingLogsRef.current = [];
    setLogs([]);
    setTaskStatusMap({});
    setConnected(false);
    if (!runId) {
      setStreamState('idle');
      return;
    }
    setStreamState('connecting');
    connect();

    return () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      cancelPendingFlush();
      pendingLogsRef.current = [];
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      setConnected(false);
    };
  }, [runId, connect, cancelPendingFlush]);

  const clearLogs = useCallback(() => {
    cancelPendingFlush();
    pendingLogsRef.current = [];
    setLogs([]);
  }, [cancelPendingFlush]);

  /** Issue #99: 主动重连 SSE，用于外部触发（如切换最终版本后刷新日志） */
  const reconnect = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    setConnected(false);
    setStreamState(runIdRef.current ? 'connecting' : 'idle');
    cancelPendingFlush();
    pendingLogsRef.current = [];
    setLogs([]);
    setTaskStatusMap({});
    reconnectAttemptRef.current = 0;
    connect();
  }, [connect, cancelPendingFlush]);

  return { logs, connected, streamState, clearLogs, taskStatusMap, reconnect };
}
