import { describe, expect, it } from 'vitest';
import type { PipelineDetail, RunResponse } from '@/types';
import { buildRunNodeStates } from './executionRunStates';

function makeTask(task_name: string, status: string, duration_ms: number | null, started_at: string | null = null, finished_at: string | null = null) {
  return {
    id: `id-${task_name}`,
    run_id: 'run-1',
    task_name,
    subpipeline_name: task_name.split('.')[0],
    task_type: 'command' as const,
    status: status as RunResponse['tasks'][number]['status'],
    exit_code: status === 'success' ? 0 : null,
    error: null,
    log_path: '',
    started_at,
    finished_at,
    created_at: '2026-12-23T00:00:00Z',
    duration_ms,
  };
}

function makeRun(tasks: RunResponse['tasks']): RunResponse {
  return {
    id: 'run-1',
    pipeline_name: 'demo',
    pipeline_file: 'demo.yaml',
    pipeline_id: 'demo',
    pipeline_version: 'v1',
    project_id: 'p1',
    project_name: 'proj',
    display_name: 'calm_hopper',
    version_changed: false,
    status: 'finished' as RunResponse['status'],
    error: null,
    operator: null,
    operator_nickname: null,
    params: {},
    console_log_path: '',
    started_at: '2026-12-23T00:00:00Z',
    finished_at: '2026-12-23T00:00:10Z',
    created_at: '2026-12-23T00:00:00Z',
    task_summary: {},
    duration_ms: 10000,
    tasks,
  };
}

const pipeline: PipelineDetail = {
  name: 'demo',
  pipelines: [
    {
      name: 'build',
      depends_on: [],
      tasks: [
        { name: 'compile', command: 'make', env: {}, retry: 0, depends_on: [] },
        { name: 'package', command: 'make dist', env: {}, retry: 0, depends_on: ['compile'] },
      ],
    },
    {
      name: 'verify',
      depends_on: ['build'],
      tasks: [{ name: 'smoke', command: 'pytest', env: {}, retry: 0, depends_on: [] }],
    },
  ],
};

describe('buildRunNodeStates', () => {
  it('Task 按「子流水线.任务」映射到画布节点，组按子流水线聚合', () => {
    const run = makeRun([
      makeTask('build.compile', 'success', 1000, '2026-12-23T00:00:00Z', '2026-12-23T00:00:01Z'),
      makeTask('build.package', 'failed', 2000, '2026-12-23T00:00:01Z', '2026-12-23T00:00:03Z'),
      makeTask('verify.smoke', 'pending', null),
    ]);
    const states = buildRunNodeStates(run, pipeline)!;

    expect(states['__task__build.compile']).toMatchObject({
      status: 'success',
      taskName: 'build.compile',
      durationMs: 1000,
    });
    expect(states['__task__build.package'].status).toBe('failed');
    expect(states['__task__verify.smoke'].status).toBe('pending');
    // 组内出现 failed → 组失败；verify 还有 pending → 排队
    expect(states['__pipeline__build']).toMatchObject({ status: 'failed', aggregated: true });
    expect(states['__pipeline__verify']).toMatchObject({ status: 'pending', aggregated: true });
    // 组耗时取成员执行时间跨度（0s 开始 → 3s 结束，而非成员耗时之和）
    expect(states['__pipeline__build'].durationMs).toBe(3000);
  });

  it('组内正在运行优先于 pending；全部跳过才算跳过', () => {
    const run = makeRun([
      makeTask('build.compile', 'running', null, '2026-12-23T00:00:00Z'),
      makeTask('build.package', 'pending', null),
      makeTask('verify.smoke', 'skipped', null),
    ]);
    const states = buildRunNodeStates(run, pipeline)!;
    expect(states['__pipeline__build'].status).toBe('running');
    expect(states['__pipeline__verify'].status).toBe('skipped');
  });

  it('顶层 tasks 规范化为同名子流水线后也能映射', () => {
    const topLevel: PipelineDetail = {
      name: 'top',
      tasks: [{ name: 'deploy', command: 'echo hi', env: {}, retry: 0, depends_on: [] }],
    };
    const run = makeRun([makeTask('top.deploy', 'success', 500, '2026-12-23T00:00:00Z', '2026-12-23T00:00:00.5Z')]);
    const states = buildRunNodeStates(run, topLevel)!;
    expect(states['__task__top.deploy'].status).toBe('success');
    expect(states['__pipeline__top'].status).toBe('success');
  });

  it('无运行记录时返回 undefined，运行中删除/新增的节点互不影响', () => {
    expect(buildRunNodeStates(undefined, pipeline)).toBeUndefined();
    const run = makeRun([makeTask('old.task', 'success', 100)]);
    const states = buildRunNodeStates(run, pipeline)!;
    expect(states['__task__old.task']).toBeDefined();
    expect(states['__task__build.compile']).toBeUndefined();
  });
});
