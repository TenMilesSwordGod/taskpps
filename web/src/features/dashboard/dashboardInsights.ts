import type { PipelineSummary, ProjectResponse, RunResponse, RunStatus } from '@/types';

/**
 * 仪表盘右侧真实数据面板的聚合口径（v11 2026-12，参考 Prefect Dashboard 的右侧操作面板）
 *
 * 为什么单独放在非组件模块：
 * - 项目健康度与运行状态分布是纯统计口径，和 React 渲染解耦才能直接做单测、被复用于其他页面，
 *   也符合 react-refresh 对组件文件只导出组件的约束（ESLint 因此不会告警）；
 * - 所有数字只从真实 projects / pipelines / runs 派生，不在组件里硬编码或补默认假数据。
 */

export interface ProjectOverviewRow {
  id: string;
  name: string;
  pipelineCount: number;
  runCount: number;
  successCount: number;
  failedCount: number;
  taskRate: number | null;
}

const UNASSIGNED_PROJECT_ID = '__unassigned__';
const UNASSIGNED_PROJECT_NAME = '未归属项目';

/**
 * 为什么任务成功率口径与趋势图保持一致：
 * success / (任务总数 - skipped)，分母为 0 时返回 null，让界面显示「—」而不是伪造 0%，
 * 避免把“没有任务数据”误读成“全部失败”。
 */
function summarizeTaskRate(runs: RunResponse[]): number | null {
  let pass = 0;
  let denom = 0;
  for (const run of runs) {
    const summary = run.task_summary ?? {};
    const total = Object.values(summary).reduce((a, b) => a + b, 0);
    const skipped = summary.skipped ?? 0;
    pass += summary.success ?? 0;
    denom += Math.max(0, total - skipped);
  }
  return denom > 0 ? Math.round((pass / denom) * 100) : null;
}

/**
 * 聚合项目概览数据（v11 2026-12）
 * 为什么以 projects 为底再补 pipelines / runs 中出现的 project_id：
 * - 正常情况项目都已注册；极端情况（注册列表暂时缺一项）也不能悄悄吞掉带该 id 的真实运行；
 * - project_id 为 null 的历史运行/流水线归到「未归属项目」一行，保证运行总数对得上；
 * - 排序采用运行数 → 流水线数 → 名称，让运行负载最高的项目先出现在窄面板里。
 */
export function aggregateProjectOverview(
  projects: ProjectResponse[],
  pipelines: PipelineSummary[],
  runs: RunResponse[],
): ProjectOverviewRow[] {
  const names = new Map<string, string>();
  for (const project of projects) names.set(project.id, project.name);
  for (const pipeline of pipelines) {
    if (pipeline.project_id && !names.has(pipeline.project_id)) {
      names.set(pipeline.project_id, pipeline.project_name || pipeline.project_id);
    }
  }
  for (const run of runs) {
    if (run.project_id && !names.has(run.project_id)) {
      names.set(run.project_id, run.project_name || run.project_id);
    }
    if (!run.project_id && !names.has(UNASSIGNED_PROJECT_ID)) {
      names.set(UNASSIGNED_PROJECT_ID, UNASSIGNED_PROJECT_NAME);
    }
  }
  for (const pipeline of pipelines) {
    if (!pipeline.project_id && !names.has(UNASSIGNED_PROJECT_ID)) {
      names.set(UNASSIGNED_PROJECT_ID, UNASSIGNED_PROJECT_NAME);
    }
  }

  const rows: ProjectOverviewRow[] = [];
  for (const [id, name] of names) {
    const projectPipelines = pipelines.filter((p) =>
      id === UNASSIGNED_PROJECT_ID ? !p.project_id : p.project_id === id,
    );
    const projectRuns = runs.filter((r) =>
      id === UNASSIGNED_PROJECT_ID ? !r.project_id : r.project_id === id,
    );
    rows.push({
      id,
      name,
      pipelineCount: projectPipelines.length,
      runCount: projectRuns.length,
      successCount: projectRuns.filter((r) => r.status === 'success').length,
      failedCount: projectRuns.filter((r) => r.status === 'failed').length,
      taskRate: summarizeTaskRate(projectRuns),
    });
  }
  return rows.sort(
    (a, b) =>
      b.runCount - a.runCount ||
      b.pipelineCount - a.pipelineCount ||
      a.name.localeCompare(b.name, 'zh-CN'),
  );
}

export interface StatusSpec {
  status: RunStatus;
  label: string;
  dotClass: string;
}

export interface StatusDistributionEntry extends StatusSpec {
  count: number;
}

/**
 * 运行状态的展示顺序与语义色（v11 2026-12）
 * 为什么用完整类名映射而不是动态拼 `bg-${status}`：Tailwind 只生成源码中出现的字面量类；
 * 同时让色点/堆叠条复用同一语义 token（success/destructive/warning/info/muted），不写 hex。
 * v10 (2026-12-18): 状态分布改用「色点 + 文字 + 等宽计数」，不再画多色堆叠条/比例条；
 * barClass 随之移除，dotClass 继续用真实语义色，颜色只做辅助，标签与计数始终可读。
 */
const STATUS_ORDER: StatusSpec[] = [
  { status: 'success', label: '成功', dotClass: 'bg-success' },
  { status: 'failed', label: '失败', dotClass: 'bg-destructive' },
  { status: 'partial', label: '部分完成', dotClass: 'bg-warning' },
  { status: 'running', label: '运行中', dotClass: 'bg-info' },
  { status: 'cancelled', label: '已取消', dotClass: 'bg-muted-foreground/50' },
  { status: 'pending', label: '等待中', dotClass: 'bg-muted-foreground/35' },
];

/**
 * 统计真实存在的运行状态（v11 2026-12）
 * 为什么只返回 count > 0 的状态：
 * - 参考 Prefect Dashboard 的 Status 分布只展示实际发生的类别（真实 24 条种子运行：
 *   成功 18 / 失败 3 / 部分完成 2 / 已取消 1，没有运行中/等待中），0 值状态只会徒增噪声与误导；
 * - 顺序固定，数量变化时图例不来回跳；空数据返回空数组由界面显示 Empty。
 */
export function countVisibleStatuses(runs: RunResponse[]): StatusDistributionEntry[] {
  const counts = new Map<RunStatus, number>();
  for (const run of runs) counts.set(run.status, (counts.get(run.status) ?? 0) + 1);
  return STATUS_ORDER.flatMap((spec) => {
    const count = counts.get(spec.status) ?? 0;
    return count > 0 ? [{ ...spec, count }] : [];
  });
}
