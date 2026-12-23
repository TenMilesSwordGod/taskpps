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

/**
 * 悬浮卡正文按任务类型生成（2026-12-23，用户反馈「包括鼠标放上去的悬浮窗也是」）。
 * 为什么不再统一给 command/steps/默认摘要：steps 有逐步骤 cd/env，plugin 有 params，
 * invoke 有子任务与 args/kwargs，悬浮卡是用户预览配置的主要入口，必须把各自真实配置
 * 展示出来，不能只显示一行与类型无关的摘要。
 */
function taskExecutionContent(task: TaskYAML, taskType: TaskType): { label: string; code: string } {
  if (taskType === 'command') {
    return {
      label: '执行命令',
      code: task.command?.trim() || task.commands?.join('\n') || '未配置命令',
    };
  }
  if (taskType === 'steps') {
    const lines = (task.steps ?? []).map((step, index) => {
      const cdPrefix = step.cd ? `[cd ${step.cd}] ` : '';
      let line = `${index + 1}. ${cdPrefix}${step.run}`;
      const envEntries = Object.entries(step.env ?? {});
      if (envEntries.length > 0) {
        const envText = envEntries.map(([key, value]) => `${key}=${value}`).join(', ');
        line += `\n   env: ${envText}`;
      }
      return line;
    });
    return { label: '执行步骤', code: lines.join('\n') || '未配置步骤' };
  }
  if (taskType === 'plugin') {
    const params = task.params ?? {};
    const lines = [`plugin: ${task.plugin ?? ''}`];
    if (Object.keys(params).length > 0) {
      lines.push(`params:\n${JSON.stringify(params, null, 2)}`);
    }
    return { label: '插件配置', code: lines.join('\n') };
  }
  if (taskType === 'invoke') {
    const invoke = task.invoke;
    const lines = [`task: ${invoke?.task ?? ''}`];
    if ((invoke?.args?.length ?? 0) > 0) {
      lines.push(`args:\n${JSON.stringify(invoke?.args ?? [], null, 2)}`);
    }
    const kwargs = invoke?.kwargs ?? {};
    if (Object.keys(kwargs).length > 0) {
      lines.push(`kwargs:\n${JSON.stringify(kwargs, null, 2)}`);
    }
    return { label: '调用配置', code: lines.join('\n') };
  }
  if (taskType === 'git') {
    const git = task.git;
    const lines = [];
    if (git?.repo) lines.push(`repo: ${git.repo}`);
    if (git?.ref) lines.push(`ref: ${git.ref}`);
    if (git?.dest) lines.push(`dest: ${git.dest}`);
    if (typeof git?.depth === 'number') lines.push(`depth: ${git.depth}`);
    if (git?.submodules) lines.push('submodules: true');
    return { label: 'Git 配置', code: lines.join('\n') || '未配置 Git 参数' };
  }
  if (taskType === 'nexus') {
    const nexus = task.nexus;
    const lines = [];
    if (nexus?.action) lines.push(`action: ${nexus.action}`);
    if (nexus?.url) lines.push(`url: ${nexus.url}`);
    if (nexus?.repository) lines.push(`repository: ${nexus.repository}`);
    if (nexus?.group_id) lines.push(`group_id: ${nexus.group_id}`);
    if (nexus?.artifact_id) lines.push(`artifact_id: ${nexus.artifact_id}`);
    if (nexus?.version) lines.push(`version: ${nexus.version}`);
    if (nexus?.files?.length) lines.push(`files: ${nexus.files.join(', ')}`);
    if (nexus?.dest) lines.push(`dest: ${nexus.dest}`);
    return { label: 'Nexus 配置', code: lines.join('\n') || '未配置 Nexus 参数' };
  }
  if (taskType === 'ssh') {
    return { label: 'SSH 配置', code: task.host ? `host: ${task.host}` : '未配置主机' };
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
