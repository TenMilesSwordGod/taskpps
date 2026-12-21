import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProvider } from './test-utils';
import EditorSubPipelineNode from '../nodes/EditorSubPipelineNode';
import EditorTaskNode from '../nodes/EditorTaskNode';
import EditorPostParentNode from '../nodes/EditorPostParentNode';
import EditorPostChildNode from '../nodes/EditorPostChildNode';
import EditorStartEndNode from '../nodes/EditorStartEndNode';
import EditorPipelineNode from '../nodes/EditorPipelineNode';
import type { TaskYAML } from '@/types';

/**
 * 容器嵌套规则校验测试
 * 验证:
 *   1. 各节点类型渲染结构正确（handle 端口、标签、样式）
 *   2. SubPipeline 有 in/out + 按需 post 端口；Task 仅有 in/out（v17 去噪）
 *   3. Post 父容器仅有 in 端口（不可再嵌套子容器端口）
 *   4. Post 子容器具有正确的 variant 样式
 *   5. Start/End 哨兵节点结构
 *   6. Pipeline 根容器结构
 */

function makeTask(taskName: string, command?: string): TaskYAML {
  return { name: taskName, command: command || 'echo hi', env: {}, retry: 0, depends_on: [] };
}

describe('SubPipeline 容器节点', () => {
  it('渲染时显示名称和执行策略角标', () => {
    const { unmount } = renderWithProvider(
      <EditorSubPipelineNode data={{ label: 'build', executionStrategy: 'sequential' }} />,
    );
    expect(screen.getByText('build')).toBeInTheDocument();
    // v9 (2026-12): 策略角标中文化（SEQ → 顺序）
    expect(screen.getByText('顺序')).toBeInTheDocument();
    unmount();
  });

  it('parallel 策略显示「并行 N」角标', () => {
    const { unmount } = renderWithProvider(
      <EditorSubPipelineNode data={{ label: 'par', executionStrategy: 'parallel', maxConcurrentTasks: 3 }} />,
    );
    expect(screen.getByText('并行 3')).toBeInTheDocument();
    unmount();
  });

  it('有 in/out/post 三端口 handle；无 post 配置时 post 为次要端口（默认隐藏）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorSubPipelineNode data={{ label: 'build' }} />,
    );
    const handles = container.querySelectorAll('[data-handleid]');
    const handleIds = Array.from(handles).map(h => h.getAttribute('data-handleid'));
    expect(handleIds).toContain('in');
    expect(handleIds).toContain('out');
    expect(handleIds).toContain('post');
    expect(handles.length).toBe(3);
    const postHandle = container.querySelector('[data-handleid="post"]') as HTMLElement;
    // v17 (2026-12-21，用户反馈圆点太多太密): 无 post 配置时 post 端口不常显，仅 hover/选中/拖线显形
    expect(postHandle).toHaveClass('workflow-handle-secondary');
    expect(postHandle).toHaveAttribute('data-handle-secondary', 'true');
    unmount();
  });

  it('配置了 post 钩子的 SubPipeline 才常显 post 端口（非次要）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorSubPipelineNode data={{ label: 'build', hasPost: true }} />,
    );
    const postHandle = container.querySelector('[data-handleid="post"]') as HTMLElement;
    expect(postHandle).not.toBeNull();
    expect(postHandle).not.toHaveClass('workflow-handle-secondary');
    expect(postHandle).not.toHaveAttribute('data-handle-secondary');
    unmount();
  });

  it('选中状态时显示系统蓝 ring（v10.2 去边框，Apple/Linear focus）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorSubPipelineNode data={{ label: 'build' }} selected={true} />,
    );
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    // v9 (2026-12): 选中态统一 primary 边框 + 2px ring，并由 data-selected 标记
    // v12 (2026-12-18): v10 主色改为黑白后，画布选中态使用 Apple 系统蓝 ring（ring-ring/25）
    // v10.2 (2026-12-18，Impeccable nested-cards)：组框不再画卡片边框/底色，选中只用系统蓝 ring 表达；
    // 避免“卡套卡”同时保留 Apple 蓝焦点环。
    expect(root).toHaveAttribute('data-selected', 'true');
    expect(root).toHaveClass('ring-2');
    expect(root).toHaveClass('ring-ring/25');
    expect(root).not.toHaveClass('border-ring');
    expect(root).not.toHaveClass('bg-card');
    unmount();
  });
});

describe('Task 容器节点', () => {
  it('渲染时显示任务名称和类型图标', () => {
    const { unmount } = renderWithProvider(
      <EditorTaskNode data={{ task: makeTask('compile'), taskType: 'command' }} />,
    );
    expect(screen.getByText('compile')).toBeInTheDocument();
    unmount();
  });

  it('只有 in/out 两端口 handle（Task 无 post 语义，v17 去噪）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorTaskNode data={{ task: makeTask('test') }} />,
    );
    const handles = container.querySelectorAll('[data-handleid]');
    const handleIds = Array.from(handles).map(h => h.getAttribute('data-handleid'));
    expect(handleIds).toContain('in');
    expect(handleIds).toContain('out');
    expect(handleIds).not.toContain('post');
    expect(handles.length).toBe(2);
    unmount();
  });

  it('when 条件存在时显示条件标签', () => {
    const { unmount } = renderWithProvider(
      <EditorTaskNode data={{ task: { ...makeTask('conditional'), when: '${BRANCH} == main' }, taskType: 'command' }} />,
    );
    expect(screen.getByText('${BRANCH} == main')).toBeInTheDocument();
    unmount();
  });
});

describe('Post 父容器节点', () => {
  it('仅有 in 端口（无 out/post）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorPostParentNode data={{ label: 'Post' }} />,
    );
    const handles = container.querySelectorAll('[data-handleid]');
    const handleIds = Array.from(handles).map(h => h.getAttribute('data-handleid'));
    expect(handleIds).toContain('in');
    expect(handleIds).not.toContain('out');
    expect(handleIds).not.toContain('post');
    expect(handles.length).toBe(1);
    unmount();
  });

  it('渲染时显示标题和红色图标', () => {
    const { unmount } = renderWithProvider(
      <EditorPostParentNode data={{ label: 'deploy Post' }} />,
    );
    expect(screen.getByText('deploy Post')).toBeInTheDocument();
    unmount();
  });
});

describe('Post 子容器节点', () => {
  it('仅有 in 端口', () => {
    const { container, unmount } = renderWithProvider(
      <EditorPostChildNode data={{ task: makeTask('notify'), postVariant: 'on_fail' }} />,
    );
    const handles = container.querySelectorAll('[data-handleid]');
    const handleIds = Array.from(handles).map(h => h.getAttribute('data-handleid'));
    expect(handleIds).toContain('in');
    expect(handleIds).not.toContain('out');
    expect(handles.length).toBe(1);
    unmount();
  });

  it('on_fail variant 显示"失败时"标签和红色强调条', () => {
    const { unmount } = renderWithProvider(
      <EditorPostChildNode data={{ task: makeTask('alert'), postVariant: 'on_fail' }} />,
    );
    expect(screen.getByText('失败时')).toBeInTheDocument();
    expect(screen.getByText('alert')).toBeInTheDocument();
    unmount();
  });

  it('on_success variant 显示"成功时"标签', () => {
    const { unmount } = renderWithProvider(
      <EditorPostChildNode data={{ task: makeTask('tag'), postVariant: 'on_success' }} />,
    );
    expect(screen.getByText('成功时')).toBeInTheDocument();
    unmount();
  });

  it('always variant 显示"始终"标签', () => {
    const { unmount } = renderWithProvider(
      <EditorPostChildNode data={{ task: makeTask('cleanup'), postVariant: 'always' }} />,
    );
    expect(screen.getByText('始终')).toBeInTheDocument();
    unmount();
  });
});

describe('Start/End 哨兵节点', () => {
  it('Start 节点仅有 out 端口', () => {
    const { container, unmount } = renderWithProvider(
      <EditorStartEndNode data={{ variant: 'start' }} />,
    );
    expect(screen.getByText('START')).toBeInTheDocument();
    const handles = container.querySelectorAll('[data-handleid]');
    const handleIds = Array.from(handles).map(h => h.getAttribute('data-handleid'));
    expect(handleIds).toContain('out');
    expect(handleIds).not.toContain('in');
    unmount();
  });

  it('End 节点仅有 in 端口', () => {
    const { container, unmount } = renderWithProvider(
      <EditorStartEndNode data={{ variant: 'end' }} />,
    );
    expect(screen.getByText('END')).toBeInTheDocument();
    const handles = container.querySelectorAll('[data-handleid]');
    const handleIds = Array.from(handles).map(h => h.getAttribute('data-handleid'));
    expect(handleIds).toContain('in');
    expect(handleIds).not.toContain('out');
    unmount();
  });
});

describe('Pipeline 根容器节点', () => {
  // v4 (2026-07): Bug#45 — Pipeline 新增 in 端口用于连接 Start
  it('有 in、out 和 post 端口', () => {
    const { container, unmount } = renderWithProvider(
      <EditorPipelineNode data={{ label: 'MyPipeline' }} />,
    );
    expect(screen.getByText('MyPipeline')).toBeInTheDocument();
    const handles = container.querySelectorAll('[data-handleid]');
    const handleIds = Array.from(handles).map(h => h.getAttribute('data-handleid'));
    expect(handleIds).toContain('in');
    expect(handleIds).toContain('out');
    expect(handleIds).toContain('post');
    // v17 (2026-12-21): 根容器是 sr-only 全画布包络，端口保留 DOM 锚点但始终隐藏
    for (const handle of handles) {
      expect(handle).toHaveClass('workflow-handle');
      expect((handle as HTMLElement).style.opacity).toBe('0');
      expect((handle as HTMLElement).style.pointerEvents).toBe('none');
    }
    unmount();
  });
});
