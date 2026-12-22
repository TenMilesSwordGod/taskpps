import type { ComponentType } from 'react';
import type { TaskType, TaskYAML } from '@/types';
import { taskSummary, taskTypeMeta } from './nodeMeta';

/**
 * 节点悬浮信息卡的数据模型与 Task → 概览映射（v24 2026-12-22，用户反馈）
 *
 * 为什么从 NodeHoverCard.tsx 拆出：react-refresh 要求组件文件只导出组件；
 * 把纯数据组装函数放在非组件文件里，既能被 Task/PostChild 共用，也不引入新的 lint warning。
 */

type HoverIcon = ComponentType<{
  className?: string;
  strokeWidth?: number | string;
  'aria-hidden'?: boolean | 'true' | 'false';
}>;

export interface NodeHoverRow {
  label: string;
  value: string;
}

export interface NodeHoverInfo {
  title: string;
  /** 例如 CMD · Shell 命令 / 失败时 */
  kindLabel: string;
  icon: HoverIcon;
  iconClassName?: string;
  badge?: string;
  codeLabel?: string;
  code?: string;
  rows?: NodeHoverRow[];
}

interface BuildTaskHoverInfoOptions {
  icon?: HoverIcon;
  iconClassName?: string;
  badge?: string;
  kindLabel?: string;
}

function taskExecutionContent(task: TaskYAML, taskType: TaskType): { label: string; code: string } {
  if (taskType === 'command') {
    return {
      label: '执行命令',
      code: task.command?.trim() || task.commands?.join('\n') || '未配置命令',
    };
  }
  if (taskType === 'steps') {
    const lines = (task.steps ?? []).map((step, index) => `${index + 1}. ${step.run}`);
    return { label: '执行步骤', code: lines.join('\n') || '未配置步骤' };
  }
  return { label: '配置摘要', code: taskSummary(task, taskType) || '未配置' };
}

/**
 * 从 TaskYAML 生成悬浮卡内容；Task 与 PostChild 共用，
 * 差异只由调用方传入的 icon/color/badge 表达（保持画布视觉与卡片身份一致）。
 */
export function buildTaskHoverInfo(
  task: TaskYAML,
  taskType: TaskType,
  options: BuildTaskHoverInfoOptions = {},
): NodeHoverInfo {
  const meta = taskTypeMeta(taskType);
  const rows: NodeHoverRow[] = [];
  if (task.when) rows.push({ label: '条件', value: task.when });
  if (task.retry > 0) rows.push({ label: '重试', value: `${task.retry} 次` });
  if (task.timeout) rows.push({ label: '超时', value: `${task.timeout} 秒` });
  const envCount = Object.keys(task.env ?? {}).length;
  if (envCount > 0) rows.push({ label: '环境变量', value: `${envCount} 项` });
  if (task.cwd) rows.push({ label: '工作目录', value: task.cwd });
  if (task.depends_on?.length) rows.push({ label: '依赖', value: `${task.depends_on.length} 个` });
  const content = taskExecutionContent(task, taskType);
  return {
    title: task.name,
    kindLabel: options.kindLabel ?? `${meta.label} · ${meta.description}`,
    icon: options.icon ?? meta.icon,
    iconClassName: options.iconClassName ?? meta.colorClass,
    badge: options.badge,
    codeLabel: content.label,
    code: content.code,
    rows,
  };
}
