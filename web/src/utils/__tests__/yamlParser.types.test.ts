import { describe, it, expect } from 'vitest';
import { parseYamlToPipeline } from '../yamlParser';

/**
 * v2 (2026-12-23): 对齐后端 pydantic TaskYAML/PipelineConfig 类型校验的回归测试。
 * 这些用例来自真实浏览器 swarm 测试发现的「前端放行 → 保存 400 / 画布白屏」场景。
 */
describe('yamlParser 字段类型校验（与后端 pydantic 对齐）', () => {
  const base = (taskLines: string, extra = '') => `name: type-check
pipelines:
  - name: build
    tasks:
${taskLines}${extra}`;

  it('steps 写成字符串必须报错，不能进入画布触发 .map 崩溃', () => {
    const result = parseYamlToPipeline(base('      - name: t\n        steps: echo hi'));
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].tasks[0].steps');
  });

  it('command 写成数字必须报错，不能进入画布触发 .trim 崩溃', () => {
    const result = parseYamlToPipeline(base('      - name: t\n        command: 123'));
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].tasks[0].command');
  });

  it('commands 数组元素必须为字符串', () => {
    const result = parseYamlToPipeline(base('      - name: t\n        commands:\n          - echo 1\n          - 2'));
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].tasks[0].commands[1]');
  });

  it('invoke 缺少 task 字段报错', () => {
    const result = parseYamlToPipeline(base('      - name: t\n        invoke: {}'));
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].tasks[0].invoke.task');
  });

  it('env 值为数字报错', () => {
    const result = parseYamlToPipeline(base('      - name: t\n        env:\n          PORT: 8080'));
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].tasks[0].env.PORT');
  });

  it('timeout 写成字符串报错', () => {
    const result = parseYamlToPipeline(base('      - name: t\n        timeout: abc'));
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].tasks[0].timeout');
  });

  it('retry 写成小数报错', () => {
    const result = parseYamlToPipeline(base('      - name: t\n        retry: 1.5'));
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].tasks[0].retry');
  });

  it('when 写成数字报错', () => {
    const result = parseYamlToPipeline(base('      - name: t\n        when: 123'));
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].tasks[0].when');
  });

  it('post.on_fail 不是数组报错', () => {
    const result = parseYamlToPipeline(
      base('      - name: t\n        post:\n          on_fail: "x"'),
    );
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].tasks[0].post.on_fail');
  });

  it('artifacts.path 不是字符串报错', () => {
    const result = parseYamlToPipeline(base('      - name: t\n        artifacts:\n          - path: 123'));
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].tasks[0].artifacts[0].path');
  });

  it('子流水线 config.env 值不是字符串报错', () => {
    const yaml = `name: type-check
pipelines:
  - name: build
    config:
      env:
        B: 2
    tasks:
      - name: t
        command: echo`;
    const result = parseYamlToPipeline(yaml);
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].config.env.B');
  });

  it('顶层 options.timeout 类型错误报错', () => {
    const yaml = `name: type-check
options:
  timeout: abc
pipelines:
  - name: build
    tasks:
      - name: t
        command: echo`;
    const result = parseYamlToPipeline(yaml);
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('options.timeout');
  });

  it('任务名称为数字报错', () => {
    const result = parseYamlToPipeline(base('      - name: 123\n        command: echo'));
    expect(result.success).toBe(false);
    expect(result.error?.path).toBe('pipelines[0].tasks[0].name');
  });

  it('description 必须为字符串（v2 属性面板描述持久化）', () => {
    const bad = parseYamlToPipeline(base('      - name: t\n        description: 123'));
    expect(bad.success).toBe(false);
    expect(bad.error?.path).toBe('pipelines[0].tasks[0].description');
    const good = parseYamlToPipeline(base('      - name: t\n        description: 构建任务'));
    expect(good.success).toBe(true);
    expect(good.pipeline?.pipelines?.[0].tasks[0].description).toBe('构建任务');
  });

  it('合法 steps / plugin / invoke / post 配置仍能通过', () => {
    const yaml = `name: valid-types
pipelines:
  - name: build
    tasks:
      - name: step-task
        steps:
          - run: echo hi
            cd: /tmp
            env:
              A: b
      - name: plugin-task
        plugin: slack
        params:
          channel: dev
      - name: invoke-task
        invoke:
          task: mod.fn
          args: [1]
          kwargs:
            x: 1
        post:
          on_fail:
            - name: notify
              command: echo failed
`;
    const result = parseYamlToPipeline(yaml);
    expect(result.success).toBe(true);
    expect(result.pipeline?.pipelines?.[0].tasks).toHaveLength(3);
  });
});
