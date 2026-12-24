import { memo } from 'react';
import { NodeResizer, useNodeId } from '@xyflow/react';
import { cn } from '@/lib/utils';
import type { TaskYAML, TaskType } from '@/types';
import { inferTaskType, taskTypeMeta } from '../nodeMeta';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';
import { NodeTile } from './NodeTile';
import { WorkflowNodeHoverCard } from './NodeHoverCard';
import { buildTaskHoverInfo } from '../nodeHover';
import { WORKFLOW_TILE } from '../nodeMetrics';
import { useNodeRunState } from '../RunStatusContext';
import { useWorkflowActions } from '../WorkflowActionsContext';
import { NodeRunBadge } from './NodeRunBadge';

interface EditorTaskNodeData {
  task?: TaskYAML;
  taskType?: TaskType;
  subpipelineName?: string;
  collapsed?: boolean;
  [key: string]: unknown;
}

/**
 * Task 节点端口组
 *
 * v3 (2026-07): Handle 必须始终渲染 —— React Flow 的边依赖 Handle 作为锚点，
 * 原实现只读模式移除 Handle，导致查看模式所有连线消失（压测截图暴露）。
 * 只读时改为透明且不可连接（边仍可正确锚定），折叠态同样需要端口，
 * 否则折叠节点的入/出边也会消失。
 * v4 (2026-07): 端口方位改为 上 in / 下 out，与 TB（从上到下）布局一致。
 * 原左右端口使所有边在节点两侧绕行（截图暴露的交叉/绕线问题）。
 * v8 (2026-12): 端口样式统一走 WorkflowHandle（语义 token + 只读透明）。
 * v13 (2026-12-21，n8n 式 LTR 画布): 主流程改为左→右，端口回到 左 in / 右 out，
 * post 仍在右侧偏下（top 75%）与主输出错开，与 n8n 多输出的竖排语义一致。
 * v17 (2026-12-21，用户反馈圆点太多太密): 移除 Task 的 post 端口 —— YAML schema 只有
 * SubPipeline.pipeline.post 后置钩子，任务级 post 连线会被 nodesToYaml 判为无法映射并报错；
 * 任务节点只保留有语义的 in（左）/ out（右）两端口，避免每个任务右侧叠两个白点。
 */
function TaskHandles({ readOnly, collapsed = false }: { readOnly: boolean; collapsed?: boolean }) {
  // v14 (2026-12-21): Handle 与 80px 瓦片的垂直中心对齐（y=44）；
  // 折叠态节点是横向小卡，Handle 回到默认 50% 居中。
  const centerY = collapsed ? undefined : WORKFLOW_TILE.taskCenterY;
  return (
    <>
      {/* In 端口 — 左侧（接收上游） */}
      <WorkflowHandle id="in" type="target" position="left" readOnly={readOnly} style={centerY != null ? { top: centerY } : undefined} />

      {/* Out 端口 — 右侧（连向下游） */}
      <WorkflowHandle id="out" type="source" position="right" readOnly={readOnly} style={centerY != null ? { top: centerY } : undefined} />
    </>
  );
}

/**
 * 可编辑 Task 节点（v13 2026-12-21，第六轮 n8n 式画布）
 *
 * 为什么改（用户要求画布像 n8n，并确认完整 n8n 编辑器体验）：
 * - v10 的 280×50 文本卡片在 LTR 布局下像 Airflow 文本列表，缺少 n8n 的「图标瓦片」识别性；
 * - 改为 NodeTile：80px 圆角瓦片 + 居中任务类型图标（分类色）+ 瓦片下方名称/命令摘要；
 * - when 条件降为瓦片右上角的「when」小标记（完整条件在 title 与 NDV 输入栏），
 *   不再占用节点高度，也不把条件塞进命令摘要。
 * 行为/契约不变：data-testid、data-node-kind、data-task-type、Handle 位置/id、
 * NodeResizer 始终挂载（hover/选中由 CSS 显形）、折叠渲染、完整命令在 title。
 */
function EditorTaskNode({ data, selected }: { data: EditorTaskNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const nodeId = useNodeId();
  const runState = useNodeRunState(nodeId);
  const actions = useWorkflowActions();
  const task = data.task;
  const taskName = task?.name || 'Task';
  const taskType = data.taskType || inferTaskType(task);
  const meta = taskTypeMeta(taskType);
  const collapsed = data.collapsed === true;
  const whenText = task?.when;
  // v24 (2026-12-22，用户反馈命令全是省略号): 命令从节点下方移到悬浮信息卡；
  // 节点副标题改为任务类型说明，hover/focus 信息卡仍展示完整命令和元信息。
  const hoverInfo = task ? buildTaskHoverInfo(task, taskType) : undefined;

  if (collapsed) {
    const collapsedNode = (
      <div
        data-testid="workflow-node"
        data-node-kind="task"
        data-task-type={taskType}
        data-readonly={readOnly ? 'true' : 'false'}
        data-selected={selected ? 'true' : 'false'}
        data-collapsed="true"
        className={cn(
          'group/node relative flex h-full w-full min-h-8 min-w-[120px] items-center gap-2 rounded-2xl border border-border/80 bg-card px-2.5 text-left shadow-[var(--shadow-soft)]',
          selected
            ? 'border-ring ring-2 ring-ring/25'
            : 'hover:border-ring/40',
        )}
      >
        {!readOnly && (
          <NodeResizer
            minWidth={120}
            minHeight={32}
            lineClassName="workflow-resize-line"
            handleClassName="workflow-resize-handle"
          />
        )}
        <TaskHandles readOnly={readOnly} collapsed />
        <span className={cn('flex shrink-0 items-center', meta.colorClass)}>
          <meta.icon className="size-4" strokeWidth={1.6} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-[18px] text-foreground">
          {taskName}
        </span>
        {runState ? (
          <NodeRunBadge
            state={runState}
            interactive
            onOpenLog={actions.openRunLog}
            className="shrink-0"
          />
        ) : null}
      </div>
    );
    return hoverInfo ? (
      <WorkflowNodeHoverCard info={hoverInfo}>{collapsedNode}</WorkflowNodeHoverCard>
    ) : (
      collapsedNode
    );
  }

  return (
    <NodeTile
      nodeId={nodeId}
      kind="task"
      title={taskName}
      subtitle={meta.description}
      icon={meta.icon}
      iconClassName={meta.colorClass}
      hoverInfo={hoverInfo}
      selected={selected}
      handles={<TaskHandles readOnly={readOnly} />}
      allowAddNext
      runBadge={
        runState ? (
          <NodeRunBadge state={runState} interactive onOpenLog={actions.openRunLog} />
        ) : undefined
      }
      runStatus={runState?.status}
      attrs={{ 'data-task-type': taskType, 'data-collapsed': 'false' }}
      badge={
        whenText ? (
          <>
            <span
              className="absolute -right-1.5 -top-1.5 rounded-full border border-border/80 bg-card px-1.5 text-[11px] font-medium leading-4 text-muted-foreground shadow-xs"
              title={whenText}
            >
              when
            </span>
            <span className="sr-only">{whenText}</span>
          </>
        ) : undefined
      }
    />
  );
}

export default memo(EditorTaskNode);
