import type { TaskType, TaskYAML } from '@/types';

/**
 * 新建任务节点的默认字段。
 *
 * 为什么按类型初始化：旧实现所有节点都只建 `{name, env, retry, depends_on}`，
 * steps/plugin/invoke 节点保存后没有任何类型专属字段，会被字段推断退回 command；
 * 这里只声明空配置（steps: [] / plugin: '' / invoke 空对象），不写入伪造参数，
 * 由属性面板校验用户补全后再保存。
 */
export function createTaskDefaults(taskType: TaskType, name: string): TaskYAML {
  const base: TaskYAML = { name, env: {}, retry: 0, depends_on: [] };
  switch (taskType) {
    case 'steps':
      return { ...base, steps: [] };
    case 'plugin':
      return { ...base, plugin: '', params: {} };
    case 'invoke':
      return { ...base, invoke: { task: '', args: [], kwargs: {} } };
    default:
      return base;
  }
}
