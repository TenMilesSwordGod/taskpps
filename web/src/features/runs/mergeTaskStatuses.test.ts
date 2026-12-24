import { describe, expect, it } from 'vitest';
import type { RunResponse } from '@/types';
import { mergeTaskStatuses } from './mergeTaskStatuses';

function makeRun(statuses: Record<string, string>): RunResponse {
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
    status: 'running',
    error: null,
    operator: null,
    operator_nickname: null,
    params: {},
    console_log_path: '',
    started_at: null,
    finished_at: null,
    created_at: '2026-12-23T00:00:00Z',
    task_summary: {},
    duration_ms: null,
    tasks: Object.entries(statuses).map(([task_name, status], i) => ({
      id: `t-${i}`,
      run_id: 'run-1',
      task_name,
      subpipeline_name: 'sub',
      task_type: 'command',
      status: status as RunResponse['tasks'][number]['status'],
      exit_code: null,
      error: null,
      log_path: '',
      started_at: null,
      finished_at: null,
      created_at: '2026-12-23T00:00:00Z',
      duration_ms: null,
    })),
  };
}

describe('mergeTaskStatuses', () => {
  it('把 SSE 的最新状态合并到任务列表', () => {
    const merged = mergeTaskStatuses(makeRun({ 'sub.a': 'pending' }), { 'sub.a': 'running' });
    expect(merged?.tasks[0].status).toBe('running');
  });

  it('服务端终态不会被过期的 SSE 状态回退', () => {
    const merged = mergeTaskStatuses(makeRun({ 'sub.a': 'success' }), { 'sub.a': 'running' });
    expect(merged?.tasks[0].status).toBe('success');
  });

  it('无状态事件时返回原对象引用', () => {
    const run = makeRun({ 'sub.a': 'success' });
    expect(mergeTaskStatuses(run, {})).toBe(run);
  });
});
