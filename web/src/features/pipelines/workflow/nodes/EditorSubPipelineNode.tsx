import { memo, useCallback } from 'react';
import { useReactFlow, NodeResizer, useNodeId } from '@xyflow/react';
import { ChevronDownIcon, ChevronUpIcon, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';
import { applyCollapse } from '../collapse';
import { NodeActionsToolbar } from './NodeActionsToolbar';
import { useNodeRunState } from '../RunStatusContext';
import { NodeRunBadge } from './NodeRunBadge';

interface EditorSubPipelineNodeData {
  label?: string;
  executionStrategy?: string;
  maxConcurrentTasks?: number;
  collapsed?: boolean;
  childrenCount?: number;
  atomicCount?: number;
  /** v17 (2026-12-21): 是否配置了 post 钩子（yamlToNodes 派生）；无 post 时 post 端口降级为次要端口按需显形 */
  hasPost?: boolean;
  [key: string]: unknown;
}

/**
 * SubPipeline 容器端口组
 *
 * v4 (2026-07): 与 EditorTaskNode 同理 —— Handle 是 React Flow 边的锚点，
 * 只读/折叠时不能移除，否则连线消失；只读时透明且不可连接。
 * v5 (2026-07): 端口方位改为 上 in / 下 out，与 TB 布局一致，消除两侧绕线。
 * v8 (2026-12): 端口样式统一走 WorkflowHandle（语义 token + 只读透明）。
 * v13 (2026-12-21，LTR): 恢复 左 in / 右 out / 右偏下 post，与任务瓦片端口同侧。
 * v17 (2026-12-21，用户反馈圆点太多太密): 无 post 配置的容器不再常显 post 圆点——
 * 仅当 hasPost 为真（有 Post 父容器连线语义）时常显，否则作为次要端口 hover/选中/拖线才显形。
 */
function SubPipelineHandles({ readOnly, hasPost }: { readOnly: boolean; hasPost: boolean }) {
  return (
    <>
      {/* v23 (2026-12-22，用户反馈丑/圆点太密): n8n Canvas Groups 的分组本身不常显端口；
          我们的分组 in/out 是 subpipeline 依赖的锚点，保留 DOM/连线但改为次要端口，
          只在 hover / 选中 / 拖线时显形，静态画布只留下任务与 START/END 的圆点。 */}
      <WorkflowHandle id="in" type="target" position="left" readOnly={readOnly} secondary />
      <WorkflowHandle id="out" type="source" position="right" readOnly={readOnly} secondary />
      <WorkflowHandle
        id="post"
        type="source"
        position="right"
        readOnly={readOnly}
        secondary={!hasPost}
        style={{ top: 'calc(50% + 18px)' }}
      />
    </>
  );
}

/**
 * SubPipeline 可编辑容器节点（v13 2026-12-21，第六轮 n8n 式画布）
 *
 * 为什么改：
 * - 画布改为 LTR 后，子流水线成为横向「分组泳道」；保留 v10.2 的透明分组 + 标题 hairline
 *   （不再套 Card，避免 Card 套 Card），只把标题栏高度对齐 nodeMetrics 的 36px；
 * - 分组标题 13px/600 + 图标；调度策略仍用 12px 中性文本；折叠按钮保留在标题右侧；
 * - 选中用系统蓝 ring；新增 n8n 式悬浮工具条（属性/删除，不带添加下一步）。
 */
function EditorSubPipelineNode({ id, data, selected }: { id: string; data: EditorSubPipelineNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const runState = useNodeRunState(id);
  const label = data.label || 'SubPipeline';
  const strategy = data.executionStrategy || 'sequential';
  const maxParallel = data.maxConcurrentTasks;
  const selectedClass = selected && 'ring-2 ring-ring/25';
  const collapsed = data.collapsed === true;
  // v17: 只有真正配置了 post 的容器才常显第三个端口，避免每个分组右侧都挂两个圆点
  const hasPost = data.hasPost === true;

  const { setNodes } = useReactFlow();
  const nodeId = useNodeId();

  // v3 (2026-07): 折叠/展开按钮点击处理
  // 通过 useReactFlow().setNodes 直接操作 store，避免通过 data 传递回调导致的闭包问题
  // v4 (2026-07): 统一走 applyCollapse —— 折叠时隐藏后代节点、保存原尺寸供展开恢复
  const handleToggleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation(); // 防止触发节点选中
      setNodes((nds) => {
        const nextCollapsed = nds.find((n) => n.id === id)?.data?.collapsed !== true;
        return applyCollapse(nds, id, nextCollapsed);
      });
    },
    [id, setNodes],
  );

  const strategyText = strategy === 'parallel'
    ? `并行 ${maxParallel || '∞'}`
    : '顺序';

  if (collapsed) {
    const summaryText = data.childrenCount
      ? `${data.childrenCount} 个任务${data.atomicCount ? ` · ${data.atomicCount} 原子` : ''}`
      : null;
    return (
      <div
        data-testid="workflow-node"
        data-node-kind="subpipeline"
        data-readonly={readOnly ? 'true' : 'false'}
        data-selected={selected ? 'true' : 'false'}
        data-collapsed="true"
        className={cn(
          // v23 (2026-12-22，对齐 n8n 2.31 Canvas Groups): 折叠组是白底细边的 header 卡片，
          // 不再是圆角过大的圆角按钮；hover 只提亮边框，不位移。
          'group/node relative flex h-full w-full min-h-8 min-w-[160px] items-center gap-2 rounded-[10px] border border-border/70 bg-card px-2.5 text-left shadow-[var(--shadow-soft)]',
          selected ? 'border-ring ring-2 ring-ring/25' : 'hover:border-ring/35',
        )}
      >
        {!readOnly && (
          <NodeResizer
            minWidth={160}
            minHeight={32}
            lineClassName="workflow-resize-line"
            handleClassName="workflow-resize-handle"
          />
        )}
        <SubPipelineHandles readOnly={readOnly} hasPost={hasPost} />
        <Layers className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <span className="min-w-0 shrink truncate text-[13px] font-semibold leading-[18px] text-foreground" title={label}>
          {label}
        </span>
        {runState ? <NodeRunBadge state={runState} variant="inline" className="shrink-0" /> : null}
        {summaryText && (
          <span className="shrink-0 text-xs leading-4 text-muted-foreground">{summaryText}</span>
        )}
        {!readOnly && (
          <button
            type="button"
            aria-label="展开节点"
            title="展开"
            className="collapse-toggle ml-auto flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            data-collapsed="true"
            onClick={handleToggleClick}
          >
            <ChevronDownIcon className="size-3.5" aria-hidden="true" />
          </button>
        )}
        {!readOnly && <NodeActionsToolbar nodeId={nodeId ?? id} />}
      </div>
    );
  }

  return (
    <div
      data-testid="workflow-node"
      data-node-kind="subpipeline"
      data-readonly={readOnly ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      data-collapsed="false"
      data-strategy={strategy}
      className={cn(
        // v23 (2026-12-22，对齐 n8n 2.31 Canvas Groups 官方截图): 展开组不再是「大透明描边框」，
        // 而是浅灰画布区域 + 顶部白色 header 卡片。灰底让白色任务卡片跳出来，
        // 去掉外描边/过大圆角后画布不再像线框稿，层级从「卡片套卡片」变为「画布上的便签区」。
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
      <SubPipelineHandles readOnly={readOnly} hasPost={hasPost} />

      {/* 标题栏：h-9 (36px) 与 nodeMetrics.headerHeight 对齐，布局据此为子节点留位
          v23: 视觉上是 inset 1px 的白色 8px 圆角 header 卡片（h-8+top-1 共 36px），
          灰色组底从它背后透出 1px，形成 n8n Canvas Groups 的「白 header + 灰 body」层次。 */}
      <div className="absolute inset-x-1 top-1 flex h-8 items-center gap-1.5 rounded-[8px] border border-border/60 bg-card px-2.5 shadow-[var(--shadow-soft)]">
        <Layers className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <span
          className="min-w-0 flex-1 truncate text-[14px] font-semibold leading-[18px] text-foreground"
          title={label}
        >
          {label}
        </span>
        {runState ? <NodeRunBadge state={runState} variant="inline" className="shrink-0" /> : null}
        <span className="shrink-0 text-[11.5px] leading-4 text-muted-foreground">
          {strategyText}
        </span>
        {!readOnly && (
          <button
            type="button"
            aria-label="折叠节点"
            title="折叠"
            className="collapse-toggle flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            data-collapsed="false"
            onClick={handleToggleClick}
          >
            <ChevronUpIcon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>
      {!readOnly && <NodeActionsToolbar nodeId={nodeId ?? id} />}
    </div>
  );
}

export default memo(EditorSubPipelineNode);
