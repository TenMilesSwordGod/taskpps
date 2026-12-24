import type { RunResponse, TaskStatus } from '@/types';

/** 终态任务状态集合 */
const TERMINAL_TASK_STATUS: Record<string, boolean> = {
  success: true,
  failed: true,
  skipped: true,
  cancelled: true,
};

/**
 * 将 SSE 推送的任务状态合并到 run 数据中。
 *
 * Issue #61: useRun 每 3s refetch 会覆盖 queryClient 缓存中的 SSE 更新，
 * 因此在组件层用 useMemo 重新合并，确保 UI 始终反映最新状态。
 * 防护：服务端已是终态时不回退到非终态的 SSE 状态（SSE 断连重连期间可能过期）。
 *
 * 2026-12: 从 RunDetailPage 抽到共享模块，流水线详情页的节点状态叠加复用同一合并语义，
 * 避免两处对「终态不可回退」的规则分叉。
 */
export function mergeTaskStatuses(
  run: RunResponse | undefined,
  statusMap: Record<string, TaskStatus>,
): RunResponse | undefined {
  if (!run || !statusMap || !Object.keys(statusMap).length) return run;
  let changed = false;
  const tasks = run.tasks.map((t) => {
    const newStatus = statusMap[t.task_name];
    if (!newStatus || newStatus === t.status) return t;
    // Issue #99: 服务端已是终态时，不回退到任何 SSE 状态（含过期的终态），
    // 避免手动切换最终版本后，陈旧 SSE 覆盖任务状态。
    if (TERMINAL_TASK_STATUS[t.status]) return t;
    changed = true;
    return { ...t, status: newStatus };
  });
  return changed ? { ...run, tasks } : run;
}
