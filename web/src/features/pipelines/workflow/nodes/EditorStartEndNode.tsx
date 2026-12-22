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
      {/* v21 (2026-12-22，用户反馈组件丑、要求直接对齐 n8n)：START/END 也使用 n8n 默认节点
          的 96×96 卡片；START 用 n8n trigger 的左 36px 大圆角（右侧仍 8px），END 为普通 8px 卡片；
          去掉自定义 20px 大圆角、悬浮位移和小蓝点，仅保留图标 + 下方名称。 */}
      <div
        data-node-card="true"
        style={{ width: WORKFLOW_TILE.startEndSize, height: WORKFLOW_TILE.startEndSize }}
        className={cn(
          'relative flex shrink-0 items-center justify-center border-[1.5px] bg-card transition-[border-color,box-shadow] duration-150',
          isStart ? 'rounded-l-[36px] rounded-r-[8px]' : 'rounded-[8px]',
          isStart ? 'text-ring' : 'text-muted-foreground',
          selected
            ? 'border-ring/50 ring-[6px] ring-ring/15'
            : 'border-border',
        )}
      >
        <Icon className="size-9" strokeWidth={1.75} aria-hidden="true" />
      </div>
      {/* v23: 与 NodeTile 名称同为 16px（屏幕约 13.5px），避免 START/END 看起来比任务名弱。 */}
      <span className="mt-2 text-[16px] font-medium leading-5 text-foreground">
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
