import { useEffect, useState } from 'react';
import {
  Ban,
  Check,
  CircleDashed,
  Loader2,
  MinusCircle,
  Terminal,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { TaskStatus } from '@/types';
import type { NodeRunState } from '../RunStatusContext';
import { formatNodeDuration } from './runDuration';

/**
 * 节点运行状态小条（2026-12 新增）
 *
 * 设计要点（用户要求 & n8n 参考）：
 * - 贴在 Task 方块节点下边框上，像电阻一样挂在边框线上，不占布局高度、不推挤节点位置；
 * - 状态用「图标 + 文字」双通道，不只靠颜色；排队 / 运行中 / 终态都显示耗时（排队无耗时）；
 * - hover / focus 时小幅横向展开露出「日志」入口，点击打开居中日志弹窗；
 * - 所有动效 motion-reduce 下关闭。
 *
 * v2 (2026-12-24，用户反馈「和 pipeline 画风不搭」)：
 * - 上一版每个节点都是彩色描边 + 阴影的白色胶囊，整张画布像贴满彩色 badge；改为中性细边、
 *   无阴影的嵌入件，图标承担语义色，成功/排队/跳过/取消的标签与耗时保持中性，
 *   只有运行中（info）与失败（destructive）保留放大语义，让完成态退后、异常态凸显；
 * - SubPipeline 组头改用无容器的 inline 变体，避免白色 header 里再套白色胶囊。
 */

const STATUS_META: Record<
  TaskStatus,
  {
    label: string;
    icon: typeof Check;
    iconClass: string;
    labelClass: string;
    spin?: boolean;
  }
> = {
  pending: {
    label: '排队',
    icon: CircleDashed,
    iconClass: 'text-muted-foreground/70',
    labelClass: 'text-muted-foreground',
  },
  running: {
    label: '运行中',
    icon: Loader2,
    iconClass: 'text-info',
    labelClass: 'text-info',
    spin: true,
  },
  success: {
    label: '成功',
    icon: Check,
    // 成功是已完成态，绿色只留给小图标；标签/耗时保持中性，避免整张画布铺满绿色文字
    iconClass: 'text-success',
    labelClass: 'text-muted-foreground',
  },
  failed: {
    label: '失败',
    icon: X,
    iconClass: 'text-destructive',
    labelClass: 'text-destructive',
  },
  skipped: {
    label: '跳过',
    icon: MinusCircle,
    iconClass: 'text-muted-foreground/60',
    labelClass: 'text-muted-foreground',
  },
  cancelled: {
    label: '取消',
    icon: Ban,
    iconClass: 'text-muted-foreground/60',
    labelClass: 'text-muted-foreground',
  },
};

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

/**
 * 运行中每秒刷新耗时文本。
 * 只有 running 节点开启 interval，避免整张画布每个节点常驻定时器；
 * 依赖 status/startedAt，节点结束即清理定时器。
 */
function useElapsedText(state: NodeRunState): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (state.status !== 'running') return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [state.status, state.startedAt]);

  if (state.status === 'pending') return null;
  if (state.status === 'running') {
    const started = parseTime(state.startedAt);
    return started == null ? null : formatNodeDuration(now - started);
  }
  if (typeof state.durationMs === 'number') return formatNodeDuration(state.durationMs);
  const started = parseTime(state.startedAt);
  const finished = parseTime(state.finishedAt);
  if (started != null && finished != null) return formatNodeDuration(finished - started);
  return null;
}

interface NodeRunBadgeProps {
  state: NodeRunState;
  /** 是否可点击查看日志（Task 节点可点，分组汇总只展示） */
  interactive?: boolean;
  onOpenLog?: (taskName: string) => void;
  /** tag：贴在 Task 卡片底边的中性嵌入件；inline：SubPipeline header 内的无容器状态 */
  variant?: 'tag' | 'inline';
  className?: string;
}

export function NodeRunBadge({
  state,
  interactive = false,
  onOpenLog,
  variant = 'tag',
  className,
}: NodeRunBadgeProps) {
  const meta = STATUS_META[state.status] ?? STATUS_META.pending;
  const Icon = meta.icon;
  const elapsed = useElapsedText(state);
  const canOpenLog = interactive && !state.aggregated && !!state.taskName;
  const isInline = variant === 'inline';
  const baseClass = cn(
    'group/runbadge inline-flex items-center whitespace-nowrap font-medium leading-none',
    isInline
      ? 'h-auto text-[11.5px]'
      : 'h-[18px] rounded-full border border-border bg-card px-1.5 text-[12px]',
    className,
  );
  const content = (
    <>
      <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
        <Icon
          className={cn(
            'shrink-0',
            isInline ? 'size-3' : 'size-3.5',
            meta.iconClass,
            meta.spin && 'animate-spin motion-reduce:animate-none',
          )}
          strokeWidth={2}
          aria-hidden="true"
        />
        <span className={meta.labelClass}>{meta.label}</span>
        {elapsed ? (
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {elapsed}
          </span>
        ) : null}
      </span>
      {canOpenLog ? (
        <span
          className={cn(
            'ml-0 inline-flex max-w-0 shrink-0 items-center gap-1 overflow-hidden opacity-0',
            'transition-[max-width,opacity,margin] duration-150 ease-out',
            'group-hover/runbadge:ml-1.5 group-hover/runbadge:max-w-14 group-hover/runbadge:opacity-100',
            'group-focus-visible/runbadge:ml-1.5 group-focus-visible/runbadge:max-w-14 group-focus-visible/runbadge:opacity-100',
            'text-muted-foreground motion-reduce:transition-none',
          )}
        >
          <Terminal className="size-3 shrink-0" aria-hidden="true" />
          日志
        </span>
      ) : null}
    </>
  );

  if (!canOpenLog) {
    return (
      <span data-testid="node-run-badge" data-run-status={state.status} className={baseClass}>
        {content}
      </span>
    );
  }

  const accessibleLabel = [
    `任务 ${state.taskName}`,
    meta.label,
    elapsed ? `耗时 ${elapsed}` : null,
    '点击查看日志',
  ]
    .filter(Boolean)
    .join('，');

  return (
    <button
      type="button"
      data-testid="node-run-badge"
      data-run-status={state.status}
      aria-label={accessibleLabel}
      className={cn(
        baseClass,
        'nodrag nopan cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
      )}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        // 防止触发 React Flow 的节点点击 → 打开属性面板
        event.stopPropagation();
        if (state.taskName) onOpenLog?.(state.taskName);
      }}
    >
      {content}
    </button>
  );
}

export default NodeRunBadge;
