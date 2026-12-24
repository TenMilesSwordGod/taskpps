import type { PipelineDetail, RunResponse, TaskStatus } from '@/types';
import { normalizeTopLevelTasks } from '@/utils/normalizePipeline';
import type { NodeRunState } from './workflow/RunStatusContext';

type RunTask = RunResponse['tasks'][number];

const TERMINAL: TaskStatus[] = ['success', 'failed', 'skipped', 'cancelled'];

function aggregateGroup(tasks: RunTask[]): NodeRunState {
  const statuses = tasks.map((task) => task.status);
  let status: TaskStatus;
  if (statuses.includes('failed')) status = 'failed';
  else if (statuses.includes('running')) status = 'running';
  else if (statuses.includes('pending')) status = 'pending';
  else if (statuses.every((value) => value === 'skipped')) status = 'skipped';
  else if (statuses.includes('success')) status = 'success';
  else if (statuses.includes('cancelled')) status = 'cancelled';
  else status = statuses[0] ?? 'pending';

  const starts = tasks
    .map((task) => (task.started_at ? Date.parse(task.started_at) : NaN))
    .filter((value) => Number.isFinite(value));
  const ends = tasks
    .map((task) => (task.finished_at ? Date.parse(task.finished_at) : NaN))
    .filter((value) => Number.isFinite(value));
  const allTerminal = tasks.every((task) => TERMINAL.includes(task.status));
  const durationMs =
    allTerminal && starts.length > 0 && ends.length > 0
      ? Math.max(0, Math.max(...ends) - Math.min(...starts))
      : null;

  return {
    status,
    startedAt: starts.length > 0 ? new Date(Math.min(...starts)).toISOString() : null,
    finishedAt: ends.length > 0 ? new Date(Math.max(...ends)).toISOString() : null,
    durationMs,
    aggregated: true,
  };
}

/**
 * 将一次运行的 task 状态映射到画布节点 id。
 *
 * 为什么按名称映射：画布的节点 id 是确定性的 `__task__<子流水线>.<任务>`（yamlToNodes 契约），
 * 执行记录里的 task_name 也是同一命名；即使 runner 不感知画布，也能在没有 schema 改动的情况下对应。
 * 顶层 tasks 被规范化为同名子流水线，所以用 normalizeTopLevelTasks 后的结构构建分组映射。
 *
 * 运行后被删除/改名的任务：保留映射但画布无此节点，不会显示；
 * 运行后新增的节点：没有状态，不显示小条。
 */
export function buildRunNodeStates(
  run: RunResponse | undefined,
  pipeline: PipelineDetail | undefined,
): Record<string, NodeRunState> | undefined {
  if (!run) return undefined;
  const normalized = pipeline ? normalizeTopLevelTasks(pipeline) : undefined;
  const taskToGroup = new Map<string, string>();
  normalized?.pipelines?.forEach((sub) => {
    sub.tasks?.forEach((task) => {
      taskToGroup.set(`${sub.name}.${task.name}`, sub.name);
    });
  });

  const states: Record<string, NodeRunState> = {};
  const groups = new Map<string, RunTask[]>();
  for (const task of run.tasks) {
    states[`__task__${task.task_name}`] = {
      status: task.status,
      taskName: task.task_name,
      startedAt: task.started_at,
      finishedAt: task.finished_at,
      durationMs: task.duration_ms,
    };
    const groupName = task.subpipeline_name || taskToGroup.get(task.task_name);
    if (groupName) {
      const groupKey = `__pipeline__${groupName}`;
      const list = groups.get(groupKey) ?? [];
      list.push(task);
      groups.set(groupKey, list);
    }
  }
  for (const [groupId, groupTasks] of groups) {
    states[groupId] = aggregateGroup(groupTasks);
  }
  return states;
}
