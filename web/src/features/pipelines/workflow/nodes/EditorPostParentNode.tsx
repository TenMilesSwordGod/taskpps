import { memo } from 'react';
import { NodeResizer } from '@xyflow/react';
import { TriangleAlertIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';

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
 */
function PostParentHandles({ readOnly }: { readOnly: boolean }) {
  return (
    <WorkflowHandle
      id="in"
      type="target"
      position="top"
      readOnly={readOnly}
    />
  );
}

/**
 * Post 父容器节点（v10 2026-12，参考 Railway 分组框）
 *
 * 为什么改：旧版整圈红色虚线 + 红字标题，把 destructive 语义误用为静态容器类型色；
 * 现在与 SubPipeline 一样是「虚线中性组框 + 13px 中性标题」，仅保留警告三角图标提示其旁路性质，
 * 不再整圈染色、不再放大色块标题；折叠态为实线小卡片；选中统一墨蓝 ring。
 * v12 (2026-12-18，第五轮 Apple × Vercel/Linear 去 AI 感)：组框改 hairline 实线 + 极浅底、标题栏透明；
 * 折叠卡加轻阴影；选中改用系统蓝 ring（与 SubPipeline 组框一致）。
 */
function EditorPostParentNode({ data, selected }: { data: EditorPostParentNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const label = data.label || 'Post';
  const collapsed = data.collapsed === true;
  // v10.2 (2026-12-18，Impeccable nested-cards)：展开的 Post 组框去边框/底色，选中只画系统蓝 ring。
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
          'relative flex h-full w-full min-h-8 min-w-[140px] items-center gap-2 rounded-xl border border-border bg-card px-2.5 text-left shadow-[var(--shadow-soft)]',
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
        <TriangleAlertIcon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-[18px] text-foreground" title={label}>
          {label}
        </span>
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
        'group/container relative h-full w-full min-h-[100px] min-w-[220px] rounded-2xl bg-transparent transition-[background-color,box-shadow] duration-150 hover:bg-muted/15',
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

      {/* 标题：h-[30px] 与 nodeMetrics.headerHeight 对齐 */}
      <div className="absolute inset-x-0 top-0 flex h-[30px] items-center gap-1.5 rounded-t-2xl border-b border-border/50 bg-transparent px-3">
        <TriangleAlertIcon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-[18px] text-foreground" title={label}>
          {label}
        </span>
      </div>
    </div>
  );
}

export default memo(EditorPostParentNode);
