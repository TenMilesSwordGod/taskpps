import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Edge, Node } from '@xyflow/react';
import { renderWithProviders } from '@/test/render';
import PropertyPanel from '../PropertyPanel';
import AddNextNodeDialog from '../AddNextNodeDialog';
import WorkflowEditor from '../WorkflowEditor';
import type { EditorNodeData } from '../yamlToNodes';
import type { PipelineDetail } from '@/types';

/**
 * v13 (2026-12-21，第六轮 n8n 式画布) 新功能测试
 *
 * 覆盖本次新增的三块可验证行为：
 *  1. NDV 三栏详情：左右栏展示真实的上下游依赖（来自 edges / depends_on），不是占位假数据；
 *  2. Add next 节点选择弹层：可按关键字搜索并回调选中的任务类型；
 *  3. 画布节点悬浮工具条 + 添加下一步：选中任务节点后出现工具条，选择 CMD 后
 *     新节点落在同一子流水线内，并通过 explicit 边连到源节点（onGraphChange 回传）。
 */

function taskPipeline(): PipelineDetail {
  return {
    name: 'ndv-test',
    pipelines: [
      {
        name: 'build',
        depends_on: [],
        tasks: [
          { name: 'compile', command: 'echo compile', env: {}, retry: 0, depends_on: [] },
          { name: 'bundle', command: 'echo bundle', env: {}, retry: 0, depends_on: ['compile'] },
        ],
      },
    ],
  };
}

function makeTaskNode(id: string, name: string): Node<EditorNodeData> {
  return {
    id,
    type: 'editorTask',
    position: { x: 0, y: 0 },
    data: {
      task: { name, command: `echo ${name}`, env: {}, retry: 0, depends_on: [] },
      taskType: 'command',
      subpipelineName: 'build',
    },
  };
}

describe('NDV 三栏详情（v13）', () => {
  it('输入/输出栏展示真实的上游依赖与下游任务', async () => {
    const compile = makeTaskNode('__task__build.compile', 'compile');
    const bundle = makeTaskNode('__task__build.bundle', 'bundle');
    const edge: Edge = {
      id: 'e1',
      source: compile.id,
      target: bundle.id,
      type: 'default',
    };
    renderWithProviders(
      <PropertyPanel
        selectedNode={compile}
        visible
        onClose={() => {}}
        onSave={() => {}}
        onDelete={() => {}}
        nodes={[compile, bundle]}
        edges={[edge]}
      />,
    );

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
    // 三栏标题
    expect(screen.getByRole('heading', { name: '输入' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '输出' })).toBeInTheDocument();
    // 左栏：compile 无上游；右栏：下游任务为 bundle
    expect(screen.getByText('无上游依赖')).toBeInTheDocument();
    expect(screen.getByText('下游任务')).toBeInTheDocument();
    expect(screen.getByText('bundle')).toBeInTheDocument();
    // 节点信息为真实字段（超时默认值 / 重试 0）
    expect(screen.getByText('节点类型')).toBeInTheDocument();
    expect(screen.getByText('0 次')).toBeInTheDocument();
  });

  it('任务带 depends_on 时，即使画布尚未连线也能在输入栏看到上游', async () => {
    const bundle: Node<EditorNodeData> = {
      ...makeTaskNode('__task__build.bundle', 'bundle'),
      data: {
        task: { name: 'bundle', command: 'echo bundle', env: {}, retry: 0, depends_on: ['compile'] },
        taskType: 'command',
        subpipelineName: 'build',
      },
    };
    renderWithProviders(
      <PropertyPanel
        selectedNode={bundle}
        visible
        onClose={() => {}}
        onSave={() => {}}
        onDelete={() => {}}
        nodes={[makeTaskNode('__task__build.compile', 'compile'), bundle]}
        edges={[]}
      />,
    );
    await screen.findByRole('dialog');
    expect(screen.getByText('compile')).toBeInTheDocument();
  });
});

describe('AddNextNodeDialog（v13）', () => {
  it('可搜索任务类型并回调选中项', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderWithProviders(
      <AddNextNodeDialog
        open
        sourceLabel="install-deps"
        onOpenChange={() => {}}
        onSelect={onSelect}
      />,
    );
    expect(await screen.findByText('添加下一步')).toBeInTheDocument();
    expect(screen.getByText('在「install-deps」之后添加任务')).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('搜索任务类型…'), '插件');
    expect(screen.queryByText('CMD')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /PLUGIN/ }));
    expect(onSelect).toHaveBeenCalledWith('plugin');
  });
});

describe('画布节点悬浮工具条 + Add next（v13）', () => {
  it('选中任务节点显示工具条；添加下一步后新节点与源节点通过 explicit 边相连', async () => {
    const onGraphChange = vi.fn();
    renderWithProviders(
      <WorkflowEditor
        pipeline={taskPipeline()}
        selectedNodeId="__task__build.compile"
        onNodeSelect={() => {}}
        onGraphChange={onGraphChange}
      />,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-node-kind="task"]')).not.toBeNull();
    });

    const addNext = await screen.findByRole('button', { name: '添加下一步' });
    // 用 fireEvent.click 规避 jsdom 下 d3-drag 对 React Flow 内按钮点击的已知报错
    fireEvent.click(addNext);
    // 弹层出现后选择 CMD（按钮名包含 CMD + 说明）
    const cmdOption = await screen.findByRole('button', { name: /^CMD/ });
    fireEvent.click(cmdOption);

    await waitFor(() => {
      expect(onGraphChange).toHaveBeenCalled();
    });
    const lastCall = onGraphChange.mock.calls[onGraphChange.mock.calls.length - 1];
    const nodes = lastCall[0] as Node<EditorNodeData>[];
    const edges = lastCall[1] as Edge[];
    const created = nodes.find((n) => n.type === 'editorTask' && n.data?.task?.name === '新任务');
    expect(created).toBeTruthy();
    expect(created!.parentId).toBe('__pipeline__build');
    const newEdge = edges.find((e) => e.target === created!.id);
    expect(newEdge).toBeTruthy();
    expect(newEdge!.source).toBe('__task__build.compile');
    expect(newEdge!.data?.edgeType).toBe('explicit');
  });

  it('只读模式不渲染节点悬浮工具条', async () => {
    renderWithProviders(
      <WorkflowEditor
        pipeline={taskPipeline()}
        selectedNodeId="__task__build.compile"
        onNodeSelect={() => {}}
        readOnly
      />,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-node-kind="task"]')).not.toBeNull();
    });
    expect(screen.queryByRole('button', { name: '添加下一步' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '删除节点' })).not.toBeInTheDocument();
  });

  it('节点右键菜单「属性」会请求打开三栏详情', async () => {
    const onNodeOpenDetails = vi.fn();
    renderWithProviders(
      <WorkflowEditor
        pipeline={taskPipeline()}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        onNodeOpenDetails={onNodeOpenDetails}
      />,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-node-kind="task"]')).not.toBeNull();
    });
    const nodeEl = document.querySelector('.react-flow__node[data-id="__task__build.compile"]') as HTMLElement;
    expect(nodeEl).not.toBeNull();
    fireEvent.contextMenu(nodeEl, { clientX: 120, clientY: 120 });
    const menuItem = await screen.findByRole('menuitem', { name: '属性' });
    fireEvent.click(menuItem);
    expect(onNodeOpenDetails).toHaveBeenCalledWith('__task__build.compile');
  });
});
