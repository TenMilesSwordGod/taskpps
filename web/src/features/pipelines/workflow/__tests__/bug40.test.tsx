import { describe, it, expect } from 'vitest';
import { fireEvent, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import WorkflowEditor from '../WorkflowEditor';
import type { PipelineDetail } from '@/types';

/**
 * Bug #40 回归测试：右键上下文菜单双重渲染。
 *
 * 预期行为：右键唤起的上下文菜单只应渲染一份（v8 2026-12 迁移为 Radix DropdownMenu，
 * portal 到 document.body，role=menu/menuitem）。
 * 历史问题：旧实现同时渲染两套菜单导致同一菜单项出现两次（zIndex 冲突/闪烁）。
 *
 * 断言：右键画布空白后，菜单项"添加 SubPipeline"在整个文档中只出现 1 次，
 * 且页面只存在一个 role=menu 容器。
 */

function makeSimplePipeline(): PipelineDetail {
  return {
    name: 'ctx-dup',
    pipelines: [
      {
        name: 'build',
        depends_on: [],
        tasks: [{ name: 't1', command: 'echo 1', env: {}, retry: 0, depends_on: [] }],
      },
    ],
  };
}

// 统计整个文档（含 portal 到 document.body 的菜单）中匹配文本的元素数量
function countByText(text: string): number {
  const all = document.body.querySelectorAll('*');
  let count = 0;
  for (const el of all) {
    // 仅统计"叶子文本节点直接持有该文本"的元素，避免祖先容器被重复计数
    const own = Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent?.trim() ?? '')
      .join('');
    if (own === text) count += 1;
  }
  return count;
}

describe('Bug#40 — 右键上下文菜单双重渲染', () => {
  it('右键画布空白后，同一菜单项只应渲染一份', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={makeSimplePipeline()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        onGraphChange={() => {}}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    // 右键画布空白区域（pane）唤起上下文菜单
    const pane = container.querySelector('.react-flow__pane');
    expect(pane).not.toBeNull();
    fireEvent.contextMenu(pane!, { clientX: 300, clientY: 200 });

    // 等待菜单渲染
    await waitFor(() => {
      expect(countByText('添加 SubPipeline')).toBeGreaterThan(0);
    });

    // 页面中只应存在一个菜单容器（Radix DropdownMenu portal）
    expect(document.querySelectorAll('[role="menu"]').length).toBe(1);

    // 菜单项"添加 SubPipeline"在文档中只应出现 1 次（双重渲染会出现 2 次）
    expect(countByText('添加 SubPipeline')).toBe(1);

    unmount();
  });
});
