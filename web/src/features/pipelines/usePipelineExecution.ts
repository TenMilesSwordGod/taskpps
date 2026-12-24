import { useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useActiveRun, useLatestRun, useRun } from '@/api/runs';
import { useSSELogs } from '@/features/runs/hooks/useSSELogs';
import { mergeTaskStatuses } from '@/features/runs/mergeTaskStatuses';

const ACTIVE_STATUSES = new Set(['pending', 'running']);

export function isActiveRunStatus(status: string | null | undefined): boolean {
  return !!status && ACTIVE_STATUSES.has(status);
}

interface UsePipelineExecutionOptions {
  projectId?: string | null;
  definitionId?: string;
  enabled: boolean;
  /** 日志弹窗是否打开：关闭时不再为已结束的历史 run 保持 SSE 连接并加载全部日志 */
  logOpen: boolean;
}

/**
 * 流水线详情页的「最新一次执行」数据源（2026-12 新增）。
 *
 * 为什么集中在一个 hook：
 * - 最新 run 摘要与活跃 run 需要轻量轮询来发现外部触发（Cron / API / 其他页面）；
 * - 显示中的 run 需要完整任务状态与 SSE 实时状态/日志；
 * - 只读锁需要「当前这张图展示的 run 是否活跃」与「是否存在更早的活跃 run」两个判断，
 *   细节较多，集中在 hook 里便于测试且页面不膨胀。
 */
export function usePipelineExecution({
  projectId,
  definitionId,
  enabled,
  logOpen,
}: UsePipelineExecutionOptions) {
  const queryClient = useQueryClient();
  const latestQuery = useLatestRun(enabled ? projectId : undefined, enabled ? definitionId : undefined);
  const activeQuery = useActiveRun(enabled ? projectId : undefined, enabled ? definitionId : undefined);

  const latestSummary = latestQuery.data?.items[0];
  const latestRunId = latestSummary?.id;
  const rawRunQuery = useRun(latestRunId);
  const rawRun = rawRunQuery.data;
  const liveFromSummary = isActiveRunStatus(latestSummary?.status) || isActiveRunStatus(rawRun?.status);

  // 只有运行中的 run 或日志弹窗打开时才连 SSE：
  // 打开历史流水线页时不必为几十万行旧日志建立长连接、常驻内存。
  const sseRunId = latestRunId && (liveFromSummary || logOpen) ? latestRunId : undefined;
  const sse = useSSELogs(sseRunId);
  const run = useMemo(
    () => mergeTaskStatuses(rawRun, sse.taskStatusMap ?? {}),
    [rawRun, sse.taskStatusMap],
  );

  const runActive = isActiveRunStatus(run?.status ?? latestSummary?.status);

  // 旧实现担心轮询与 SSE 互相覆盖；这里同样用「服务端终态不回退」的合并语义。
  // 当展示中的 run 从活跃变成终态时，立即刷新活跃 run 查询，避免旧的 active 缓存让页面多锁几秒。
  const runStatus = run?.status;
  useEffect(() => {
    if (!enabled) return;
    if (runStatus && !isActiveRunStatus(runStatus)) {
      void queryClient.invalidateQueries({
        queryKey: ['runs', 'active', projectId ?? null, definitionId ?? null],
      });
    }
  }, [enabled, runStatus, projectId, definitionId, queryClient]);

  const hasActiveRun =
    runActive ||
    // active 查询可能短暂包含刚结束的最新 run；已知它已终态时忽略该条，避免虚假锁定。
    (activeQuery.data?.items ?? []).some(
      (item) => !(item.id === latestRunId && runStatus && !isActiveRunStatus(runStatus)),
    );

  return {
    latestSummary,
    latestRunId,
    run,
    runActive,
    hasActiveRun,
    latestLoading: latestQuery.isLoading,
    logs: sse.logs,
    connected: sse.connected,
    streamState: sse.streamState,
    taskStatusMap: sse.taskStatusMap,
    clearLogs: sse.clearLogs,
    reconnectLogs: sse.reconnect,
  };
}

export type PipelineExecution = ReturnType<typeof usePipelineExecution>;
