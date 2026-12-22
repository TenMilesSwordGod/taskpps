import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { Edge, Node } from '@xyflow/react';
import { renderWithProviders } from '@/test/render';
import { renderWithProvider } from './test-utils';
import { yamlToNodes } from '../yamlToNodes';
import { nodesToYaml } from '../nodesToYaml';
import { layoutGraph } from '../layoutGraph';
import EditorTaskNode from '../nodes/EditorTaskNode';
import EditorStartEndNode from '../nodes/EditorStartEndNode';
import EditorPostParentNode from '../nodes/EditorPostParentNode';
import EditorSubPipelineNode from '../nodes/EditorSubPipelineNode';
import PropertyPanel from '../PropertyPanel';
import WorkflowEditor from '../WorkflowEditor';
import type { PipelineDetail } from '@/types';

/**
 * v14 (2026-12-21，用户反馈：连线/箭头不对、点击节点无属性框) 回归测试
 *
 * 覆盖：
 *  1. START/END 连到真实入口/出口任务（display 边），而不是不可见的根容器；
 *  2. 连线样式与 n8n 参考一致（2px 线宽、12.5 箭头、marker strokeWidth 2）；
 *  3. Handle 位于瓦片的垂直中心（top 44px），不再挂到节点盒 50%（标签中间）；
 *     v18 瓦片从 80×80 加宽为 104×80，垂直中心仍 44px；
 *  4. display 边不写回 YAML（roundtrip 语义不变）；
 *  5. 查看/编辑模式点击节点都能打开属性框；START 节点显示只读说明而不是空表单。
 */

function samplePipeline(): PipelineDetail {
  return {
    name: 'edges-test',
    pipelines: [
      {
        name: 'prepare',
        depends_on: [],
        tasks: [
          { name: 'install', command: 'npm ci', env: {}, retry: 0, depends_on: [] },
          { name: 'lint', command: 'npm run lint', env: {}, retry: 0, depends_on: ['install'] },
        ],
      },
      {
        name: 'build',
        depends_on: ['prepare'],
        tasks: [{ name: 'compile', command: 'npm run build', env: {}, retry: 0, depends_on: [] }],
      },
    ],
  };
}

describe('START/END 展示边与连线视觉（v14）', () => {
  it('START 连入口容器、出口容器连 END；不再指向不可见根容器或容器内任务', () => {
    const { edges, nodes } = yamlToNodes(samplePipeline());
    const startEdge = edges.find((e) => e.source === '__start__' && e.target === '__pipeline__prepare');
    const endEdge = edges.find((e) => e.source === '__pipeline__build' && e.target === '__end__');
    expect(startEdge).toBeDefined();
    expect(endEdge).toBeDefined();
    expect(startEdge!.data?.edgeType).toBe('display');
    expect(endEdge!.data?.edgeType).toBe('display');
    expect(startEdge).toMatchObject({ sourceHandle: 'out', targetHandle: 'in' });
    expect(endEdge).toMatchObject({ sourceHandle: 'out', targetHandle: 'in' });
    expect(edges.find((e) => e.source === '__start__' && e.target.startsWith('__task__'))).toBeUndefined();
    expect(edges.find((e) => e.source.startsWith('__task__') && e.target === '__end__')).toBeUndefined();
    expect(edges.find((e) => e.source === '__start__' && e.target === '__pipeline__')).toBeUndefined();
    expect(edges.find((e) => e.source === '__pipeline__' && e.target === '__end__')).toBeUndefined();

    // 布局仍由 lifted 边得到 START 最左、END 最右
    const laid = layoutGraph(nodes, edges);
    const start = laid.find((n) => n.id === '__start__')!;
    const end = laid.find((n) => n.id === '__end__')!;
    expect(end.position.x).toBeGreaterThan(start.position.x);
  });

  it('所有连线使用 2px 线宽与 12.5×12.5/2px 箭头（对齐 n8n 实测）', () => {
    const { edges } = yamlToNodes(samplePipeline());
    expect(edges.length).toBeGreaterThan(0);
    for (const edge of edges) {
      expect(edge.type).toBe('default');
      expect(edge.style?.strokeWidth).toBe(2);
      expect(edge.markerEnd).toMatchObject({
        type: 'arrowclosed',
        width: 12.5,
        height: 12.5,
        strokeWidth: 2,
      });
    }
  });

  it('display 边不写回 YAML：带展示边的图可正常序列化', () => {
    const { nodes, edges } = yamlToNodes(samplePipeline());
    const result = nodesToYaml(nodes as Node[], edges as Edge[]);
    expect(result.errors).toEqual([]);
    expect(result.pipeline?.pipelines?.map((p) => p.name)).toEqual(['prepare', 'build']);
    expect(result.pipeline?.pipelines?.[1].depends_on).toContain('prepare');
  });

  it('空流水线仍保留 START→Pipeline→END 容器骨架边（避免孤立节点）', () => {
    const { edges } = yamlToNodes({ name: 'empty', pipelines: [] });
    expect(edges.find((e) => e.source === '__start__' && e.target === '__pipeline__')).toBeDefined();
    expect(edges.find((e) => e.source === '__pipeline__' && e.target === '__end__')).toBeDefined();
  });
});

describe('Handle 对齐瓦片（v14）', () => {
  it('Task 仅有 in/out 在瓦片中心 y=44px，无 post 端口（v17 去噪）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorTaskNode data={{ task: { name: 'compile', command: 'echo', env: {}, retry: 0, depends_on: [] } }} />,
    );
    const handles = Array.from(container.querySelectorAll('.react-flow__handle')) as HTMLElement[];
    const byId = Object.fromEntries(handles.map((h) => [h.getAttribute('data-handleid'), h]));
    expect(byId.in.style.top).toBe('44px');
    expect(byId.out.style.top).toBe('44px');
    expect(byId.post).toBeUndefined();
    expect(handles).toHaveLength(2);
    unmount();
  });

  it('START/END 的 Handle 在 64px 瓦片中心 y=36px', () => {
    const { container, unmount } = renderWithProvider(<EditorStartEndNode data={{ variant: 'start' }} />);
    const handle = container.querySelector('.react-flow__handle') as HTMLElement;
    expect(handle.style.top).toBe('36px');
    unmount();
  });
});

describe('节点卡片加宽（v18，用户反馈 node display 太拥挤）', () => {
  it('Task 瓦片 104×80、标签宽 140px，仍居中溢出 18px 且 Handle 在瓦片边缘', () => {
    const { container, unmount } = renderWithProvider(
      <EditorTaskNode
        data={{ task: { name: 'install-dependencies', command: 'echo install', env: {}, retry: 0, depends_on: [] } }}
      />,
    );
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    const tile = root.querySelector('div[class*="rounded-[22px]"]') as HTMLElement;
    expect(tile.style.width).toBe('104px');
    expect(tile).toHaveClass('h-20');
    // 标签容器固定宽度 140px，标题/摘要不再被 116px 提前截断
    const label = screen.getByText('install-dependencies').parentElement as HTMLElement;
    expect(label.style.width).toBe('140px');
    // 节点盒本身仍是瓦片宽（104px），Handle 才与瓦片左右边缘对齐
    expect(root.querySelector('.react-flow__handle[data-handleid="out"]')).not.toBeNull();
    unmount();
  });
});

describe('容器 min-width 不撑破布局（v15 组件实测回归）', () => {
  it('PostParent / SubPipeline 展开态不再带 min-w-[220px]（否则窄容器会盖住相邻 END 节点）', () => {
    const post = renderWithProvider(<EditorPostParentNode data={{ label: 'Post' }} />);
    const postRoot = post.container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    expect(postRoot.className).not.toContain('min-w-[220px]');
    post.unmount();

    const sub = renderWithProvider(<EditorSubPipelineNode data={{ label: 'stage' }} />);
    const subRoot = sub.container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    expect(subRoot.className).not.toContain('min-w-[220px]');
    sub.unmount();
  });
});

describe('点击节点打开属性框（v14）', () => {
  function taskNode(): Node {
    return {
      id: '__task__build.compile',
      type: 'editorTask',
      position: { x: 0, y: 0 },
      data: {
        task: { name: 'compile', command: 'npm run build', env: {}, retry: 0, depends_on: [] },
        taskType: 'command',
        subpipelineName: 'build',
      },
    };
  }

  it('查看模式（readOnly）属性框禁用字段、隐藏保存/删除，只保留关闭', async () => {
    renderWithProviders(
      <PropertyPanel
        selectedNode={taskNode()}
        visible
        readOnly
        onClose={() => {}}
        onSave={() => {}}
        onDelete={() => {}}
      />,
    );
    await screen.findByRole('dialog');
    expect(screen.getByLabelText(/名称/)).toBeDisabled();
    expect(screen.getByLabelText('命令')).toBeDisabled();
    expect(screen.queryByRole('button', { name: '确认' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '删除节点' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭属性面板' })).toBeInTheDocument();
    expect(screen.getByText('查看节点属性与上下游依赖。')).toBeInTheDocument();
  });

  it('START 节点显示只读说明与上下游依赖，而不是无法保存的空表单', async () => {
    const startNode: Node = {
      id: '__start__',
      type: 'editorStartEnd',
      position: { x: 0, y: 0 },
      data: { variant: 'start' },
    };
    const task = taskNode();
    renderWithProviders(
      <PropertyPanel
        selectedNode={startNode}
        visible
        nodes={[startNode, task]}
        edges={[{ id: 'e1', source: '__start__', target: task.id, type: 'display' } as Edge]}
        onClose={() => {}}
        onSave={() => {}}
        onDelete={() => {}}
      />,
    );
    await screen.findByRole('dialog');
    expect(screen.getByText(/固定哨兵/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/名称/)).not.toBeInTheDocument();
    expect(screen.getByText('compile')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '确认' })).not.toBeInTheDocument();
  });

  it('编辑模式单击节点会触发 onNodeOpenDetails', async () => {
    const onNodeOpenDetails = vi.fn();
    renderWithProviders(
      <WorkflowEditor
        pipeline={{
          name: 'click-test',
          pipelines: [
            {
              name: 'build',
              depends_on: [],
              tasks: [{ name: 'compile', command: 'echo', env: {}, retry: 0, depends_on: [] }],
            },
          ],
        }}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        onNodeOpenDetails={onNodeOpenDetails}
      />,
    );
    await waitFor(() => {
      expect(document.querySelector('.react-flow__node[data-id="__task__build.compile"]')).not.toBeNull();
    });
    const nodeEl = document.querySelector('.react-flow__node[data-id="__task__build.compile"]') as HTMLElement;
    fireEvent.click(nodeEl);
    expect(onNodeOpenDetails).toHaveBeenCalledWith('__task__build.compile');
  });
});
