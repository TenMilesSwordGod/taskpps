import { memo } from 'react';
import { Workflow } from 'lucide-react';
import { cn } from '@/lib/utils';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';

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
 * v8 (2026-12): 端口样式统一走 WorkflowHandle（语义 token + 只读透明）。
 */
function PipelineHandles({ readOnly }: { readOnly: boolean }) {
  return (
    <>
      {/* In 端口（入口）— 顶部 */}
      <WorkflowHandle id="in" type="target" position="top" readOnly={readOnly} />

      {/* Out 端口 — 底部 */}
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
 * Pipeline 根容器节点（v10 2026-12，参考 Railway 画布分组框）
 *
 * 为什么改：旧版是灰虚线 + 12px 灰字，像占位框；v9 曾放大成 16px 粗标题 + PIPELINE 眉标，
 * 偏离真实工具。现在收敛为「12px 圆角细虚线框 + 30px 标题栏（流水线图标 + 13px/600 中性标题）」，
 * 不再放大色块标题/眉标；卡片用 8px 实线，形成虚线组框 > 实线卡片的清晰两级层级。
 * 选中统一墨蓝实线 + ring；只读保留端口锚点（透明）与 data-readonly 标记。
 *
 * v4 (2026-07 / Bug#45): 新增左侧 in 端口，允许 Start(out)→Pipeline(in) 连接
 * v8 (2026-12): 去硬编码颜色，改用 border/primary/muted 语义 token 与公共 Handle。
 * v12 (2026-12-18，第五轮 Apple × Vercel/Linear 去 AI 感)：根容器改 hairline 实线 + 极浅中性底，
 * 标题栏透明；选中改用系统蓝 ring；与子流水线组框保持同一几何层级。
 */
function EditorPipelineNode({ data, selected }: { data: EditorPipelineNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const label = data.label || 'Pipeline';

  return (
    <div
      data-testid="workflow-node"
      data-node-kind="pipeline"
      data-readonly={readOnly ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      className={cn(
        'group/container relative h-full w-full min-h-[120px] min-w-[220px] rounded-2xl bg-transparent transition-[background-color,box-shadow] duration-150 hover:bg-muted/15',
        selected ? 'ring-2 ring-ring/25' : '',
      )}
    >
      <PipelineHandles readOnly={readOnly} />

      {/* 标题：h-[30px] 与 nodeMetrics.headerHeight 对齐 */}
      {/* v2 (2026-07): 超长流水线名溢出容器（截图验证），加 ellipsis 截断 */}
      <div className="absolute inset-x-0 top-0 flex h-[30px] items-center gap-1.5 rounded-t-2xl border-b border-border/50 bg-transparent px-3">
        <Workflow className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <span
          className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-[18px] text-foreground"
          title={label}
        >
          {label}
        </span>
      </div>
    </div>
  );
}

export default memo(EditorPipelineNode);
