import { memo } from 'react';
import { useNodeId } from '@xyflow/react';
import { cn } from '@/lib/utils';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';
import { NodeActionsToolbar } from './NodeActionsToolbar';

interface EditorPipelineNodeData {
  label?: string;
  executionStrategy?: string;
  maxConcurrentTasks?: number;
  [key: string]: unknown;
}

/**
 * Pipeline 根容器端口组
 *
 * v5 (2026-07): Handle 是 React Flow 边的锚点，只读时不能移除，
 * 否则 Start→Pipeline→End 的连线全部消失；只读时透明且不可连接。
 * v6 (2026-07): 端口方位改为 上 in / 下 out，与 TB 布局一致。
 * v13 (2026-12-21，LTR): 恢复 左 in / 右 out / 右偏下 post，与根层 Start→Pipeline→End 的横向链一致。
 */
function PipelineHandles({ readOnly }: { readOnly: boolean }) {
  return (
    <>
      <WorkflowHandle id="in" type="target" position="left" readOnly={readOnly} />
      <WorkflowHandle id="out" type="source" position="right" readOnly={readOnly} />
      <WorkflowHandle
        id="post"
        type="source"
        position="right"
        readOnly={readOnly}
        style={{ top: 'calc(50% + 18px)' }}
      />
    </>
  );
}

/**
 * Pipeline 根容器节点（v13 2026-12-21，第六轮 n8n 式画布）
 *
 * 为什么改：页面 h1 已经展示流水线名称，根容器再画一遍大标题/边框只会形成「Card 套 Card」
 * 并压缩画布宽度。n8n 画布没有根分组框；这里将根容器收敛为**不可见工作区**，
 * 仅保留结构（端口、选中 ring、悬浮工具条）和 sr-only 标题供读屏/测试定位。
 * 子流水线分组仍在根容器内部承担可见的分组职责。
 */
function EditorPipelineNode({ data, selected }: { data: EditorPipelineNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const nodeId = useNodeId();
  const label = data.label || 'Pipeline';

  return (
    <div
      data-testid="workflow-node"
      data-node-kind="pipeline"
      data-readonly={readOnly ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      aria-label={label}
      className={cn(
        'group/container relative h-full w-full min-h-[120px] min-w-[220px] rounded-3xl bg-transparent transition-[background-color,box-shadow] duration-150',
        selected ? 'ring-2 ring-ring/25' : 'hover:bg-muted/10',
      )}
    >
      <PipelineHandles readOnly={readOnly} />
      <span className="sr-only">{label}</span>
      {!readOnly && <NodeActionsToolbar nodeId={nodeId ?? '__pipeline__'} />}
    </div>
  );
}

export default memo(EditorPipelineNode);
