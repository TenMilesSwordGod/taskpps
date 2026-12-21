import { Fragment, useId, useMemo } from 'react';
import { Check, X, Loader2, SkipForward, Ban, Clock } from 'lucide-react';
import type { PipelineDetail, TaskRunResponse, TaskStatus } from '@/types';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * v2 (2026-12): 迁移后不再引用 nodeTokens 的固定 hex（该文件归属流水线工作流域），
 * 状态色改用语义 token：浅深主题自动适配，且去掉跨域依赖。
 * - pending 中性灰；running info；success success；failed destructive；skipped warning；cancelled skipped
 * - 圆点内图标使用对应 *-foreground，保证深色主题下浅底状态色上的图标对比度。
 */
const STATUS_DOT_CLASS: Record<TaskStatus, string> = {
  pending: 'bg-muted-foreground text-background',
  running: 'bg-info text-info-foreground',
  success: 'bg-success text-success-foreground',
  failed: 'bg-destructive text-destructive-foreground',
  skipped: 'bg-warning text-warning-foreground',
  cancelled: 'bg-skipped text-skipped-foreground',
};

const STATUS_LABEL: Record<TaskStatus, string> = {
  pending: '待执行',
  running: '执行中',
  success: '成功',
  failed: '失败',
  skipped: '跳过',
  cancelled: '取消',
};

const ICONS: Record<TaskStatus, typeof Check> = {
  pending: Clock,
  running: Loader2,
  success: Check,
  failed: X,
  skipped: SkipForward,
  cancelled: Ban,
};

const NODE_SIZE = 18;
const ICON_SIZE = 10;

type Strategy = 'parallel' | 'sequential';

interface StageNode {
  taskId: string;
  name: string;
  subpipeline: string;
  status: TaskStatus;
  strategy: Strategy;
}

interface StageGroup {
  subpipeline: string;
  strategy: Strategy;
  nodes: StageNode[];
}

interface RunStagePanelProps {
  pipeline?: PipelineDetail;
  taskRuns?: TaskRunResponse[];
}

/** 任务节点：带状态图标的圆点 */
function StageTaskNode({ node }: { node: StageNode }) {
  const label = STATUS_LABEL[node.status];
  const Icon = ICONS[node.status];
  const isRunning = node.status === 'running';
  const tooltip = `${node.subpipeline ? `${node.subpipeline} / ` : ''}${node.name} · ${label}`;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-testid="stage-node"
          data-task-name={node.taskId}
          data-status={node.status}
          role="img"
          aria-label={tooltip}
          tabIndex={0}
          className={cn(
            'inline-flex shrink-0 cursor-default items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
            STATUS_DOT_CLASS[node.status],
          )}
          style={{ width: NODE_SIZE, height: NODE_SIZE }}
        >
          <Icon
            aria-hidden="true"
            size={ICON_SIZE}
            strokeWidth={1.75}
            className={isRunning ? 'animate-spin' : undefined}
          />
        </span>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

/** stage 之间的带箭头连线 */
function ArrowLine() {
  // v2 (2026-12): 用 useId 保证多面板并存时箭头 marker id 不冲突；颜色走语义 token（currentColor）
  const markerId = useId();
  return (
    <svg
      width="20"
      height="10"
      aria-hidden="true"
      className="mx-0.5 shrink-0 text-border"
    >
      <defs>
        <marker
          id={markerId}
          markerWidth="6"
          markerHeight="6"
          refX="5"
          refY="3"
          orient="auto"
          markerUnits="strokeWidth"
        >
          <polygon points="0 0, 6 3, 0 6" fill="currentColor" />
        </marker>
      </defs>
      <line
        x1="0"
        y1="5"
        x2="16"
        y2="5"
        stroke="currentColor"
        strokeWidth={1}
        markerEnd={`url(#${markerId})`}
      />
    </svg>
  );
}

/** 任务之间水平细线 */
function HLine() {
  return <div aria-hidden="true" className="mx-0.5 h-px w-2.5 shrink-0 bg-border" />;
}

/** 并行任务之间垂直细线 */
function VLine() {
  return <div aria-hidden="true" className="h-1.5 w-px shrink-0 bg-border" />;
}

/** 运行历史详情页顶部的小面板：Jenkins Blue Ocean 风格的 stage 级执行图
 * v2 (2026-09): 面板从右侧角落移到标题下方整行 — 原先 maxWidth 520 + 隐藏滚动条，
 *   stage 较多时溢出不可发现；改为撑满容器并保留 thin 滚动条作为溢出提示。
 * v3 (2026-09): 改为进度徽标的悬浮窗内容 — 不再占用头部整行，恢复自然宽度（maxWidth 520），
 *   保留 12px 字号与 thin 滚动条，长流水线在悬浮窗内可横向滚动。
 * v4 (2026-12): shadcn 迁移 — 内联样式改语义 token class；Tooltip 换 Radix；
 *   固定节点尺寸与缩进仍保留内联/常量，避免测试与布局约束依赖 Tailwind 运行时。
 */
export default function RunStagePanel({ pipeline, taskRuns }: RunStagePanelProps) {
  const groups = useMemo<StageGroup[]>(() => {
    const runMap = new Map<string, TaskRunResponse>();
    for (const t of taskRuns ?? []) {
      runMap.set(t.task_name, t);
    }

    const list: StageGroup[] = [];
    const seen = new Set<string>();

    const makeNode = (
      subpipeline: string,
      name: string,
      strategy: Strategy,
    ): StageNode => {
      const taskId = subpipeline ? `${subpipeline}.${name}` : name;
      seen.add(taskId);
      return {
        taskId,
        name,
        subpipeline,
        status: runMap.get(taskId)?.status ?? 'pending',
        strategy,
      };
    };

    if (pipeline?.pipelines) {
      for (const sub of pipeline.pipelines) {
        const strategy: Strategy = sub.config?.execution_strategy === 'parallel' ? 'parallel' : 'sequential';
        const nodes = sub.tasks.map((task) => makeNode(sub.name, task.name, strategy));
        if (nodes.length > 0) {
          list.push({ subpipeline: sub.name, strategy, nodes });
        }
      }
    }

    if (pipeline?.tasks) {
      const nodes = pipeline.tasks.map((task) => makeNode('', task.name, 'sequential'));
      if (nodes.length > 0) {
        list.push({ subpipeline: '默认', strategy: 'sequential', nodes });
      }
    }

    // 兜底：运行记录里有但快照定义里没有的任务
    for (const t of taskRuns ?? []) {
      if (!seen.has(t.task_name)) {
        const dotIdx = t.task_name.indexOf('.');
        const subName = dotIdx > 0 ? t.task_name.slice(0, dotIdx) : '其他';
        const taskName = dotIdx > 0 ? t.task_name.slice(dotIdx + 1) : t.task_name;
        const node: StageNode = {
          taskId: t.task_name,
          name: taskName,
          subpipeline: subName,
          status: t.status,
          strategy: 'sequential',
        };
        const group = list.find((g) => g.subpipeline === subName);
        if (group) {
          group.nodes.push(node);
        } else {
          list.push({ subpipeline: subName, strategy: 'sequential', nodes: [node] });
        }
      }
    }

    return list;
  }, [pipeline, taskRuns]);

  if (groups.length === 0) return null;

  return (
    <div
      data-testid="stage-panel"
      className="inline-flex max-w-[520px] min-w-0 items-center gap-1 overflow-x-auto p-0.5 [scrollbar-width:thin]"
    >
      {groups.map((group, index) => {
        const isParallel = group.strategy === 'parallel';
        const isLastGroup = index === groups.length - 1;
        return (
          <Fragment key={group.subpipeline}>
            <div className="flex shrink-0 flex-col items-center gap-1">
              <div
                data-testid={`stage-tasks-${group.subpipeline}`}
                data-stage-name={group.subpipeline}
                className={cn(
                  'flex items-center',
                  isParallel ? 'flex-col gap-0.5' : 'flex-row',
                )}
              >
                {group.nodes.map((node, nodeIndex) => {
                  const isLast = nodeIndex === group.nodes.length - 1;
                  return (
                    <div
                      key={node.taskId}
                      className={cn('flex items-center', isParallel && 'flex-col')}
                    >
                      <StageTaskNode node={node} />
                      {!isLast && (isParallel ? <VLine /> : <HLine />)}
                    </div>
                  );
                })}
              </div>
              <span className="max-w-[112px] truncate text-xs text-muted-foreground">
                {group.subpipeline}
              </span>
            </div>
            {!isLastGroup && <ArrowLine />}
          </Fragment>
        );
      })}
    </div>
  );
}
