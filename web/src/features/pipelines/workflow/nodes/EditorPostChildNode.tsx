import { memo } from 'react';
import { cn } from '@/lib/utils';
import type { TaskYAML, TaskType } from '@/types';
import { POST_VARIANT_META, taskSummary } from '../nodeMeta';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';

interface EditorPostChildNodeData {
  task?: TaskYAML;
  taskType?: TaskType;
  postVariant?: 'on_fail' | 'on_success' | 'always';
  parentTaskId?: string;
  [key: string]: unknown;
}

/**
 * Post 子容器节点（v10 2026-12，对齐 Railway deployment canvas 卡片）
 *
 * 为什么改：旧版整卡彩色底 + 3px 左色条，会让 Post 子任务被误读为「失败/成功状态」；
 * 现在与普通任务卡完全同构：1px 发丝边 + 8px 圆角 + 平直纸面/深灰底、无阴影；
 * 触发时机用 12px 中性文本（失败时 / 成功时 / 始终）+ 14px 墨线图标表达，不使用语义色装饰；
 * 标题 13px/600、命令 12px mono muted 单行省略 + title；选中态统一墨蓝 ring。
 */
function EditorPostChildNode({ data, selected }: { data: EditorPostChildNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const task = data.task;
  const taskName = task?.name || 'Post Task';
  const variant = data.postVariant || 'on_fail';
  const style = POST_VARIANT_META[variant];
  const VariantIcon = style.icon;
  const summary = taskSummary(task, data.taskType);

  return (
    <div
      data-testid="workflow-node"
      data-node-kind="post-child"
      data-variant={variant}
      data-readonly={readOnly ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      className={cn(
        // v12 (2026-12-18): 与普通任务同构的白/黑卡 + 轻浮层阴影；选中用系统蓝 ring（Apple focus）。
        'relative flex h-full w-full min-h-[44px] min-w-[220px] flex-col justify-center gap-0.5 rounded-xl border border-border bg-card px-3 py-1.5 text-left shadow-[var(--shadow-soft)] transition-[border-color,box-shadow] duration-150',
        selected ? 'border-ring ring-2 ring-ring/25 shadow-[var(--shadow-soft)]' : 'hover:border-ring/35',
      )}
    >
      {/* v3 (2026-07): Handle 是 React Flow 边锚点，只读时不能移除；透明且不可连接 */}
      {/* v4 (2026-07): in 端口改到顶部，与 TB 布局一致 */}
      {/* v8 (2026-12): 端口样式统一走 WorkflowHandle */}
      <WorkflowHandle
        id="in"
        type="target"
        position="top"
        readOnly={readOnly}
      />

      {/* 标题行：触发时机图标 + 中性时机文本 + 任务名（不使用语义色装饰） */}
      <div className="flex min-w-0 items-center gap-1.5">
        <VariantIcon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <span className="shrink-0 text-xs leading-4 text-muted-foreground">{style.tag}</span>
        <span className="shrink-0 text-xs leading-4 text-muted-foreground/40" aria-hidden="true">/</span>
        {/* v2 (2026-07): 超长任务名撑爆节点宽度（与 EditorTaskNode 同类问题），加 ellipsis */}
        <span
          className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-[18px] text-foreground"
          title={taskName}
        >
          {taskName}
        </span>
      </div>

      {/* 命令行：12px mono muted 单行省略 + title 全文 */}
      <div className="flex min-w-0 items-center pl-5">
        <span
          className="min-w-0 flex-1 truncate font-mono text-xs leading-4 text-muted-foreground"
          title={summary || undefined}
        >
          {summary || '—'}
        </span>
      </div>
    </div>
  );
}

export default memo(EditorPostChildNode);
