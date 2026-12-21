import { memo } from 'react';
import { cn } from '@/lib/utils';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';

interface EditorStartEndNodeData {
  variant: 'start' | 'end';
  [key: string]: unknown;
}

/**
 * Start / End 哨兵节点 — 胶囊形（v10 2026-12）
 *
 * 为什么改（参考 Railway / GitHub Actions graph）：
 * - 入口点用唯一墨蓝强调色，出口点中性圆点，不再用 success 绿（避免被误读为已通过状态）；
 * - 字号 12px 等宽大写字；文字用于 YAML/CLI 技术术语 START/END（sentinel），
 *   按 W4 例外条款保留英文并在交付说明中记录语言政策；
 * - 边框 1px 发丝线、平直纸面底、无阴影；选中统一墨蓝 ring。
 * v8 (2026-12): 去硬编码颜色，改用 success/muted/primary 语义 token；
 *   Handle 统一走 WorkflowHandle（只读透明但保留锚点）。
 * v12 (2026-12-18，第五轮 Apple × Vercel/Linear 去 AI 感)：
 *   入口/出口改为安静中性小胶囊（11px mono），START 只保留一枚 6px 系统蓝点作为入口信号；
 *   选中用 Apple 蓝 ring；不再让 START 整字/整点带主色，避免画布两端像按钮。
 */
function EditorStartEndNode({ data, selected }: { data: EditorStartEndNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const isStart = data.variant === 'start';

  return (
    <div
      data-testid="workflow-node"
      data-node-kind="start-end"
      data-variant={data.variant}
      data-readonly={readOnly ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-border bg-card/90 px-3 py-1 font-mono text-[11px] font-semibold uppercase leading-4 tracking-[0.06em] text-muted-foreground shadow-[var(--shadow-soft)] backdrop-blur-sm transition-[border-color,box-shadow] duration-150',
        selected ? 'border-ring ring-2 ring-ring/25' : 'hover:border-ring/35',
      )}
    >
      <span
        className={cn(
          'size-1.5 shrink-0 rounded-full',
          isStart ? 'bg-ring' : 'bg-muted-foreground/45',
        )}
        aria-hidden="true"
      />
      <span>{isStart ? 'START' : 'END'}</span>

      {/* v2 (2026-07): Handle 是 React Flow 边锚点，只读时不能移除，
          否则 START→Pipeline / Pipeline→END 的连线消失；透明且不可连接。
          v3 (2026-07): start 的 out 改到底部、end 的 in 改到顶部，与 TB 布局一致 */}
      {isStart ? (
        <WorkflowHandle id="out" type="source" position="bottom" readOnly={readOnly} />
      ) : (
        <WorkflowHandle id="in" type="target" position="top" readOnly={readOnly} />
      )}
    </div>
  );
}

export default memo(EditorStartEndNode);
