import { createContext, useContext } from 'react';
import type { TaskStatus } from '@/types';

/**
 * 单个画布节点的运行态（2026-12 新增）
 *
 * 为什么放独立 context 而不是节点 data：
 * 画布节点 data 会被 nodesToYaml 序列化回 YAML，运行状态属于瞬态信息，
 * 写进 data 会污染配置；因此只按节点 id 注入，不参与编辑数据模型。
 */
export interface NodeRunState {
  status: TaskStatus;
  /** Task 节点对应的运行任务名（子流水线.任务），用于打开该节点日志 */
  taskName?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  durationMs?: number | null;
  /** 分组汇总状态没有单个 taskName，不提供节点日志入口 */
  aggregated?: boolean;
}

export const RunStatusCtx = createContext<Record<string, NodeRunState> | undefined>(undefined);

/** 读取某个画布节点的运行态；无运行记录或节点不在本次执行里时返回 undefined */
export function useNodeRunState(nodeId: string | null | undefined): NodeRunState | undefined {
  const states = useContext(RunStatusCtx);
  if (!nodeId || !states) return undefined;
  return states[nodeId];
}
