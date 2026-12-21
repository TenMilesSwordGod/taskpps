import { memo } from 'react';
import { useNodeId } from '@xyflow/react';
import type { TaskYAML, TaskType } from '@/types';
import { POST_VARIANT_META, taskSummary } from '../nodeMeta';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';
import { NodeTile } from './NodeTile';
import { WORKFLOW_TILE } from '../nodeMetrics';

interface EditorPostChildNodeData {
  task?: TaskYAML;
  taskType?: TaskType;
  postVariant?: 'on_fail' | 'on_success' | 'always';
  parentTaskId?: string;
  [key: string]: unknown;
}

/**
 * Post 子节点（v13 2026-12-21，第六轮 n8n 式画布）
 *
 * 为什么改：与普通任务共享 NodeTile 图标瓦片视觉，差异只由「分支图标 + 分类色 + 副标题前缀」
 * 表达（失败时 / 成功时 / 始终）。这样画布上所有任务级节点同构，n8n 式的图标识别成立；
 * 不再整卡染色，也不给节点加彩色左条。
 * 端口随 LTR 布局改到左侧输入；data-node-kind / data-variant / 中文时机标签契约保持不变。
 */
function EditorPostChildNode({ data, selected }: { data: EditorPostChildNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const nodeId = useNodeId();
  const task = data.task;
  const taskName = task?.name || 'Post Task';
  const variant = data.postVariant || 'on_fail';
  const meta = POST_VARIANT_META[variant];
  const VariantIcon = meta.icon;
  const summary = taskSummary(task, data.taskType);

  return (
    <NodeTile
      nodeId={nodeId}
      kind="post-child"
      title={taskName}
      subtitle={
        <>
          <span>{meta.tag}</span>
          <span> · {summary}</span>
        </>
      }
      subtitleTitle={`${meta.tag} · ${summary}`}
      icon={VariantIcon}
      iconClassName={meta.colorClass}
      iconTitle={meta.tag}
      selected={selected}
      allowAddNext={false}
      handles={<WorkflowHandle id="in" type="target" position="left" readOnly={readOnly} style={{ top: WORKFLOW_TILE.taskCenterY }} />}
      attrs={{ 'data-variant': variant, 'data-collapsed': 'false' }}
    />
  );
}

export default memo(EditorPostChildNode);
