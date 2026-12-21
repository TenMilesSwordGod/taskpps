import { describe, it, expect } from 'vitest';
import { waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import WorkflowEditor from '../WorkflowEditor';
import type { PipelineDetail } from '@/types';

/**
 * Bug #51 RED 测试：编辑模式缺少查看模式的点状背景布局
 *
 * 预期行为：编辑模式的画布背景（容器底色 + 点状图案参数）应与查看模式
 * （PipelineGraph.tsx）保持一致，确保两种模式间切换时视觉连贯。
 *
 * v8 (2026-12): 画布底色与点状颜色迁移到语义 token（--canvas / --canvas-dot），
 * 因此断言改为 class 与 CSS 变量，而非旧硬编码十六进制。
 *
 * RED 阶段：以上断言在修复前因不一致必然失败。
 */

function factory(): PipelineDetail {
  return {
    name: 'bg-test',
    pipelines: [
      {
        name: 'build',
        depends_on: [],
        tasks: [{ name: 't1', command: 'echo 1', env: {}, retry: 0, depends_on: [] }],
      },
    ],
  };
}

describe('Bug#51 — 编辑模式背景与查看模式一致', () => {
  it('容器底色使用 canvas 语义 token', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={factory()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        onGraphChange={() => {}}
      />,
    );

    // 等 ReactFlow 渲染完成
    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    // 编辑器根容器通过 bg-canvas 绑定 --canvas token
    const wrapper = container.querySelector('[data-testid="workflow-editor-root"]') as HTMLElement;
    expect(wrapper).not.toBeNull();
    expect(wrapper).toHaveClass('bg-canvas');

    unmount();
  });

  it('点状 Background gap 应与查看模式一致（v13: gap=16，n8n 参考网格密度）', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={factory()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        onGraphChange={() => {}}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    // Background 组件渲染 SVG <pattern> 元素，gap → pattern width/height
    const pattern = container.querySelector('pattern');
    expect(pattern).not.toBeNull();
    // 修复前 gap=20 → width/height='20'，查看模式 gap=18 → width/height='18'
    expect(pattern!.getAttribute('width')).toBe('16');
    expect(pattern!.getAttribute('height')).toBe('16');

    unmount();
  });

  it('点状颜色使用 canvas-dot 语义 token', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={factory()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        onGraphChange={() => {}}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    // @xyflow/react Background 用 CSS 自定义属性传递颜色
    // （见 node_modules 源码：style={{ '--xy-background-pattern-color-props': color }}）
    const bg = container.querySelector('[data-testid="rf__background"]');
    expect(bg).not.toBeNull();
    expect(bg!.getAttribute('style')).toContain('var(--canvas-dot)');

    unmount();
  });
});
