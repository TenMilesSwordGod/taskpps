import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import NodeRunBadge from '../nodes/NodeRunBadge';
import { formatNodeDuration } from '../nodes/runDuration';
import type { NodeRunState } from '../RunStatusContext';

function state(overrides: Partial<NodeRunState> = {}): NodeRunState {
  return { status: 'success', taskName: 'build.compile', durationMs: 1250, ...overrides };
}

describe('NodeRunBadge', () => {
  it('展示状态与耗时，队列中不显示耗时', () => {
    const { rerender } = render(<NodeRunBadge state={state()} />);
    expect(screen.getByText('成功')).toBeInTheDocument();
    expect(screen.getByText('1.3s')).toBeInTheDocument();

    rerender(<NodeRunBadge state={state({ status: 'pending', durationMs: null })} />);
    expect(screen.getByText('排队')).toBeInTheDocument();
    expect(screen.queryByText(/s$/)).not.toBeInTheDocument();
  });

  it('运行中带有旋转图标，耗时实时刷新', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T00:00:10Z'));
    try {
      const { rerender } = render(
        <NodeRunBadge state={state({ status: 'running', durationMs: null, startedAt: '2026-12-23T00:00:05Z' })} />,
      );
      expect(screen.getByText('运行中')).toBeInTheDocument();
      expect(screen.getByText('运行中').className).toContain('text-info');
      expect(screen.getByText('5.0s')).toBeInTheDocument();
      expect(document.querySelector('.animate-spin')).not.toBeNull();

      act(() => {
        vi.advanceTimersByTime(2000);
      });
      rerender(
        <NodeRunBadge state={state({ status: 'running', durationMs: null, startedAt: '2026-12-23T00:00:05Z' })} />,
      );
      expect(screen.getByText('7.0s')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('成功态采用中性胶囊：中性描边、无阴影、仅图标保留绿色，标签退为中性', () => {
    const { container } = render(<NodeRunBadge state={state()} interactive onOpenLog={vi.fn()} />);
    const badge = container.querySelector('[data-testid="node-run-badge"]') as HTMLElement;
    expect(badge.className).toContain('border-border');
    expect(badge.className).toContain('bg-card');
    expect(badge.className).not.toMatch(/shadow-/);
    const label = screen.getByText('成功');
    expect(label.className).toContain('text-muted-foreground');
    expect(label.className).not.toContain('text-success');
    expect(badge.querySelector('svg')?.getAttribute('class')).toContain('text-success');
  });

  it('inline 变体不渲染容器边框/底色，供 SubPipeline header 安静展示', () => {
    const { container } = render(
      <NodeRunBadge state={state({ aggregated: true, taskName: undefined })} variant="inline" />,
    );
    const badge = container.querySelector('[data-testid="node-run-badge"]') as HTMLElement;
    expect(badge.className).not.toMatch(/(^|\s)border/);
    expect(badge.className).not.toContain('bg-card');
    expect(badge.className).toContain('text-[11.5px]');
  });

  it('可交互时用真实 button 打开该任务日志，并阻止事件冒泡', () => {
    const onOpenLog = vi.fn();
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <NodeRunBadge state={state({ status: 'failed', taskName: 'build.compile' })} interactive onOpenLog={onOpenLog} />
      </div>,
    );
    const button = screen.getByRole('button', { name: /任务 build\.compile，失败.*点击查看日志/ });
    expect(button).toBeInTheDocument();
    expect(screen.getByText('日志')).toBeInTheDocument();
    fireEvent.click(button);
    expect(onOpenLog).toHaveBeenCalledWith('build.compile');
    expect(onParentClick).not.toHaveBeenCalled();
  });

  it('分组汇总 / 无 taskName 时不可点击打开日志', () => {
    const { container } = render(
      <NodeRunBadge
        state={state({ aggregated: true, taskName: undefined })}
        interactive
        onOpenLog={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(container.querySelector('[data-testid="node-run-badge"]')).not.toBeNull();
  });

  it('长耗时格式化为 m / h', () => {
    expect(formatNodeDuration(12_000)).toBe('12s');
    expect(formatNodeDuration(83_000)).toBe('1m 23s');
    expect(formatNodeDuration(3_720_000)).toBe('1h 02m');
  });
});
