import { memo } from 'react';
import { Play, Square } from 'lucide-react';
import { cn } from '@/lib/utils';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';
import { WORKFLOW_TILE } from '../nodeMetrics';

interface EditorStartEndNodeData {
  variant: 'start' | 'end';
  [key: string]: unknown;
}

/**
 * Start / End 哨兵节点（v13 2026-12-21，第六轮 n8n 式画布）
 *
 * 为什么改：n8n 画布入口/出口也是「图标瓦片」而不是整行胶囊；v10 的胶囊在 LTR 画布中像按钮，
 * 且与任务瓦片不在同一视觉语法。现在改为 64px 圆角瓦片 + 下方 START/END 标签：
 * - START 用 Play 图标 + 系统蓝小圆点作为入口信号（保留旧测试对 bg-ring 圆点的语义）；
 * - END 用 Square 图标 + 中性灰，不抢主流程注意力；
 * - 端口随 LTR 布局改为 START 右侧 out / END 左侧 in，只读时由 WorkflowHandle 透明。
 * 契约：data-node-kind="start-end" / data-variant / data-readonly / data-selected 保持不变。
 */
function EditorStartEndNode({ data, selected }: { data: EditorStartEndNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const isStart = data.variant === 'start';
  const Icon = isStart ? Play : Square;

  return (
    <div
      data-testid="workflow-node"
      data-node-kind="start-end"
      data-variant={data.variant}
      data-readonly={readOnly ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      className="group/node relative flex h-full w-full flex-col items-center text-center"
    >
      <div
        className={cn(
          'relative mt-1 flex size-16 shrink-0 items-center justify-center rounded-[20px] border border-border/80 bg-card shadow-[var(--shadow-soft)] transition-[border-color,box-shadow,transform] duration-150',
          isStart ? 'text-ring' : 'text-muted-foreground',
          selected
            ? 'border-ring ring-4 ring-ring/20 shadow-[var(--shadow-float)]'
            : 'hover:-translate-y-0.5 hover:border-ring/40 hover:shadow-[var(--shadow-float)]',
        )}
      >
        <Icon className="size-6" strokeWidth={1.75} aria-hidden="true" />
        {isStart && (
          <span
            className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-ring"
            aria-hidden="true"
          />
        )}
      </div>
      <span className="mt-2 text-xs font-medium leading-4 tracking-[0.04em] text-muted-foreground">
        {isStart ? 'START' : 'END'}
      </span>

      {/* v2 (2026-07): Handle 是 React Flow 边锚点，只读时不能移除，
          否则 START→Pipeline / Pipeline→END 的连线消失；透明且不可连接。
          v13 (2026-12-21): 随 LTR 布局改为 START(out) 右 / END(in) 左 */}
      {isStart ? (
        <WorkflowHandle
          id="out"
          type="source"
          position="right"
          readOnly={readOnly}
          style={{ top: WORKFLOW_TILE.startEndCenterY }}
        />
      ) : (
        <WorkflowHandle
          id="in"
          type="target"
          position="left"
          readOnly={readOnly}
          style={{ top: WORKFLOW_TILE.startEndCenterY }}
        />
      )}
    </div>
  );
}

export default memo(EditorStartEndNode);
