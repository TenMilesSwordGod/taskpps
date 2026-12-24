import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderWithProviders, screen, fireEvent, cleanup } from '@/test/render';
import { Routes, Route } from 'react-router-dom';
import { forwardRef, useImperativeHandle } from 'react';
import type { PipelineDetail, RunResponse } from '@/types';

const pipeline: PipelineDetail = {
  name: 'exec-demo',
  pipelines: [
    {
      name: 'build',
      depends_on: [],
      tasks: [
        { name: 'compile', command: 'make', env: {}, retry: 0, depends_on: [] },
        { name: 'package', command: 'make dist', env: {}, retry: 0, depends_on: ['compile'] },
      ],
    },
  ],
};

const executionState = vi.hoisted(() => ({
  value: {
    latestRunId: undefined as string | undefined,
    latestSummary: undefined as unknown,
    run: undefined as RunResponse | undefined,
    runActive: false,
    hasActiveRun: false,
    latestLoading: false,
    logs: [],
    connected: false,
    streamState: 'idle',
    taskStatusMap: {},
    clearLogs: () => {},
    reconnectLogs: () => {},
  },
}));

vi.mock('@/api/pipelines', () => ({
  usePipelineById: () => ({ data: pipeline, isLoading: false }),
  usePipelineByFile: () => ({ data: undefined, isLoading: false }),
  usePipelines: () => ({ data: { items: [], folders: [] } }),
  useSavePipelineById: () => ({ mutate: vi.fn(), isPending: false }),
  useSavePipelineByFile: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/useIsAdmin', () => ({ useIsAdmin: () => false }));
vi.mock('@/api/agents', () => ({ useAgentsWithConfig: () => ({ data: [] }) }));
vi.mock('@/api/credentials', () => ({ useCredentials: () => ({ data: [] }) }));
vi.mock('@/features/pipelines/usePipelineExecution', () => ({
  usePipelineExecution: () => executionState.value,
}));

const editorProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('@/features/pipelines/workflow/WorkflowEditor', () => ({
  default: forwardRef((props: Record<string, unknown>, ref) => {
    editorProps.current = props;
    useImperativeHandle(ref, () => ({
      deleteNode: () => {},
      updateNode: () => {},
      updateGraph: () => {},
      markClean: () => {},
      get isDirty() {
        return false;
      },
    }));
    return (
      <div data-testid="workflow-editor">
        <button
          type="button"
          onClick={() => (props.onOpenRunLog as ((task: string) => void) | undefined)?.('build.compile')}
        >
          mock-node-log
        </button>
      </div>
    );
  }),
}));
const yamlProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('@/features/pipelines/YamlEditor', async () => {
  const React = await import('react');
  const Mock = React.forwardRef((props: Record<string, unknown>) => {
    yamlProps.current = props;
    return React.createElement('div', { 'data-testid': 'yaml-editor' });
  });
  return { default: Mock };
});
vi.mock('@/features/pipelines/workflow/NodePalette', () => ({ default: () => <div data-testid="node-palette" /> }));
vi.mock('@/features/pipelines/workflow/PropertyPanel', () => ({ default: () => <div /> }));
vi.mock('@/features/pipelines/HelpPanel', () => ({ HelpPanel: () => <div /> }));
vi.mock('@/components/PipelineBreadcrumb', () => ({ default: () => <div /> }));
vi.mock('@/components/TriggerRunModal', () => ({ default: () => null }));
const logDialogState = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('@/features/runs/ExecutionLogDialog', () => ({
  default: (props: Record<string, unknown>) => {
    logDialogState.current = props;
    return props.open ? (
      <div
        data-testid="execution-log-dialog"
        data-task={String(props.selectedTaskId ?? '')}
        data-run-active={String(props.runActive)}
      />
    ) : null;
  },
}));

const PipelineDetailPage = (await import('@/features/pipelines/PipelineDetailPage')).default;

function makeRun(): RunResponse {
  return {
    id: 'run-1',
    pipeline_name: 'exec-demo',
    pipeline_file: 'exec-demo.yaml',
    pipeline_id: 'exec-demo',
    pipeline_version: 'v1',
    project_id: 'proj-1',
    project_name: 'proj',
    display_name: 'calm_hopper',
    version_changed: false,
    status: 'running',
    error: null,
    operator: null,
    operator_nickname: null,
    params: {},
    console_log_path: '',
    started_at: '2026-12-23T00:00:00Z',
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
        started_at: '2026-12-23T00:00:00Z',
        finished_at: null,
        created_at: '2026-12-23T00:00:00Z',
        duration_ms: null,
      },
    ],
  };
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId/pipelines/:definitionId" element={<PipelineDetailPage />} />
    </Routes>,
    { route: '/projects/proj-1/pipelines/def-12345678' },
  );
}

describe('PipelineDetailPage 执行状态集成', () => {
  beforeEach(() => {
    editorProps.current = null;
    yamlProps.current = null;
    logDialogState.current = null;
    executionState.value = {
      latestRunId: undefined,
      latestSummary: undefined,
      run: undefined,
      runActive: false,
      hasActiveRun: false,
      latestLoading: false,
      logs: [],
      connected: false,
      streamState: 'idle',
      taskStatusMap: {},
      clearLogs: () => {},
      reconnectLogs: () => {},
    };
  });
  afterEach(() => cleanup());

  it('运行中：画布/YAML 只读、保存与触发按钮禁用，并提示运行中锁定', async () => {
    executionState.value = {
      ...executionState.value,
      latestRunId: 'run-1',
      run: makeRun(),
      runActive: true,
      hasActiveRun: true,
    };
    renderPage();

    expect(await screen.findByTestId('workflow-editor')).toBeInTheDocument();
    expect(editorProps.current?.locked).toBe(true);
    expect(yamlProps.current?.readOnly).toBe(true);
    expect(screen.getByRole('button', { name: /触发运行/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /保存/ })).toBeDisabled();
    expect(screen.getByText('运行中，画布与 YAML 已锁定')).toBeInTheDocument();
  });

  it('把最新 run 的 Task/分组状态传给画布节点；节点日志预筛选对应任务', async () => {
    executionState.value = {
      ...executionState.value,
      latestRunId: 'run-1',
      run: makeRun(),
      runActive: true,
      hasActiveRun: true,
    };
    renderPage();
    expect(await screen.findByTestId('workflow-editor')).toBeInTheDocument();
    const runStates = editorProps.current?.runStates as Record<string, { status: string }>;
    expect(runStates['__task__build.compile']?.status).toBe('running');
    expect(runStates['__pipeline__build']).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'mock-node-log' }));
    expect(logDialogState.current?.open).toBe(true);
    expect(logDialogState.current?.selectedTaskId).toBe('build.compile');
    expect(screen.getByTestId('execution-log-dialog')).toHaveAttribute('data-task', 'build.compile');
  });

  it('空闲且已结束时：顶部「运行日志」打开全部任务，画布可编辑', async () => {
    executionState.value = {
      ...executionState.value,
      latestRunId: 'run-1',
      run: makeRun(),
      runActive: false,
      hasActiveRun: false,
    };
    renderPage();
    expect(await screen.findByTestId('workflow-editor')).toBeInTheDocument();
    expect(editorProps.current?.locked).toBe(false);
    expect(yamlProps.current?.readOnly).toBe(false);
    expect(screen.getByRole('button', { name: /触发运行/ })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /运行日志/ }));
    expect(logDialogState.current?.open).toBe(true);
    expect(logDialogState.current?.selectedTaskId).toBeNull();
    expect(screen.getByTestId('execution-log-dialog')).toHaveAttribute('data-task', '');
  });

  it('没有执行记录时不显示运行日志入口', async () => {
    renderPage();
    expect(await screen.findByTestId('workflow-editor')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /运行日志/ })).not.toBeInTheDocument();
  });
});
