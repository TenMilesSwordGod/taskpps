import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { RunResponse } from '@/types';
import ExecutionLogDialog from './ExecutionLogDialog';

const viewerProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('./LogViewer', () => ({
  default: (props: Record<string, unknown>) => {
    viewerProps.current = props;
    return <div data-testid="log-viewer" />;
  },
}));

function makeRun(): RunResponse {
  return {
    id: 'run-1',
    pipeline_name: 'exec-demo',
    pipeline_file: 'exec-demo.yaml',
    pipeline_id: 'exec-demo',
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
    started_at: '2026-12-23T00:00:00Z',
    finished_at: null,
    created_at: '2026-12-23T00:00:00Z',
    task_summary: {},
    duration_ms: 12_000,
    tasks: [],
  };
}

describe('ExecutionLogDialog', () => {
  it('用居中 Dialog 展示运行信息，并把筛选与实时状态传给 LogViewer', () => {
    viewerProps.current = null;
    const onSelectedTaskIdChange = vi.fn();
    render(
      <ExecutionLogDialog
        open
        onOpenChange={vi.fn()}
        run={makeRun()}
        logs={[]}
        connected
        streamState="connected"
        runActive
        selectedTaskId="build.compile"
        onSelectedTaskIdChange={onSelectedTaskIdChange}
        onClearLogs={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: '运行日志' })).toBeInTheDocument();
    expect(screen.getByText('exec-demo')).toBeInTheDocument();
    expect(screen.getByText('calm_hopper')).toBeInTheDocument();
    expect(screen.getByText('运行中')).toBeInTheDocument();
    expect(screen.getByText('耗时 00:12')).toBeInTheDocument();
    expect(screen.getByTestId('execution-log-dialog')).toHaveClass('h-[min(82vh,760px)]');
    expect(viewerProps.current).toMatchObject({
      selectedTaskId: 'build.compile',
      runActive: true,
      streamState: 'connected',
      connected: true,
    });
    // 清除任务筛选按钮由 LogViewer 的回调暴露，父页面收到 null 以显示全部任务
    (viewerProps.current?.onClearTaskFilter as () => void)();
    expect(onSelectedTaskIdChange).toHaveBeenCalledWith(null);
  });

  it('关闭时不渲染弹窗内容', () => {
    render(
      <ExecutionLogDialog
        open={false}
        onOpenChange={vi.fn()}
        run={makeRun()}
        logs={[]}
        connected={false}
        streamState="idle"
        runActive={false}
        selectedTaskId={null}
        onSelectedTaskIdChange={vi.fn()}
        onClearLogs={vi.fn()}
      />,
    );
    expect(screen.queryByRole('heading', { name: '运行日志' })).not.toBeInTheDocument();
  });
});
