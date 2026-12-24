import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';

/**
 * v2 (2026-12-23，swarm D7/D8 修复): YAML 编辑器字段提示/schema 补全数据。
 *
 * 为什么单独放在 utils：
 * - 字段说明与补全不依赖 React/CodeMirror 组件状态，可以单测；
 * - 文案直接对应后端 PipelineYAML/TaskYAML/PipelineConfig/PostConfig 字段，
 *   让用户在写 YAML 时就能看到字段类型与取值，而不是保存后才被 pydantic 400 拒绝。
 */
export interface YamlFieldDoc {
  detail: string;
  info: string;
}

export const YAML_FIELD_DOCS: Record<string, YamlFieldDoc> = {
  name: { detail: 'string', info: '名称（顶层为流水线名；子流水线/任务内为必填名称）' },
  config: { detail: 'object', info: '配置块（host/credential/env/timeout/retry/on_failure/execution_strategy 等）' },
  options: { detail: 'object', info: 'v1 顶层配置块（与 config 等价，通常用于旧格式）' },
  pipelines: { detail: 'array', info: '子流水线列表；每个子流水线需要 name 与 tasks' },
  tasks: { detail: 'array', info: '任务列表（子流水线内必填；顶层 tasks 为 v1 兼容写法）' },
  post: { detail: 'object', info: 'Post 钩子：on_fail / on_success / always' },
  artifacts: { detail: 'array', info: '产物声明数组，元素为 { path: string }' },
  host: { detail: 'string', info: '执行目标 Agent ID / 主机' },
  credential: { detail: 'string', info: '认证凭据 ID' },
  env: { detail: 'object<string,string>', info: '环境变量；值必须为字符串' },
  timeout: { detail: 'integer', info: '超时秒数（整数）' },
  retry: { detail: 'integer', info: '失败重试次数（整数，默认 0）' },
  on_failure: { detail: 'string', info: '失败策略：fail（立即停止）/ continue（继续执行）' },
  execution_strategy: { detail: 'string', info: '执行策略：sequential（串行）/ parallel（并发）' },
  max_concurrent_runs: { detail: 'integer', info: '最大并发运行数' },
  max_concurrent_tasks: { detail: 'integer', info: '最大并发任务数' },
  cwd: { detail: 'string', info: '工作目录' },
  depends_on: { detail: 'array<string>', info: '依赖的任务/子流水线名称列表' },
  command: { detail: 'string', info: '单条 Shell 命令（与 commands 互斥）' },
  commands: { detail: 'array<string>', info: '多条 Shell 命令（按顺序执行）' },
  invoke: { detail: 'object', info: 'Python invoke 任务：{ task, args?, kwargs? }' },
  steps: { detail: 'array', info: '多步骤任务：每步 { run, cd?, env? }' },
  plugin: { detail: 'string', info: '插件名' },
  params: { detail: 'object', info: '插件参数对象' },
  when: { detail: 'string', info: '条件表达式，例如 ${env.APP_ENV} == "production"' },
  on_fail: { detail: 'array', info: 'Post 钩子：失败时执行的任务列表' },
  on_success: { detail: 'array', info: 'Post 钩子：成功时执行的任务列表' },
  always: { detail: 'array', info: 'Post 钩子：无论成功失败都执行的任务列表' },
  run: { detail: 'string', info: '该步骤要执行的命令（steps[].run 必填）' },
  cd: { detail: 'string', info: '该步骤的工作目录' },
  args: { detail: 'array', info: 'invoke 位置参数' },
  kwargs: { detail: 'object', info: 'invoke 关键字参数' },
  path: { detail: 'string', info: 'artifacts[].path：产物路径（必填）' },
};

const FIELD_COMPLETIONS: Completion[] = Object.entries(YAML_FIELD_DOCS).map(([label, doc]) => ({
  label,
  type: 'property',
  detail: doc.detail,
  info: doc.info,
}));

const ENUM_COMPLETIONS: Record<string, string[]> = {
  on_failure: ['fail', 'continue'],
  execution_strategy: ['sequential', 'parallel'],
};

/**
 * 字段补全：光标处于行首/缩进/`- ` 后的键位置时给出字段名；在枚举型字段值位置给出候选值。
 * 为什么不做完整的 YAML 语法树上下文推断：js-yaml 不提供节点位置，且用户编辑中经常
 * 处于非法半成品状态；基于当前行前缀的轻量判断在任意时刻都能给出可用提示且实现简单。
 */
export function yamlSchemaCompletion(context: CompletionContext): CompletionResult | null {
  const word = context.matchBefore(/[\w-]*/);
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const beforeWord = word ? before.slice(0, before.length - word.text.length) : before;

  const enumMatch = /^\s*([\w-]+)\s*:\s*([\w-]*)$/.exec(before);
  if (enumMatch && ENUM_COMPLETIONS[enumMatch[1]]) {
    const field = enumMatch[1];
    const from = word ? word.from : context.pos;
    return {
      from,
      options: ENUM_COMPLETIONS[field].map((value) => ({
        label: value,
        type: 'enum',
        detail: `可选值（${field}）`,
      })),
      validFor: /^[\w-]*$/,
    };
  }

  if (!/^\s*(?:-\s*)?$/.test(beforeWord)) return null;
  if (!word && !context.explicit) return null;
  return {
    from: word ? word.from : context.pos,
    options: FIELD_COMPLETIONS,
    validFor: /^[\w-]*$/,
  };
}

/** 找到光标所在行的 schema 键（`key:` 的 key），用于悬浮字段说明 */
export function findSchemaFieldAt(
  lineText: string,
  column: number,
): { key: string; from: number; to: number; doc: YamlFieldDoc } | null {
  const re = /([\w-]+)\s*:/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(lineText)) !== null) {
    const from = match.index;
    const to = from + match[1].length;
    if (column >= from && column <= to) {
      const doc = YAML_FIELD_DOCS[match[1]];
      if (doc) return { key: match[1], from, to, doc };
    }
  }
  return null;
}

/** 构造字段说明悬浮卡 DOM（与变量悬浮卡一致的语义 token，跟随浅/深主题） */
export function buildSchemaFieldTooltipDom(key: string, doc: YamlFieldDoc): HTMLElement {
  const dom = document.createElement('div');
  dom.setAttribute('data-testid', 'yaml-schema-tooltip');
  dom.style.cssText =
    'font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;max-width:360px;' +
    'padding:6px 10px;background:var(--popover);color:var(--popover-foreground);' +
    'border:1px solid var(--border);border-radius:calc(var(--radius) * 0.8);' +
    'box-shadow:var(--shadow-float);';
  const title = document.createElement('div');
  title.textContent = `${key}: ${doc.detail}`;
  title.style.cssText = 'font-weight:600;color:var(--link);word-break:break-all;';
  dom.appendChild(title);
  const info = document.createElement('div');
  info.textContent = doc.info;
  info.style.cssText = 'color:var(--muted-foreground);';
  dom.appendChild(info);
  return dom;
}
