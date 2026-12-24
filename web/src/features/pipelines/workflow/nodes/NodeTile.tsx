import type { ComponentType, ReactNode } from 'react';
import { NodeResizer } from '@xyflow/react';
import { cn } from '@/lib/utils';
import { useReadOnly } from './ReadOnlyContext';
import { useWorkflowActions } from '../WorkflowActionsContext';
import { NodeActionsToolbar } from './NodeActionsToolbar';
import { WORKFLOW_NODE_SIZES, WORKFLOW_TILE } from '../nodeMetrics';
import { WorkflowNodeHoverCard } from './NodeHoverCard';
import type { NodeHoverInfo } from '../nodeHover';
import type { TaskStatus } from '@/types';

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
  icon: TileIcon;
  /** 图标分类色，来自 nodeMeta 的 chart token 类 */
  iconClassName?: string;
  /**
   * v24 (2026-12-22，用户反馈命令全是省略号): 节点自身不再直接展示命令；
   * hover 时由自定义信息卡展示完整命令与条件/重试/环境变量等概览。
   */
  hoverInfo?: NodeHoverInfo;
  selected?: boolean;
  /** 瓦片右下角的角标（如 when 条件标记） */
  badge?: ReactNode;
  /**
   * 2026-12：运行状态小条（挂在卡片下边框上）。
   * 单独作为插槽传入，不写进 node.data，避免被 YAML 序列化。
   */
  runBadge?: ReactNode;
  /** 2026-12：节点运行状态，仅用于运行中/失败卡片的静态/动效强调 */
  runStatus?: TaskStatus;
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
  icon: Icon,
  iconClassName,
  hoverInfo,
  selected,
  badge,
  runBadge,
  runStatus,
  attrs,
  handles,
  allowAddNext = true,
  showToolbar = true,
}: NodeTileProps) {
  const readOnly = useReadOnly();
  const actions = useWorkflowActions();

  const tile = (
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
          minHeight={WORKFLOW_NODE_SIZES.task.height}
          lineClassName="workflow-resize-line"
          handleClassName="workflow-resize-handle"
        />
      )}
      {handles}

      {/* 卡片：v21 (2026-12-22，用户反馈组件丑、要求直接对齐 n8n) 对齐 n8n 默认节点：
          96×96 方形卡片、8px 小圆角、1.5px 低对比边框、无 iOS 式悬浮位移/大阴影；
          卡片只放 40px 图标，名称/摘要放到卡片下方，避免「白色大圆角胶囊」的割裂感。
          选中态按 n8n 用柔和光圈而不是粗描边；hover 不位移，保持画布稳定。 */}
      <div
        data-node-card="true"
        data-run-status={runStatus}
        style={{ width: WORKFLOW_TILE.taskSize, height: WORKFLOW_TILE.taskSize }}
        className={cn(
          'workflow-node-card relative flex shrink-0 items-center justify-center rounded-[8px] border-[1.5px] bg-card transition-[border-color,box-shadow] duration-150',
          runStatus === 'running' && 'workflow-node-card--running',
          selected
            ? 'border-ring/50 ring-[6px] ring-ring/15'
            : runStatus === 'running'
              ? 'border-info/45'
              : runStatus === 'failed'
                ? 'border-destructive/45'
                : 'border-border',
        )}
      >
        <span className={cn('flex items-center justify-center', iconClassName)}>
          <Icon className="size-10" strokeWidth={1.5} aria-hidden="true" />
        </span>
        {badge}
        {runBadge ? (
          // v2 (2026-12-24): 外层用 flex 去掉 inline 基线下方的空隙，让小条真正骑在卡片下边框上
          // （像用户描述的电阻挂在边框线上）；-bottom-1 探出 4px，label 间隙为 6px，仍余 2px。
          <div className="absolute -bottom-1 left-1/2 z-10 flex -translate-x-1/2">{runBadge}</div>
        ) : null}
      </div>

      {/* 标签：与 n8n 一致放在卡片下方；v21 对齐 n8n 的 description：
          名称 14px/medium 允许折行最多 2 行（line-clamp-2，保留完整名称 title），
          摘要 12px 单行省略；min-h-10 让单行名称的摘要也与两行名称节点对齐。
          v14: 节点盒宽=瓦片宽 80，标签固定 116px 居中溢出（左右各 18px），避免 Handle/连线
          被标签宽度撑出的空白隔开；容器 padding 18 正好容纳该溢出。
          v18: 瓦片/节点盒宽 104，标签 140px，溢出仍为 18px。
          v21: 卡片 96，标签 140px，溢出 22px（容器 padding 22）。
          v23 (2026-12-22，用户反馈丑/要求按 n8n 审美重做): 画布拿满宽度后 fitView 约 84%，
          14px 名称在屏幕上只有 11.8px；把流内字号提到 16px/13px，屏幕约 13.5px/11px，
          与 n8n 节点 14px 名称 + 12px 副标题的视觉比例一致（卡片仍 96px，标签区
          2×20px + 16px 仍在 160px 节点盒内，不撑破布局）。 */}
      <div
        className="mt-1.5 flex shrink-0 flex-col items-center gap-0.5"
        style={{ width: WORKFLOW_TILE.labelWidth }}
      >
        {/* v24: 去掉原生 title 提示，避免与自定义悬浮信息卡同时出现；完整信息以悬浮卡为准。
            保留 data-node-label 供 e2e/辅助技术定位名称（不用 title 属性）。 */}
        <span
          data-node-label="true"
          className="line-clamp-2 min-h-10 w-full break-words text-center text-[16px] font-medium leading-5 text-foreground"
        >
          {title}
        </span>
        {subtitle && (
          <span className="w-full truncate text-center text-[13px] leading-4 text-muted-foreground">
            {subtitle}
          </span>
        )}
      </div>

      {showToolbar && !readOnly && !actions.readOnly && (
        <NodeActionsToolbar nodeId={nodeId ?? ''} allowAddNext={allowAddNext} />
      )}
    </div>
  );
  return hoverInfo ? (
    <WorkflowNodeHoverCard info={hoverInfo}>{tile}</WorkflowNodeHoverCard>
  ) : (
    tile
  );
}
