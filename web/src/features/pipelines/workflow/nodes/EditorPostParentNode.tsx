import { memo } from 'react';
import { NodeResizer, useNodeId } from '@xyflow/react';
import { TriangleAlertIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';
import { NodeActionsToolbar } from './NodeActionsToolbar';

interface EditorPostParentNodeData {
  label?: string;
  parentTaskId?: string;
  collapsed?: boolean;
  childrenCount?: number;
  [key: string]: unknown;
}

/**
 * Post 父容器端口（仅 in）
 *
 * v3 (2026-07): Handle 是 React Flow 边锚点，只读/折叠时移除会导致
 * SubPipeline→Post 的路由连线消失；只读时透明且不可连接。
 * v4 (2026-07): in 端口改到顶部，与 TB 布局一致。
 * v8 (2026-12): 端口样式统一走 WorkflowHandle（语义 token + 只读透明）。
 * v13 (2026-12-21，LTR): in 端口改到左侧，接收来自子流水线的 post 路由边。
 */
function PostParentHandles({ readOnly }: { readOnly: boolean }) {
  return (
    // v23: 与 SubPipeline 一致，分组锚点默认隐藏，hover/选中/拖线才显形，减少常驻圆点
    <WorkflowHandle
      id="in"
      type="target"
      position="left"
      readOnly={readOnly}
      secondary
    />
  );
}

/**
 * Post 父容器节点（v13 2026-12-21，第六轮 n8n 式画布）
 *
 * 为什么改：与 SubPipeline 同一套透明分组 + 36px 标题栏（警告三角图标 + 中性标题），
 * LTR 下作为子流水线右侧的后置分支分组；选中系统蓝 ring；新增悬浮工具条（属性/删除）。
 * 折叠态保持小卡片（与任务瓦片一致的圆角/轻阴影）。
 */
function EditorPostParentNode({ id, data, selected }: { id: string; data: EditorPostParentNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const nodeId = useNodeId();
  const label = data.label || 'Post';
  const collapsed = data.collapsed === true;
  const selectedClass = selected && 'ring-2 ring-ring/25';

  if (collapsed) {
    return (
      <div
        data-testid="workflow-node"
        data-node-kind="post-parent"
        data-readonly={readOnly ? 'true' : 'false'}
        data-selected={selected ? 'true' : 'false'}
        data-collapsed="true"
        className={cn(
          // v23: 与 SubPipeline 一致，折叠后是 n8n Canvas Groups 的白底细边 header 卡片。
          'group/node relative flex h-full w-full min-h-8 min-w-[140px] items-center gap-2 rounded-[10px] border border-border/70 bg-card px-2.5 text-left shadow-[var(--shadow-soft)]',
          selected ? 'border-ring ring-2 ring-ring/25' : 'hover:border-ring/35',
        )}
      >
        {!readOnly && (
          <NodeResizer
            minWidth={140}
            minHeight={32}
            lineClassName="workflow-resize-line"
            handleClassName="workflow-resize-handle"
          />
        )}
        <PostParentHandles readOnly={readOnly} />
        <TriangleAlertIcon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold leading-[18px] text-foreground" title={label}>
          {label}
        </span>
        {!readOnly && <NodeActionsToolbar nodeId={nodeId ?? id} />}
      </div>
    );
  }

  return (
    <div
      data-testid="workflow-node"
      data-node-kind="post-parent"
      data-readonly={readOnly ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      data-collapsed="false"
      className={cn(
        // v23: 与 SubPipeline 同一套 n8n Canvas Groups 语言——浅灰 body + 白 header，去掉大描边框。
        'group/container relative h-full w-full min-h-[100px] rounded-[12px] bg-muted transition-[background-color,box-shadow] duration-150 hover:bg-muted/80',
        selectedClass,
      )}
    >
      {!readOnly && (
        <NodeResizer
          minWidth={240}
          minHeight={120}
          lineClassName="workflow-resize-line"
          handleClassName="workflow-resize-handle"
        />
      )}
      <PostParentHandles readOnly={readOnly} />

      {/* 标题：h-9 (36px) 与 nodeMetrics.headerHeight 对齐
          v23: 与 SubPipeline 共用「inset 白色 header 卡片 + 灰色组底」的 n8n Canvas Groups 层次。 */}
      <div className="absolute inset-x-1 top-1 flex h-8 items-center gap-1.5 rounded-[8px] border border-border/60 bg-card px-2.5 shadow-[var(--shadow-soft)]">
        <TriangleAlertIcon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold leading-[18px] text-foreground" title={label}>
          {label}
        </span>
      </div>
      {!readOnly && <NodeActionsToolbar nodeId={nodeId ?? id} />}
    </div>
  );
}

export default memo(EditorPostParentNode);
