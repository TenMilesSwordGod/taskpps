import { memo, useCallback } from 'react';
import { useReactFlow, NodeResizer } from '@xyflow/react';
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react';
import { Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';
import { applyCollapse } from '../collapse';

interface EditorSubPipelineNodeData {
  label?: string;
  executionStrategy?: string;
  maxConcurrentTasks?: number;
  collapsed?: boolean;
  childrenCount?: number;
  atomicCount?: number;
  [key: string]: unknown;
}

/**
 * SubPipeline 容器端口组
 *
 * v4 (2026-07): 与 EditorTaskNode 同理 —— Handle 是 React Flow 边的锚点，
 * 只读/折叠时不能移除，否则连线消失；只读时透明且不可连接。
 * v5 (2026-07): 端口方位改为 上 in / 下 out，与 TB 布局一致，消除两侧绕线。
 * v8 (2026-12): 端口样式统一走 WorkflowHandle（语义 token + 只读透明）。
 */
function SubPipelineHandles({ readOnly }: { readOnly: boolean }) {
  return (
    <>
      {/* In 端口 — 顶部（接收上游容器） */}
      <WorkflowHandle id="in" type="target" position="top" readOnly={readOnly} />

      {/* Out 端口 — 底部（连向下游容器） */}
      <WorkflowHandle id="out" type="source" position="bottom" readOnly={readOnly} />

      {/* Post 端口 — 底部偏右（与 out 错开） */}
      <WorkflowHandle
        id="post"
        type="source"
        position="bottom"
        readOnly={readOnly}
        style={{ left: '75%', transform: 'translateX(-50%)' }}
      />
    </>
  );
}

/**
 * SubPipeline 可编辑容器节点（v10 2026-12，参考 Railway 分组框）
 *
 * 为什么改：
 * - 参考 Railway deployment canvas：分组框是「细虚线边 + 12px 中性标题」的框，不填大色块、不粗描边；
 * - 组标题 13px/600 中性墨色，策略（顺序 / 并行 N）改为 12px 中性文本，不再用彩色胶囊；
 * - 选中时变为墨蓝实线 + 2px ring；卡片仍为 8px 圆角实线，形成「虚线组框 > 实线卡片」两级层级；
 * - 折叠态保留展开按钮与自动摘要（applyCollapse 写入 childrenCount），三端口契约不变。
 * v12 (2026-12-18，第五轮 Apple × Vercel/Linear 去 AI 感)：
 *   - 组框从虚线改为 hairline 实线 + 极浅中性底（Apple/Linear 的“结构若隐若现”），去掉整行灰底标题栏；
 *   - 选中改用 Apple 系统蓝 ring；折叠小卡片与任务卡同构（白/黑卡 + 轻阴影）；策略文本保持中性。
 */
function EditorSubPipelineNode({ id, data, selected }: { id: string; data: EditorSubPipelineNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const label = data.label || 'SubPipeline';
  const strategy = data.executionStrategy || 'sequential';
  const maxParallel = data.maxConcurrentTasks;
  // v10 (2026-12): 组框静态为中性虚线；选中切换为墨蓝实线 + 2px ring
  // v11 (2026-12): 对齐 v9 cobalt 选中环（20%）与组框实线；保留旧类名契约（border-primary + ring-2）
  // v10.2 (2026-12-18，Impeccable nested-cards)：组框不再做成卡片（去边框/底色），选中只画系统蓝 ring；
  // 分组感由标题下的 hairline 与间距提供（Linear “Structure should be felt not seen”）。
  const selectedClass = selected && 'ring-2 ring-ring/25';
  const collapsed = data.collapsed === true;

  const { setNodes } = useReactFlow();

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

  // v9 (2026-12): 角标从 SEQ/PAR(N) 改为可理解的中文策略文本；v10 去掉彩色胶囊，只留中性文本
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
          'relative flex h-full w-full min-h-8 min-w-[160px] items-center gap-2 rounded-xl border border-border bg-card px-2.5 text-left shadow-[var(--shadow-soft)]',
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
        <SubPipelineHandles readOnly={readOnly} />
        <Layers className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <span className="min-w-0 shrink truncate text-[13px] font-semibold leading-[18px] text-foreground" title={label}>
          {label}
        </span>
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
      <SubPipelineHandles readOnly={readOnly} />

      {/* 标题栏：h-[30px] 与 nodeMetrics.headerHeight 对齐，布局据此为子节点留位 */}
      <div className="absolute inset-x-0 top-0 flex h-[30px] items-center gap-1.5 rounded-t-2xl border-b border-border/50 bg-transparent px-3">
        <Layers className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        {/* v3 (2026-07): 超长子流水线名换行撑破容器（截图验证），改为单行 ellipsis */}
        <span
          className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-[18px] text-foreground"
          title={label}
        >
          {label}
        </span>
        <span className="shrink-0 text-[12px] leading-4 text-muted-foreground">
          {strategyText}
        </span>
        {/* 注意(2026-07): 只读模式下隐藏折叠按钮 */}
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
    </div>
  );
}

export default memo(EditorSubPipelineNode);
