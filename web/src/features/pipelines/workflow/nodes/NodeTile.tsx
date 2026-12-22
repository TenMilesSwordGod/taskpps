import type { ComponentType, ReactNode } from 'react';
import { NodeResizer } from '@xyflow/react';
import { cn } from '@/lib/utils';
import { useReadOnly } from './ReadOnlyContext';
import { useWorkflowActions } from '../WorkflowActionsContext';
import { NodeActionsToolbar } from './NodeActionsToolbar';
import { WORKFLOW_TILE } from '../nodeMetrics';

type TileIcon = ComponentType<{
  className?: string;
  strokeWidth?: number | string;
  'aria-hidden'?: boolean | 'true' | 'false';
}>;

interface NodeTileProps {
  /** React Flow 节点 id（用于悬浮工具条回调）；独立单测可为空 */
  nodeId?: string;
  /** data-node-kind 值，保持既有测试/样式契约 */
  kind: string;
  title: string;
  subtitle?: ReactNode;
  /** 副标题的 title 原文（subtitle 为 ReactNode 时不能直接当 title 属性） */
  subtitleTitle?: string;
  icon: TileIcon;
  /** 图标分类色，来自 nodeMeta 的 chart token 类 */
  iconClassName?: string;
  /** 图标 wrapper 的 title（如「CMD · Shell 命令」），保留可读的类型说明 */
  iconTitle?: string;
  selected?: boolean;
  /** 瓦片右下角的角标（如 when 条件标记） */
  badge?: ReactNode;
  /** 额外的 data-* 属性（data-task-type / data-variant 等） */
  attrs?: Record<string, string | undefined>;
  /** 端口（Handle）节点 */
  handles: ReactNode;
  /** 是否允许悬浮工具条里的「添加下一步」 */
  allowAddNext?: boolean;
  /** 独立单测传入 data 时可能没有 id，工具条回调退化为空操作即可 */
  showToolbar?: boolean;
}

/**
 * n8n 式图标瓦片节点外壳（v13 2026-12-21）
 *
 * 为什么抽出来：Task 与 PostChild 的视觉结构完全相同 —— 80px 圆角瓦片（图标居中）+
 * 瓦片下方居中名称（14px/600）与副标题（12px muted）+ hover/选中环 + 上方悬浮工具条。
 * v10 的文本卡片把命令摘要塞在卡内，在 LTR 布局下会抢名称的层级；n8n 参考的做法是
 * 瓦片只放图标、文字放在瓦片外，因此名称/摘要成为第二阅读层而不是卡片边框里的小字。
 *
 * 保留 NodeResizer：bug44 契约要求任务节点具备可调整尺寸的 resize 控制元素；
 * 视觉上仍由 workflow.css 控制为 hover/选中才显形，静置时与 n8n 瓦片一致。
 */
export function NodeTile({
  nodeId,
  kind,
  title,
  subtitle,
  subtitleTitle,
  icon: Icon,
  iconClassName,
  iconTitle,
  selected,
  badge,
  attrs,
  handles,
  allowAddNext = true,
  showToolbar = true,
}: NodeTileProps) {
  const readOnly = useReadOnly();
  const actions = useWorkflowActions();

  return (
    <div
      data-testid="workflow-node"
      data-node-kind={kind}
      data-readonly={readOnly ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      {...attrs}
      className="group/node relative flex h-full w-full min-w-0 flex-col items-center overflow-visible text-center"
    >
      {!readOnly && (
        <NodeResizer
          minWidth={WORKFLOW_TILE.taskSize}
          minHeight={112}
          lineClassName="workflow-resize-line"
          handleClassName="workflow-resize-handle"
        />
      )}
      {handles}

      {/* 瓦片：保持 n8n 的白/黑方卡 + 轻阴影；选中用 4px 系统蓝柔环而非粗描边 */}
      <div
        // v18 (2026-12-22，用户反馈节点显示太拥挤): 80×80 方形瓦片改为 104×80 宽瓦片，
        // 宽度引用 WORKFLOW_TILE.taskSize 与 Handle/布局保持一致；高度不变。
        style={{ width: WORKFLOW_TILE.taskSize }}
        className={cn(
          'relative mt-1 flex h-20 shrink-0 items-center justify-center rounded-[22px] border bg-card shadow-[var(--shadow-soft)] transition-[border-color,box-shadow,transform] duration-150',
          selected
            ? 'border-ring ring-4 ring-ring/20 shadow-[var(--shadow-float)]'
            : 'border-border/80 hover:-translate-y-0.5 hover:border-ring/40 hover:shadow-[var(--shadow-float)]',
        )}
      >
        <span
          className={cn('flex items-center justify-center', iconClassName)}
          title={iconTitle}
        >
          <Icon className="size-8" strokeWidth={1.6} aria-hidden="true" />
        </span>
        {badge}
      </div>

      {/* 标签：与 n8n 一致放在瓦片下方，居中、单行省略、完整文本在 title。
          v14: 节点盒宽=瓦片宽 80，标签固定 116px 居中溢出（左右各 18px），避免 Handle/连线
          被标签宽度撑出的空白隔开；容器 padding 18 正好容纳该溢出。
          v18: 瓦片/节点盒宽 104，标签 140px，溢出仍为 18px。 */}
      <div
        className="mt-1.5 flex shrink-0 flex-col items-center gap-0.5"
        style={{ width: WORKFLOW_TILE.labelWidth }}
      >
        <span
          className="w-full truncate text-center text-[14px] font-semibold leading-5 text-foreground"
          title={title}
        >
          {title}
        </span>
        {subtitle && (
          <span
            className="w-full truncate text-center text-xs leading-4 text-muted-foreground"
            title={subtitleTitle ?? (typeof subtitle === 'string' ? subtitle : undefined)}
          >
            {subtitle}
          </span>
        )}
      </div>

      {showToolbar && !readOnly && !actions.readOnly && (
        <NodeActionsToolbar nodeId={nodeId ?? ''} allowAddNext={allowAddNext} />
      )}
    </div>
  );
}
