import { z } from 'zod';
import type { Node } from '@xyflow/react';
import type { TaskType, TaskYAML } from '@/types';
import type { EditorNodeData } from './yamlToNodes';
import { inferTaskType } from './nodeMeta';

/**
 * 属性弹窗表单的 zod schema 与默认值映射。
 *
 * 为什么单独拆出：PropertyPanel 同时承载容器/Post/任务节点，任务配置又按类型分为
 * command/commands、steps、plugin、invoke 等形态；把校验与值转换集中放在纯模块里，
 * 便于组件共用并在单测里直接覆盖类型字段校验，避免面板 JSX 越写越难维护。
 */

/** JSON 字段校验：允许空字符串以外的合法 JSON，并按目标形态（对象/数组）给出明确错误 */
function jsonFieldSchema(kind: 'object' | 'array', label: string) {
  return z.string().superRefine((value, ctx) => {
    try {
      const parsed: unknown = JSON.parse(value);
      if (kind === 'object') {
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          ctx.addIssue({ code: 'custom', message: `${label}必须是 JSON 对象` });
        }
      } else if (!Array.isArray(parsed)) {
        ctx.addIssue({ code: 'custom', message: `${label}必须是 JSON 数组` });
      }
    } catch {
      ctx.addIssue({ code: 'custom', message: `${label}不是合法的 JSON` });
    }
  });
}

export const taskStepFormSchema = z.object({
  run: z.string(),
  cd: z.string(),
  env: z.record(z.string(), z.string()),
});

export const propertySchema = z
  .object({
    name: z.string().trim().min(1, '请输入名称'),
    description: z.string(),
    configType: z.enum(['command', 'invoke', 'steps', 'plugin', 'git', 'nexus', 'ssh']),
    commandMode: z.enum(['single', 'list']),
    command: z.string(),
    // FieldArrayPath 不接受 string[]（react-hook-form 要求对象数组）；包一层 value 便于 useFieldArray 编辑。
    commands: z.array(z.object({ value: z.string() })),
    cwd: z.string(),
    steps: z.array(taskStepFormSchema),
    plugin: z.string(),
    paramsJson: jsonFieldSchema('object', '参数'),
    invokeTask: z.string(),
    invokeArgsJson: jsonFieldSchema('array', '参数'),
    invokeKwargsJson: jsonFieldSchema('object', '关键字参数'),
    executionStrategy: z.enum(['sequential', 'parallel']),
    maxConcurrentTasks: z
      .number({ error: '请输入数字' })
      .int('最大并发数必须为整数')
      .min(1, '最小为 1')
      .max(20, '最大为 20')
      .optional(),
    when: z.string(),
    timeout: z
      .number({ error: '请输入数字' })
      .int('超时必须为整数')
      .min(0, '超时不能为负数')
      .optional(),
    retry: z
      .number({ error: '请输入数字' })
      .int('重试次数必须为整数')
      .min(0, '重试次数不能为负数')
      .max(10, '重试次数不超过 10'),
    on_failure: z.enum(['inherit', 'fail', 'continue']),
  })
  .superRefine((values, ctx) => {
    // 为什么只在对应类型下校验：不同任务形态共用一个表单，未使用字段的默认空值不应阻塞保存。
    if (values.configType === 'command' && values.commandMode === 'list') {
      if (values.commands.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['commands'], message: '请至少添加一条命令' });
      }
      values.commands.forEach((command, index) => {
        if (!command.value.trim()) {
          ctx.addIssue({
            code: 'custom',
            path: ['commands', index, 'value'],
            message: '命令不能为空',
          });
        }
      });
    }
    if (values.configType === 'steps') {
      if (values.steps.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['steps'], message: '请至少添加一个步骤' });
      }
      values.steps.forEach((step, index) => {
        if (!step.run.trim()) {
          ctx.addIssue({
            code: 'custom',
            path: ['steps', index, 'run'],
            message: '步骤命令不能为空',
          });
        }
      });
    }
    if (values.configType === 'plugin' && !values.plugin.trim()) {
      ctx.addIssue({ code: 'custom', path: ['plugin'], message: '请输入插件名称' });
    }
    if (values.configType === 'invoke' && !values.invokeTask.trim()) {
      ctx.addIssue({ code: 'custom', path: ['invokeTask'], message: '请输入调用的任务名' });
    }
  });

export type PropertyFormValues = z.infer<typeof propertySchema>;

/**
 * 节点声明的类型优先于字段推断：新建插件节点默认 plugin 为空字符串时，字段本身为假值，
 * 但节点在画布上明确是 PLUGIN；只有声明为 command 或缺失时才回退到字段推断，保证
 * 新建节点不会因为空配置被误判回 command。
 */
export function resolveTaskConfigType(node: Node<EditorNodeData>): TaskType {
  const declared = node.data?.taskType;
  if (declared && declared !== 'command') return declared;
  return node.data?.task ? inferTaskType(node.data.task) : (declared ?? 'command');
}

function stringifyJson(value: unknown, fallback: string): string {
  if (value === undefined || value === null) return fallback;
  return JSON.stringify(value, null, 2);
}

/**
 * 把选中节点映射为表单默认值。
 * 为什么集中构造：RHF 需要在 selectedNode 变化时整体 reset，避免上次编辑残留影响新节点；
 * steps 类型在没有步骤时补一行空步骤，避免打开面板后没有可填写的入口。
 */
export function buildFormValues(node: Node<EditorNodeData>): PropertyFormValues {
  const task = node.data?.task as TaskYAML | undefined;
  const configType = resolveTaskConfigType(node);
  const description = (task as unknown as Record<string, string> | undefined)?.description || '';
  const commands = Array.isArray(task?.commands) ? task.commands : [];
  const commandMode: PropertyFormValues['commandMode'] =
    Array.isArray(task?.commands) && task.commands.length > 0 ? 'list' : 'single';
  const steps =
    Array.isArray(task?.steps) && task.steps.length > 0
      ? task.steps.map((step) => ({
          run: step.run ?? '',
          cd: step.cd ?? '',
          env: step.env ?? {},
        }))
      : configType === 'steps'
        ? [{ run: '', cd: '', env: {} }]
        : [];

  return {
    name: task?.name || node.data?.label || '',
    description,
    configType,
    commandMode,
    command: task?.command || '',
    commands: commands.map((command) => ({ value: command ?? '' })),
    cwd: task?.cwd || '',
    steps,
    plugin: task?.plugin || '',
    paramsJson: stringifyJson(task?.params, '{}'),
    invokeTask: task?.invoke?.task || '',
    invokeArgsJson: stringifyJson(task?.invoke?.args, '[]'),
    invokeKwargsJson: stringifyJson(task?.invoke?.kwargs, '{}'),
    executionStrategy: node.data?.executionStrategy === 'parallel' ? 'parallel' : 'sequential',
    maxConcurrentTasks:
      typeof node.data?.maxConcurrentTasks === 'number' ? node.data.maxConcurrentTasks : undefined,
    when: task?.when || '',
    timeout: typeof task?.timeout === 'number' ? task.timeout : undefined,
    retry: typeof task?.retry === 'number' ? task.retry : 0,
    on_failure: normalizeOnFailure(task?.on_failure),
  };
}

/**
 * 运行期只识别 fail/continue（runner: `on_failure != "continue"` 即按 fail），
 * 旧面板写入的 stop/ignore/retry 实际都按 fail 执行，统一归一，避免 UI 语义与执行相反。
 * 返回 'inherit' 表示「未设置（继承上层配置）」。
 */
function normalizeOnFailure(value: string | undefined): 'inherit' | 'fail' | 'continue' {
  if (value === 'continue') return 'continue';
  if (value === 'fail') return 'fail';
  if (value === 'stop' || value === 'ignore' || value === 'retry') return 'fail';
  return 'inherit';
}

export const EMPTY_FORM_VALUES: PropertyFormValues = {
  name: '',
  description: '',
  configType: 'command',
  commandMode: 'single',
  command: '',
  commands: [],
  cwd: '',
  steps: [],
  plugin: '',
  paramsJson: '{}',
  invokeTask: '',
  invokeArgsJson: '[]',
  invokeKwargsJson: '{}',
  executionStrategy: 'sequential',
  maxConcurrentTasks: undefined,
  when: '',
  timeout: undefined,
  retry: 0,
  on_failure: 'inherit',
};
