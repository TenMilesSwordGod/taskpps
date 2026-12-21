import { useId, useMemo } from 'react';
import { FolderKanban } from 'lucide-react';
import type { PipelineSummary, ProjectResponse, RunResponse } from '@/types';
import {
  aggregateProjectOverview,
  countVisibleStatuses,
} from '@/features/dashboard/dashboardInsights';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/app/empty-state';
import { cn } from '@/lib/utils';

interface OverviewPanelProps {
  /** 全量项目 / 流水线 / 运行：用于项目概览的真实聚合 */
  projects: ProjectResponse[];
  pipelines: PipelineSummary[];
  runs: RunResponse[];
  /** 按当前项目筛选后的运行：状态分布随趋势卡的项目选择一起收窄 */
  scopedRuns: RunResponse[];
  /** 当前筛选范围的可读名称（全部项目 / 某项目名） */
  scopeLabel: string;
  loading?: boolean;
  selectedProject: string;
  onSelectProject: (projectId: string) => void;
  className?: string;
}

/**
 * 项目与状态概览（v10 2026-12-18，Apple × Vercel/Linear 去 AI 感重设计）
 *
 * 为什么把 v9 的两张卡合并为一张：
 * - v9 右侧「项目概览 + 运行状态分布」两张带边框卡片堆叠，是用户指出的“每个区域都要有容器”的
 *   通用 AI 仪表盘结构；Apple/Linear 更倾向一张安静的表面，用留白与一条 hairline 组织两个层级；
 * - 上半回答“哪个项目健康度如何、点哪个项目收窄走势”，下半回答“当前范围里状态构成”；
 *   两段共享同一个 selectedProject/scopeLabel，信息上与左侧走势卡形成一组，而不是两块拼图。
 *
 * 视觉规则（v10）：
 * - 去掉项目行圆点、彩色 icon、选中蓝 ring；选中只保留中性 wash（bg-secondary），
 *   aria-pressed 继续表达状态，键盘 focus-visible ring 用 Apple 蓝；
 * - 进度条只用 2px 前景色 track/fill（单色数据读数），成功/失败计数只将失败数字标红；
 * - 状态分布不再画多色堆叠条/Stepper，改为「7px 语义色点 + 文字 + 等宽计数」的 2 列清单，
 *   颜色只做语义辅助，标签与计数始终可读（Web Interface Guidelines：不能只靠颜色）。
 *
 * 聚合口径（v11 沿用）：
 * - aggregateProjectOverview：任务成功率 = success / (任务总数 - skipped)，无任务返回 null 显示「—」；
 * - countVisibleStatuses：只展示真实 count>0 的状态，顺序固定，空数据由安静空态承担；
 * - 所有数字都由 useMemo 从真实 projects/pipelines/runs 派生，不硬编码、不补假数据。
 */
export function OverviewPanel({
  projects,
  pipelines,
  runs,
  scopedRuns,
  scopeLabel,
  loading = false,
  selectedProject,
  onSelectProject,
  className,
}: OverviewPanelProps) {
  const projectTitleId = useId();
  const statusTitleId = useId();

  const projectRows = useMemo(
    () => aggregateProjectOverview(projects, pipelines, runs),
    [projects, pipelines, runs],
  );
  const statusEntries = useMemo(() => countVisibleStatuses(scopedRuns), [scopedRuns]);
  const statusTotal = scopedRuns.length;
  const statusSummary = statusEntries.map((entry) => `${entry.label} ${entry.count}`).join('，');

  return (
    <Card className={cn('flex h-full min-h-0 flex-col gap-0 py-0', className)}>
      <section
        aria-labelledby={projectTitleId}
        className="flex min-h-0 flex-1 flex-col"
      >
        <CardHeader className="gap-1 px-6 pt-4 pb-1.5">
          <h2
            id={projectTitleId}
            className="font-heading text-[17px] leading-snug font-semibold tracking-[-0.018em] text-card-foreground"
          >
            项目概览
          </h2>
          <CardDescription className="text-[13px]">
            任务成功率 · 点击项目筛选走势
          </CardDescription>
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col justify-center px-3 pb-1.5">
          {loading ? (
            <div className="flex flex-col gap-2 px-1" aria-hidden="true">
              {[0, 1].map((row) => (
                <div key={row} className="flex flex-col gap-1.5 rounded-xl px-3 py-1">
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-3.5 w-24" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Skeleton className="h-0.5 flex-1 rounded-full" />
                    <Skeleton className="h-3 w-8" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                </div>
              ))}
            </div>
          ) : projectRows.length === 0 ? (
            <EmptyState
              compact
              icon={FolderKanban}
              title="暂无项目"
              description="注册项目并运行流水线后显示健康度"
            />
          ) : (
            <div className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
              {projectRows.map((row) => {
                const active = selectedProject === row.id;
                return (
                  <button
                    key={row.id}
                    type="button"
                    aria-pressed={active}
                    title={active ? `取消筛选 ${row.name}` : `按 ${row.name} 筛选走势与分布`}
                    onClick={() => onSelectProject(active ? 'all' : row.id)}
                    className={cn(
                      'flex w-full flex-col gap-1 rounded-xl px-3 py-1 text-left transition-colors outline-none',
                      'hover:bg-secondary/70 focus-visible:ring-[3px] focus-visible:ring-ring/30',
                      active && 'bg-secondary',
                    )}
                  >
                    <span className="flex min-w-0 items-center justify-between gap-3">
                      <span className="truncate text-[13px] leading-5 font-medium text-foreground">
                        {row.name}
                      </span>
                      <span className="shrink-0 font-mono text-[12px] leading-5 tabular-nums text-muted-foreground">
                        {row.pipelineCount} 流水线 · {row.runCount} 运行
                      </span>
                    </span>
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className="h-0.5 min-w-8 flex-1 overflow-hidden rounded-full bg-muted"
                      >
                        <span
                          className="block h-full rounded-full bg-foreground"
                          style={{ width: `${row.taskRate ?? 0}%` }}
                        />
                      </span>
                      <span className="w-8 shrink-0 text-right font-mono text-[12px] leading-5 font-medium tabular-nums text-foreground">
                        <span className="sr-only">任务成功率 </span>
                        {row.taskRate == null ? '—' : `${row.taskRate}%`}
                      </span>
                      <span className="shrink-0 font-mono text-[12px] leading-5 tabular-nums text-muted-foreground">
                        成功 <span className="text-foreground">{row.successCount}</span> · 失败{' '}
                        <span className={cn(row.failedCount > 0 && 'text-destructive')}>
                          {row.failedCount}
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </CardContent>
      </section>

      <Separator className="bg-border/70" />

      <section aria-labelledby={statusTitleId} className="flex flex-col px-6 pt-2.5 pb-1.5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2
            id={statusTitleId}
            className="font-heading text-[17px] leading-snug font-semibold tracking-[-0.018em] text-card-foreground"
          >
            状态分布
          </h2>
          <CardDescription className="tabular-nums">
            {loading ? '加载中…' : `${scopeLabel} · ${statusTotal} 条运行`}
          </CardDescription>
        </div>
        {loading ? (
          <div className="mt-2.5 grid grid-cols-2 gap-x-6 gap-y-1" aria-hidden="true">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="flex items-center justify-between gap-2">
                <Skeleton className="h-3 w-14" />
                <Skeleton className="h-3 w-5" />
              </div>
            ))}
          </div>
        ) : statusEntries.length === 0 ? (
          <p className="mt-2 text-[13px] text-muted-foreground">暂无运行记录</p>
        ) : (
          <ul
            aria-label={`${scopeLabel}运行状态分布：${statusSummary}`}
            className="mt-2.5 grid grid-cols-2 gap-x-6 gap-y-1"
          >
            {statusEntries.map((entry) => (
              <li
                key={entry.status}
                data-status={entry.status}
                className="flex items-center justify-between gap-2 text-[13px]"
              >
                <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className={cn('size-[7px] shrink-0 rounded-full', entry.dotClass)}
                  />
                  <span className="truncate">{entry.label}</span>
                </span>
                <span className="shrink-0 font-mono text-[13px] leading-5 font-medium tabular-nums text-foreground">
                  {entry.count}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Card>
  );
}
