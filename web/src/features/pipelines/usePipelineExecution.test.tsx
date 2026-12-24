import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { RunResponse } from '@/types';

const api = vi.hoisted(() => ({
  useLatestRun: vi.fn(),
  useActiveRun: vi.fn(),
  useRun: vi.fn(),
}));
const sse = vi.hoisted(() => ({
  useSSELogs: vi.fn(),
}));

vi.mock('@/api/runs', () => api);
vi.mock('@/features/runs/hooks/useSSELogs', () => sse);

const { usePipelineExecution } = await import('./usePipelineExecution');

function makeRun(overrides: Partial<RunResponse> = {}): RunResponse {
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
    tasks: [
      {
        id: 't1',
        run_id: 'run-1',
        task_name: 'build.compile',
        subpipeline_name: 'build',
        task_type: 'command',
        status: 'running',
        exit_code: null,
        error: null,
        log_path: '',
        started_at: null,
        finished_at: null,
        created_at: '2026-12-23T00:00:00Z',
        duration_ms: null,
      },
    ],
    ...overrides,
  };
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function setup(overrides?: {
  latestItems?: Array<{ id: string; status: string }>;
  activeItems?: Array<{ id: string; status: string }>;
  run?: RunResponse;
  logOpen?: boolean;
}) {
  api.useLatestRun.mockReturnValue({ data: { items: overrides?.latestItems ?? [], total: 0 }, isLoading: false });
  api.useActiveRun.mockReturnValue({ data: { items: overrides?.activeItems ?? [], total: 0 }, isLoading: false });
  api.useRun.mockReturnValue({ data: overrides?.run, isLoading: false });
  sse.useSSELogs.mockReturnValue({
    logs: [],
    connected: true,
    streamState: 'connected',
    taskStatusMap: {},
    clearLogs: vi.fn(),
    reconnect: vi.fn(),
  });
  return renderHook(
    () =>
      usePipelineExecution({
        projectId: 'p1',
        definitionId: 'def-1',
        enabled: true,
        logOpen: overrides?.logOpen ?? false,
      }),
    { wrapper },
  );
}

describe('usePipelineExecution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('没有任何执行：不连接 SSE，也不锁定编辑', () => {
    const { result } = setup();
    expect(result.current.latestRunId).toBeUndefined();
    expect(result.current.hasActiveRun).toBe(false);
    expect(sse.useSSELogs).toHaveBeenCalledWith(undefined);
  });

  it('最新 run 运行中：连 SSE 并由活跃状态锁定', () => {
    const run = makeRun();
    const { result } = setup({
      latestItems: [{ id: 'run-1', status: 'running' }],
      run,
    });
    expect(sse.useSSELogs).toHaveBeenCalledWith('run-1');
    expect(result.current.run).toEqual(run);
    expect(result.current.hasActiveRun).toBe(true);
  });

  it('最新 run 已结束且日志弹窗关闭：不加载历史日志；打开弹窗后才连 SSE', () => {
    const run = makeRun({ status: 'success' });
    setup({ latestItems: [{ id: 'run-1', status: 'success' }], run, logOpen: false });
    expect(sse.useSSELogs).toHaveBeenLastCalledWith(undefined);
    vi.clearAllMocks();
    setup({ latestItems: [{ id: 'run-1', status: 'success' }], run, logOpen: true });
    expect(sse.useSSELogs).toHaveBeenLastCalledWith('run-1');
  });

  it('展示中的 run 已结束但存在更早的活跃 run：仍保持只读锁', () => {
    const run = makeRun({ status: 'success' });
    const { result } = setup({
      latestItems: [{ id: 'run-1', status: 'success' }],
      activeItems: [{ id: 'older', status: 'running' }],
      run,
    });
    expect(result.current.runActive).toBe(false);
    expect(result.current.hasActiveRun).toBe(true);
  });
});
