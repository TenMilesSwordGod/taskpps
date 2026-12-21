import { memo } from 'react';
import { NodeResizer } from '@xyflow/react';
import { cn } from '@/lib/utils';
import type { TaskYAML, TaskType } from '@/types';
import { inferTaskType, taskSummary, taskTypeMeta } from '../nodeMeta';
import { WorkflowHandle } from './WorkflowHandle';
import { useReadOnly } from './ReadOnlyContext';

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
 */
function TaskHandles({ readOnly }: { readOnly: boolean }) {
  return (
    <>
      {/* In 端口 — 顶部（接收上游） */}
      <WorkflowHandle id="in" type="target" position="top" readOnly={readOnly} />

      {/* Out 端口 — 底部（连向下游） */}
      <WorkflowHandle id="out" type="source" position="bottom" readOnly={readOnly} />

      {/* Post 端口 — 底部偏右（与 out 错开，用于挂接 Post） */}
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
 * 可编辑 Task 节点（v10 2026-12，对齐 Railway deployment canvas / GitHub Actions graph）
 *
 * 为什么改（用户要求参考真实开发者工具，收起「编辑设计」）：
 * - 平直纸面/深灰卡片 + 1px 发丝边 + 8px 圆角（rounded-lg）+ 无阴影、无彩色描边/底色；
 * - 标题 13px/600、命令行 12px JetBrains Mono muted 单行省略 + title 全文；
 * - 类型由 14px 墨线图标表达（title 给出「CMD · Shell 命令」中文说明），不再放彩色类型徽章；
 * - when 条件降为同字号中性文本行（不额外加高，节点高度按 withWhenHeight 68）；
 * - 静态结构只用中性 + 单一墨蓝强调（选中边框/ring），不再有红绿黄装饰。
 * 行为/契约不变：data-testid、Handle 位置/id、NodeResizer（始终挂载，hover/选中显形）、折叠渲染、title 全文。
 */
function EditorTaskNode({ data, selected }: { data: EditorTaskNodeData; selected?: boolean }) {
  const readOnly = useReadOnly();
  const task = data.task;
  const taskName = task?.name || 'Task';
  const taskType = data.taskType || inferTaskType(task);
  const meta = taskTypeMeta(taskType);
  const Icon = meta.icon;
  const summary = taskSummary(task, taskType);
  const collapsed = data.collapsed === true;
  // v10 (2026-12): 12px 卡片圆角(rounded-lg=8px) + 墨蓝 1px 边 + 2px 柔 ring
  // v8 (2026-12): 对齐 shadcn Card 语言：默认 1px 边框 + 轻 shadow-xs，选中边框 primary + ring-2
  // v12 (2026-12-18，第五轮 Apple × Vercel/Linear): 主色在 v10 已改为黑白，选中态改用 Apple 系统蓝
  //   focus（border-ring + ring-ring/25）；节点改为带极轻浮层阴影的白/黑卡，避免只有冷线框的“线框图感”。
  const selectedClass = selected && 'border-ring ring-2 ring-ring/25 shadow-[var(--shadow-soft)]';
  const typeHint = `${meta.label} · ${meta.description}`;

  if (collapsed) {
    return (
      <div
        data-testid="workflow-node"
        data-node-kind="task"
        data-task-type={taskType}
        data-readonly={readOnly ? 'true' : 'false'}
        data-selected={selected ? 'true' : 'false'}
        data-collapsed="true"
        className={cn(
          'relative flex h-full w-full min-h-8 min-w-[140px] items-center gap-2 rounded-xl border border-border bg-card px-2.5 text-left shadow-[var(--shadow-soft)]',
          selected ? selectedClass : 'hover:border-ring/35',
        )}
      >
        {!readOnly && (
          <NodeResizer
            minWidth={140}
            minHeight={32}
            lineClassName="workflow-resize-line"
            handleClassName="workflow-resize-handle"
          />
        )}
        <TaskHandles readOnly={readOnly} />
        <span className="flex shrink-0 items-center text-muted-foreground" title={typeHint}>
          <Icon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-[18px] text-foreground" title={taskName}>
          {taskName}
        </span>
      </div>
    );
  }

  return (
    <div
      data-testid="workflow-node"
      data-node-kind="task"
      data-task-type={taskType}
      data-readonly={readOnly ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      data-collapsed="false"
      className={cn(
        'group/node relative flex h-full w-full min-h-[44px] min-w-[220px] flex-col justify-center gap-0.5 rounded-xl border border-border bg-card px-3 py-1.5 text-left shadow-[var(--shadow-soft)] transition-[border-color,box-shadow] duration-150',
        selected ? selectedClass : 'hover:border-ring/35',
      )}
    >
      {!readOnly && (
        <NodeResizer
          minWidth={220}
          minHeight={44}
          lineClassName="workflow-resize-line"
          handleClassName="workflow-resize-handle"
        />
      )}
      <TaskHandles readOnly={readOnly} />

      {/* 标题行：类型墨线图标 + 13px/600 任务名（不再放彩色/花哨类型徽章） */}
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="flex shrink-0 items-center text-muted-foreground" title={typeHint}>
          <Icon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </span>
        {/* v3 (2026-07): 超长任务名会把节点宽度撑爆并溢出父容器（截图验证），
            限制标题最大宽度，超出部分 ellipsis；v10 由 flex-1 + truncate + title 承载 */}
        <span
          className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-[18px] text-foreground"
          title={taskName}
        >
          {taskName}
        </span>
      </div>

      {/* 命令行：12px mono muted 单行省略，title 提供完整命令（不再 slice(0,20)） */}
      <div className="flex min-w-0 items-center pl-5">
        <span
          className="min-w-0 flex-1 truncate font-mono text-xs leading-4 text-muted-foreground"
          title={summary || undefined}
        >
          {summary || '—'}
        </span>
      </div>

      {/* when 条件行：中性等宽文本，节点高度按 nodeMetrics.withWhenHeight 增加，不再溢出 */}
      {task?.when && (
        <div className="flex min-w-0 items-center gap-1 pl-5 font-mono text-xs leading-4" title={task.when}>
          <span className="shrink-0 text-muted-foreground">when</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{task.when}</span>
        </div>
      )}
    </div>
  );
}

export default memo(EditorTaskNode);
