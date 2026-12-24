import { load, dump, YAMLException } from 'js-yaml';
import type { PipelineDetail, ValidationError } from '@/types';
import { normalizeTopLevelTasks } from './normalizePipeline';

export interface YamlParseResult {
  success: boolean;
  pipeline?: PipelineDetail;
  error?: ValidationError;
}

/**
 * v2 (2026-12-23，swarm 测试 P0 修复):
 * 为什么前端要补齐字段类型校验：
 * - 旧实现只校验 name/tasks/pipelines 的最外层类型，`steps: "x"`、`command: 123`
 *   会被放行进入画布，画布渲染时对字符串调用 `.map()`/`.trim()` 直接抛错，整页白屏
 *   并丢掉未保存草稿；
 * - 后端 pydantic 会拒绝这些值，前端提前按同一份 schema 拒绝，既避免崩溃，也把
 *   错误定位到具体 path，避免"前端显示校验通过、点保存才 400"的割裂体验；
 * - 只校验类型与必填，不做业务层归一化（如默认值/空数组），保持与 pydantic
 *   `TaskYAML`/`PipelineConfig`/`PostConfig` 的宽松边界一致。
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 校验字符串字段（可空）；返回首个错误，合法返回 null */
function validateStringField(
  value: unknown,
  path: string,
  { allowNull = true }: { allowNull?: boolean } = {},
): ValidationError | null {
  if (value === undefined || (allowNull && value === null)) return null;
  if (typeof value !== 'string') {
    return { message: `${path} 应为字符串`, path };
  }
  return null;
}

/** 校验整数（后端 pydantic int 不接受小数/字符串/布尔） */
function validateIntField(
  value: unknown,
  path: string,
  { allowNull = true }: { allowNull?: boolean } = {},
): ValidationError | null {
  if (value === undefined || (allowNull && value === null)) return null;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return { message: `${path} 应为整数`, path };
  }
  return null;
}

/** 校验 dict[str, str]（env 值必须是字符串，数字/布尔会被后端拒绝） */
function validateStringMap(value: unknown, path: string): ValidationError | null {
  if (value === undefined) return null;
  if (value === null || !isRecord(value)) {
    return { message: `${path} 应为对象`, path };
  }
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string') {
      return { message: `${path}.${key} 应为字符串`, path: `${path}.${key}` };
    }
  }
  return null;
}

/** 校验字符串数组（可空列表；元素必须是字符串） */
function validateStringList(
  value: unknown,
  path: string,
  { allowNull = false }: { allowNull?: boolean } = {},
): ValidationError | null {
  if (value === undefined || (allowNull && value === null)) return null;
  if (!Array.isArray(value)) {
    return { message: `${path} 应为数组`, path };
  }
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== 'string') {
      return { message: `${path}[${i}] 应为字符串`, path: `${path}[${i}]` };
    }
  }
  return null;
}

/** 校验 PipelineConfig / OptionsYAML 字段 */
function validateConfigStructure(config: unknown, path: string): ValidationError | null {
  if (config === undefined || config === null) return null;
  if (!isRecord(config)) {
    return { message: `${path} 应为对象`, path };
  }
  for (const field of ['host', 'credential', 'cwd']) {
    const err = validateStringField(config[field], `${path}.${field}`);
    if (err) return err;
  }
  for (const field of ['on_failure', 'execution_strategy']) {
    const err = validateStringField(config[field], `${path}.${field}`, { allowNull: false });
    if (err) return err;
  }
  for (const field of ['timeout', 'retry', 'max_concurrent_runs', 'max_concurrent_tasks', 'max_parallel']) {
    const err = validateIntField(config[field], `${path}.${field}`, {
      allowNull: field !== 'retry',
    });
    if (err) return err;
  }
  return validateStringMap(config.env, `${path}.env`);
}

/** 校验 artifacts 数组元素（后端 ArtifactDeclaration.path 为必填字符串） */
function validateArtifacts(value: unknown, path: string): ValidationError | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) {
    return { message: `${path} 应为数组`, path };
  }
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!isRecord(item)) {
      return { message: `${path}[${i}] 应为对象`, path: `${path}[${i}]` };
    }
    const pathErr = validateStringField(item.path, `${path}[${i}].path`, { allowNull: false });
    if (pathErr || item.path === undefined) {
      return pathErr ?? { message: `${path}[${i}] 缺少必填字段 path`, path: `${path}[${i}].path` };
    }
  }
  return null;
}

/** 校验 PostConfig（on_fail/on_success/always 均为 TaskYAML 数组） */
function validatePostStructure(post: unknown, path: string): ValidationError | null {
  if (post === undefined || post === null) return null;
  if (!isRecord(post)) {
    return { message: `${path} 应为对象`, path };
  }
  for (const key of ['on_fail', 'on_success', 'always']) {
    const list = post[key];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      return { message: `${path}.${key} 应为数组`, path: `${path}.${key}` };
    }
    for (let i = 0; i < list.length; i++) {
      const err = validateTaskStructure(
        list[i] as Record<string, unknown> | null,
        `${path}.${key}[${i}]`,
      );
      if (err) return err;
    }
  }
  return null;
}

/**
 * 对齐后端 pydantic 模型的校验规则，将结构非法也识别为 validate error
 * 返回 null 表示通过，返回 ValidationError 表示非法
 */
function validatePipelineStructure(doc: Record<string, unknown>): ValidationError | null {
  // name 必填：仅要求"存在且非 null"，不要求非空字符串。
  // v2 (2026-07): 对齐后端 pydantic lax 模式——`name: 12345` 强转为 '12345'、`name: ""` 合法，
  // 二者由下方 String(obj.name || 'unnamed') 统一强转回退；缺失/null 才报错（pydantic 同样拒绝）
  const name = doc.name;
  if (name === undefined || name === null) {
    return { message: '缺少必填字段 name', path: 'name' };
  }
  // v2 (2026-12-23): pydantic v2 不会把数字/布尔静默转成 str；旧实现只判空，
  // 导致 `name: 12345` 前端放行、保存才 400。这里与后端对齐为必须字符串。
  if (typeof name !== 'string') {
    return { message: 'name 应为字符串', path: 'name' };
  }

  // tasks 若存在则必须为数组
  if (doc.tasks !== undefined && doc.tasks !== null && !Array.isArray(doc.tasks)) {
    return { message: 'tasks 应为数组', path: 'tasks' };
  }

  // pipelines 若存在则必须为数组
  if (doc.pipelines !== undefined && doc.pipelines !== null && !Array.isArray(doc.pipelines)) {
    return { message: 'pipelines 应为数组', path: 'pipelines' };
  }

  // options / config 若存在则必须为对象，且字段类型对齐 PipelineConfig
  const optionsErr = validateConfigStructure(doc.options, 'options');
  if (optionsErr) return optionsErr;
  const configErr = validateConfigStructure(doc.config, 'config');
  if (configErr) return configErr;

  // v7 (2026-08): post / artifacts 与后端 ArtifactDeclaration/PostConfig 对齐
  const postErr = validatePostStructure(doc.post, 'post');
  if (postErr) return postErr;
  const artifactsErr = validateArtifacts(doc.artifacts, 'artifacts');
  if (artifactsErr) return artifactsErr;

  // 校验 subpipelines 结构
  if (Array.isArray(doc.pipelines)) {
    const subNames = new Set<string>();
    for (let i = 0; i < (doc.pipelines as unknown[]).length; i++) {
      const sub = (doc.pipelines as unknown[])[i] as Record<string, unknown> | null;
      if (!sub || typeof sub !== 'object') {
        return { message: `pipelines[${i}] 应为对象`, path: `pipelines[${i}]` };
      }
      if (typeof sub.name !== 'string' || !sub.name.trim()) {
        return { message: `pipelines[${i}] 缺少必填字段 name`, path: `pipelines[${i}].name` };
      }
      // v7 (2026-08): 重复 subpipeline 名称会让后端只执行第一个（静默漏跑）
      if (subNames.has(sub.name)) {
        return { message: `pipelines[${i}] 名称重复: ${sub.name}`, path: `pipelines[${i}].name` };
      }
      subNames.add(sub.name);
      if (!Array.isArray(sub.tasks)) {
        return { message: `pipelines[${i}].tasks 应为数组`, path: `pipelines[${i}].tasks` };
      }
      // v2 (2026-12-23): 子流水线 config / 依赖 / artifacts / post 也要与后端对齐，
      // 否则 config.env 写数字、post.on_fail 写成字符串都会拖到保存后才报 400。
      const subConfigErr = validateConfigStructure(sub.config, `pipelines[${i}].config`);
      if (subConfigErr) return subConfigErr;
      const subDependsErr = validateStringList(sub.depends_on, `pipelines[${i}].depends_on`);
      if (subDependsErr) return subDependsErr;
      const subArtifactsErr = validateArtifacts(sub.artifacts, `pipelines[${i}].artifacts`);
      if (subArtifactsErr) return subArtifactsErr;
      const subPostErr = validatePostStructure(sub.post, `pipelines[${i}].post`);
      if (subPostErr) return subPostErr;
      // 校验每个 task
      for (let j = 0; j < (sub.tasks as unknown[]).length; j++) {
        const task = (sub.tasks as unknown[])[j] as Record<string, unknown> | null;
        const taskPath = `pipelines[${i}].tasks[${j}]`;
        const taskErr = validateTaskStructure(task, taskPath);
        if (taskErr) return taskErr;
      }
      // v1 (2026-09): issue #211 — 同一 subpipeline 内禁止同名 task
      const subDup = findDuplicateTaskName(sub.tasks as unknown[]);
      if (subDup) {
        return {
          message: `任务名重复: "${subDup}"（同一 pipeline 内 task name 必须唯一）`,
          path: `pipelines[${i}].tasks`,
        };
      }
    }
  }

  // 校验顶层 tasks 结构
  if (Array.isArray(doc.tasks)) {
    for (let i = 0; i < (doc.tasks as unknown[]).length; i++) {
      const task = (doc.tasks as unknown[])[i] as Record<string, unknown> | null;
      const taskErr = validateTaskStructure(task, `tasks[${i}]`);
      if (taskErr) return taskErr;
    }
    // v1 (2026-09): issue #211 — 顶层 tasks 规范化后属于同一 pipeline，同样禁止同名
    const dup = findDuplicateTaskName(doc.tasks as unknown[]);
    if (dup) {
      return {
        message: `任务名重复: "${dup}"（同一 pipeline 内 task name 必须唯一）`,
        path: 'tasks',
      };
    }
  }

  // tasks 与 pipelines 互斥：
  // v7 (2026-08): 后端 PipelineYAML 仅在 pipelines 为 None 时把 tasks 归一化；
  // tasks 非空且 pipelines 存在时，ResolvedPipeline 只用 pipelines，顶层 tasks
  // 被静默忽略（保存成功但运行漏跑）。放在重名校验之后，保证重名错误优先暴露。
  // 空数组组合无数据可丢，保持兼容。
  if (Array.isArray(doc.tasks) && doc.tasks.length > 0 && doc.pipelines !== undefined && doc.pipelines !== null) {
    return { message: 'tasks 与 pipelines 不能同时使用', path: 'tasks' };
  }

  return null;
}

/** 校验单个 task 的结构 */
function validateTaskStructure(task: Record<string, unknown> | null, path: string): ValidationError | null {
  if (!task || typeof task !== 'object' || Array.isArray(task)) {
    return { message: `${path} 应为对象`, path };
  }
  if (typeof task.name !== 'string' || !task.name.trim()) {
    return { message: `${path} 缺少必填字段 name`, path: `${path}.name` };
  }
  // v2 (2026-12-23，P0 白屏修复): 逐字段照 TaskYAML 类型校验。
  // 旧实现只查 depends_on/retry/env/artifacts/post，steps 写成字符串、command 写成数字
  // 会被画布渲染函数直接调用 .map/.trim 而抛错；这里必须在进入画布前拦截并给出 path。
  const stringFields: Array<[string, boolean]> = [
    ['description', true],
    ['command', true],
    ['plugin', true],
    ['cwd', true],
    ['host', true],
    ['credential', true],
    ['on_failure', true],
    ['when', true],
  ];
  for (const [field, allowNull] of stringFields) {
    const err = validateStringField(task[field], `${path}.${field}`, { allowNull });
    if (err) return err;
  }
  const commandsErr = validateStringList(task.commands, `${path}.commands`, { allowNull: true });
  if (commandsErr) return commandsErr;
  const dependsErr = validateStringList(task.depends_on, `${path}.depends_on`, { allowNull: false });
  if (dependsErr) return dependsErr;
  const retryErr = validateIntField(task.retry, `${path}.retry`, { allowNull: false });
  if (retryErr) return retryErr;
  const timeoutErr = validateIntField(task.timeout, `${path}.timeout`, { allowNull: true });
  if (timeoutErr) return timeoutErr;
  const envErr = validateStringMap(task.env, `${path}.env`);
  if (envErr) return envErr;

  if (task.invoke !== undefined && task.invoke !== null) {
    if (!isRecord(task.invoke)) {
      return { message: `${path}.invoke 应为对象`, path: `${path}.invoke` };
    }
    if (typeof task.invoke.task !== 'string') {
      return { message: `${path}.invoke.task 缺少必填字段`, path: `${path}.invoke.task` };
    }
    if (task.invoke.args !== undefined && !Array.isArray(task.invoke.args)) {
      return { message: `${path}.invoke.args 应为数组`, path: `${path}.invoke.args` };
    }
    if (task.invoke.kwargs !== undefined && !isRecord(task.invoke.kwargs)) {
      return { message: `${path}.invoke.kwargs 应为对象`, path: `${path}.invoke.kwargs` };
    }
  }
  if (task.steps !== undefined && task.steps !== null) {
    if (!Array.isArray(task.steps)) {
      return { message: `${path}.steps 应为数组`, path: `${path}.steps` };
    }
    for (let i = 0; i < task.steps.length; i++) {
      const step = task.steps[i];
      if (!isRecord(step)) {
        return { message: `${path}.steps[${i}] 应为对象`, path: `${path}.steps[${i}]` };
      }
      if (typeof step.run !== 'string') {
        return { message: `${path}.steps[${i}].run 缺少必填字段`, path: `${path}.steps[${i}].run` };
      }
      const stepCdErr = validateStringField(step.cd, `${path}.steps[${i}].cd`, { allowNull: true });
      if (stepCdErr) return stepCdErr;
      const stepEnvErr = validateStringMap(step.env, `${path}.steps[${i}].env`);
      if (stepEnvErr) return stepEnvErr;
    }
  }
  if (task.params !== undefined && task.params !== null && !isRecord(task.params)) {
    return { message: `${path}.params 应为对象`, path: `${path}.params` };
  }
  const artifactsErr = validateArtifacts(task.artifacts, `${path}.artifacts`);
  if (artifactsErr) return artifactsErr;
  const postErr = validatePostStructure(task.post, `${path}.post`);
  if (postErr) return postErr;
  return null;
}

/**
 * v1 (2026-09): issue #211 — 返回 tasks 列表中首个重复的 name，无重复返回 null。
 * 后端执行器按 task name 索引任务（只取首个匹配），同名时第二个 task 会静默复用第一个的
 * 日志/结果；本校验与后端 pydantic SubPipeline/PipelineYAML 校验保持一致，在解析阶段拒绝。
 */
function findDuplicateTaskName(tasks: unknown[]): string | null {
  const seen = new Set<string>();
  for (const t of tasks) {
    if (!t || typeof t !== 'object') continue;
    const name = (t as Record<string, unknown>).name;
    if (typeof name !== 'string') continue;
    if (seen.has(name)) return name;
    seen.add(name);
  }
  return null;
}

/** 将 YAML 文本解析为 PipelineDetail 对象 */
export function parseYamlToPipeline(yamlText: string): YamlParseResult {
  if (!yamlText.trim()) {
    return { success: false, error: { message: 'YAML 内容为空', line: 1, column: 1 } };
  }

  try {
    const doc = load(yamlText);

    if (!doc || typeof doc !== 'object') {
      return { success: false, error: { message: 'YAML 内容不是有效的对象', line: 1, column: 1 } };
    }

    const obj = doc as Record<string, unknown>;

    // v1 (2026-07): issue #195 — 增强结构校验，对齐后端 pydantic 模型
    const structErr = validatePipelineStructure(obj);
    if (structErr) {
      return { success: false, error: structErr };
    }

    const pipeline: PipelineDetail = {
      name: String(obj.name || 'unnamed'),
    };

    if (obj.options && typeof obj.options === 'object') {
      pipeline.options = obj.options as PipelineDetail['options'];
    }
    if (obj.config && typeof obj.config === 'object') {
      pipeline.config = obj.config as PipelineDetail['config'];
    }
    // v7 (2026-08): 顶层 post / artifacts 必须保留，否则编辑器打开即丢失这两个功能
    if (obj.post && typeof obj.post === 'object') {
      pipeline.post = obj.post as PipelineDetail['post'];
    }
    if (Array.isArray(obj.artifacts)) {
      pipeline.artifacts = obj.artifacts as PipelineDetail['artifacts'];
    }
    if (Array.isArray(obj.tasks)) {
      pipeline.tasks = obj.tasks as PipelineDetail['tasks'];
    }
    if (Array.isArray(obj.pipelines)) {
      pipeline.pipelines = obj.pipelines as PipelineDetail['pipelines'];
    }

    // v2 (2026-07): 顶层 tasks 规范化为同名 SubPipeline（与后端 _normalize 对齐），
    // 保证实时预览与保存后视图一致，见 normalizePipeline.ts
    return { success: true, pipeline: normalizeTopLevelTasks(pipeline) };
  } catch (err) {
    if (err instanceof YAMLException) {
      return {
        success: false,
        error: {
          message: err.message,
          line: err.mark?.line != null ? err.mark.line + 1 : 1,
          column: err.mark?.column != null ? err.mark.column + 1 : 1,
        },
      };
    }
    return {
      success: false,
      error: { message: err instanceof Error ? err.message : '未知解析错误', line: 1, column: 1 },
    };
  }
}

/** 递归移除 null/undefined/空对象/空数组，保留 0/false 等有意义 falsy 值 */
function stripDefaults(obj: unknown): unknown {
  if (Array.isArray(obj)) {
    const cleaned = obj.map(stripDefaults).filter((v) => v !== null && v !== undefined);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  if (obj !== null && typeof obj === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const c = stripDefaults(v);
      if (c !== null && c !== undefined) {
        cleaned[k] = c;
      }
    }
    return Object.keys(cleaned).length > 0 ? cleaned : undefined;
  }
  return obj;
}

/** 将 PipelineDetail 对象序列化为 YAML 文本 */
export function pipelineToYaml(pipeline: PipelineDetail): string {
  const obj: Record<string, unknown> = { name: pipeline.name };
  if (pipeline.options) obj.options = pipeline.options;
  if (pipeline.config) obj.config = pipeline.config;
  // v7 (2026-08): 顶层 post / artifacts 必须输出，否则保存时静默删除
  if (pipeline.post) obj.post = pipeline.post;
  if (pipeline.artifacts?.length) obj.artifacts = pipeline.artifacts;
  // pipelines 存在时只输出 pipelines（tasks 已被归入 pipelines），避免重复
  if (pipeline.pipelines?.length) {
    obj.pipelines = pipeline.pipelines;
  } else if (pipeline.tasks?.length) {
    obj.tasks = pipeline.tasks;
  }
  // v18 (2026-12-22，用户反馈「改画布后保存报错」):
  // stripDefaults 会把空数组当成"无默认值"整个删掉，导致空 SubPipeline 输出缺少 tasks 键；
  // 后端 PipelineYAML 的 pipelines[].tasks 是必填字段，保存会返回 400 Field required。
  // 画布新增 SubPipeline 或删空某组任务后应当可以先保存草稿（后端接受 tasks: []），
  // 因此这里在清理后为每个 SubPipeline 显式补回 tasks 数组（空数组也保留），其余空值照旧裁剪。
  const cleaned = stripDefaults(obj) as Record<string, unknown> | undefined;
  if (cleaned && Array.isArray(cleaned.pipelines)) {
    cleaned.pipelines = (cleaned.pipelines as Array<Record<string, unknown>>).map((sub) => ({
      ...sub,
      tasks: Array.isArray(sub.tasks) ? sub.tasks : [],
    }));
  }
  // v2 (2026-12-24): 顶层 post 为空对象时 stripDefaults 会整个删掉，导致画布上刚拖入、
  // 还没加子任务的 Post 容器重载即消失；显式保留空 post（后端 PostConfig 接受空对象）。
  if (cleaned && obj.post !== undefined && cleaned.post === undefined) {
    cleaned.post = {};
  }
  return dump(cleaned as object, { indent: 2, lineWidth: 120, noRefs: true });
}
