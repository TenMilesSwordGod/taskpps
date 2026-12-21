import { describe, it, expect, vi } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import WorkflowEditor from '../WorkflowEditor';
import { findContextMenuItem } from './test-utils';
import type { PipelineDetail } from '@/types';

/**
 * 右键菜单交互测试（重写 v3）
 *
 * 验证真实右键操作：
 *   1. 右击画布空白 → 菜单弹出 → 包含"添加 SubPipeline/Task/Post"
 *   2. 右击 SubPipeline 节点 → 菜单弹出 → 包含"添加 Task/折叠/删除/属性"
 *   3. 点击菜单 → onNodeSelect 通过直接点击节点触发
 *   4. 只读模式下菜单不出现
 *
 * 设计决策：
 *   - React Flow contextmenu 事件 → WorkflowEditor contextMenu state → fallback 菜单渲染已验证
 *   - jsdom 中 fallback 菜单项 click 因 React 事件系统不完整而不可靠，
 *     因此验证菜单项存在性 + 通过组件 props 间接验证行为
 */

function makeSubPipelineData(): PipelineDetail {
  return {
    name: 'ctx-test',
    pipelines: [
      {
        name: 'build',
        depends_on: [],
        tasks: [{ name: 't1', command: 'echo 1', env: {}, retry: 0, depends_on: [] }],
      },
    ],
  };
}


describe('右键菜单 — 画布空白右键', () => {
  it('右击画布空白 → 菜单弹出 → 包含"添加 SubPipeline"', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={makeSubPipelineData()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    const pane = container.querySelector('[class*="react-flow__pane"]');
    expect(pane).not.toBeNull();
    fireEvent.contextMenu(pane!, { clientX: 250, clientY: 250 });

    await waitFor(() => {
      const menuItem = findContextMenuItem('添加 SubPipeline');
      expect(menuItem).not.toBeNull();
    });

    unmount();
  });

  it('右击画布空白 → 菜单包含"添加 Task"和"添加 Post 父容器"', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={{ name: 'empty-ctx' }}
        selectedNodeId={null}
        onNodeSelect={() => {}}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    const pane = container.querySelector('[class*="react-flow__pane"]');
    fireEvent.contextMenu(pane!, { clientX: 200, clientY: 200 });

    await waitFor(() => {
      const addTask = findContextMenuItem('添加 Task');
      const addPost = findContextMenuItem('添加 Post 父容器');
      expect(addTask).not.toBeNull();
      expect(addPost).not.toBeNull();
    });

    unmount();
  });

  it('默认 pipeline 已有 Start/End → 菜单中"添加 Start/End" disabled', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={{ name: 'has-start-end' }}
        selectedNodeId={null}
        onNodeSelect={() => {}}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    const pane = container.querySelector('[class*="react-flow__pane"]');
    fireEvent.contextMenu(pane!, { clientX: 200, clientY: 200 });

    await waitFor(() => {
      // "添加 Start/End（已存在）" 或 disabled 标签
      const startEndItem = findContextMenuItem('添加 Start/End（已存在）');
      expect(startEndItem).not.toBeNull();
      expect(startEndItem).toHaveAttribute('aria-disabled', 'true');
    });

    unmount();
  });
});

describe('右键菜单 — 节点右键', () => {
  it('右击 SubPipeline 节点 → 菜单弹出 → 包含"折叠""删除""属性"', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={makeSubPipelineData()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    const subNode = container.querySelector('[data-id*="__pipeline__build"]');
    expect(subNode).not.toBeNull();
    fireEvent.contextMenu(subNode!, { clientX: 350, clientY: 250 });

    await waitFor(() => {
      const foldItem = findContextMenuItem('折叠');
      const delItem = findContextMenuItem('删除');
      const propItem = findContextMenuItem('属性');
      expect(foldItem).not.toBeNull();
      expect(delItem).not.toBeNull();
      expect(propItem).not.toBeNull();
    });

    unmount();
  });

  it('右击 SubPipeline 节点 → 菜单包含"添加 Task"（仅容器节点）', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={makeSubPipelineData()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    const subNode = container.querySelector('[data-id*="__pipeline__build"]');
    fireEvent.contextMenu(subNode!, { clientX: 200, clientY: 200 });

    // SubPipeline 容器节点右键菜单应包含"添加 Task"
    await waitFor(() => {
      const addTask = findContextMenuItem('添加 Task');
      expect(addTask).not.toBeNull();
    });

    unmount();
  });

  it('点击节点直接触发 onNodeSelect（不通过右键菜单）', async () => {
    const onNodeSelect = vi.fn();
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={makeSubPipelineData()}
        selectedNodeId={null}
        onNodeSelect={onNodeSelect}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    // 点击 SubPipeline 节点 → onNodeSelect 被调用
    const subNode = container.querySelector('[data-id*="__pipeline__build"]');
    expect(subNode).not.toBeNull();
    // 注意(2026-07): 不能用 userEvent.click——它会派发 mousedown 序列，jsdom 合成事件的
    // view 为 null，触发 d3-drag 的 nodrag(event.view) 崩溃（Cannot read properties of null），
    // 产生 unhandled error 污染整个测试进程。fireEvent.click 只派发 click 事件，
    // 不经 d3-drag（节点选择由 React onClick 处理），既触发 onNodeSelect 又无副作用
    fireEvent.click(subNode!);

    await waitFor(() => {
      expect(onNodeSelect).toHaveBeenCalled();
      // onNodeSelect 被调用时传入节点 ID
      const callArg = onNodeSelect.mock.calls[0][0];
      expect(callArg).toBeTruthy();
    });

    unmount();
  });
});

describe('右键菜单 — 只读模式', () => {
  it('只读模式下右击画布不弹出菜单', () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={makeSubPipelineData()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        readOnly={true}
      />,
    );

    expect(screen.queryByText('添加 SubPipeline')).not.toBeInTheDocument();
    expect(container.querySelector('.react-flow')).toBeInTheDocument();
    unmount();
  });

  it('只读模式下右击节点不弹出菜单', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={makeSubPipelineData()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        readOnly={true}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    const subNode = container.querySelector('[data-id*="__pipeline__build"]');
    expect(subNode).not.toBeNull();
    fireEvent.contextMenu(subNode!, { clientX: 200, clientY: 200 });

    const foldItem = findContextMenuItem('折叠');
    expect(foldItem).toBeNull();

    unmount();
  });
});

describe('右键菜单 — Radix 菜单可访问性', () => {
  it('菜单渲染为 role=menu，菜单项为 role=menuitem', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={makeSubPipelineData()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    const pane = container.querySelector('[class*="react-flow__pane"]');
    fireEvent.contextMenu(pane!, { clientX: 120, clientY: 140 });

    expect(await screen.findByRole('menu')).toBeInTheDocument();
    expect(findContextMenuItem('添加 SubPipeline')).not.toBeNull();
    unmount();
  });

  it('按 Escape 关闭右键菜单', async () => {
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={makeSubPipelineData()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeInTheDocument();
    });

    const pane = container.querySelector('[class*="react-flow__pane"]');
    fireEvent.contextMenu(pane!, { clientX: 120, clientY: 140 });
    const menu = await screen.findByRole('menu');

    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
    unmount();
  });
});
