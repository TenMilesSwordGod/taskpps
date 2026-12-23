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
 *  3. Handle 位于卡片的垂直中心（v14: top 44px；v21 n8n 96×96 卡片: top 48px），不再挂到节点盒 50%（标签中间）；
 *     v18 瓦片从 80×80 加宽为 104×80，垂直中心仍 44px；v21 按 n8n 改回 96×96，垂直中心 48px；
 *  4. display 边不写回 YAML（roundtrip 语义不变）；
 *  5. 查看/编辑模式点击节点都能打开属性框；START 节点显示只读说明而不是空表单。
 *  6. v20 (2026-12-22，用户反馈): 输入端口是竖向小矩形、输出端口是圆点（对齐 n8n）。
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
      // v22 (2026-12-22，用户反馈连线也不好看): n8n 主流程连接统一实线，不再使用虚线；
      // 屏幕线宽由 workflow.css 的 --workflow-zoom-compensation 保证 2px。
      expect(edge.style?.strokeDasharray).toBeUndefined();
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
  it('Task 仅有 in/out 在卡片中心 y=48px，无 post 端口（v17 去噪 / v21 n8n 96 卡片）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorTaskNode data={{ task: { name: 'compile', command: 'echo', env: {}, retry: 0, depends_on: [] } }} />,
    );
    const handles = Array.from(container.querySelectorAll('.react-flow__handle')) as HTMLElement[];
    const byId = Object.fromEntries(handles.map((h) => [h.getAttribute('data-handleid'), h]));
    expect(byId.in.style.top).toBe('48px');
    expect(byId.out.style.top).toBe('48px');
    expect(byId.post).toBeUndefined();
    expect(handles).toHaveLength(2);
    unmount();
  });

  it('START/END 的 Handle 在 96px 卡片中心 y=48px（v21 n8n 规格）', () => {
    const { container, unmount } = renderWithProvider(<EditorStartEndNode data={{ variant: 'start' }} />);
    const handle = container.querySelector('.react-flow__handle') as HTMLElement;
    expect(handle.style.top).toBe('48px');
    unmount();
  });
});

describe('端口语义（v20，用户反馈 N8N 不是同款圆点；v23 按当前 n8n 改回白圆点）', () => {
  it('输入与输出都是 12×12 白底灰边圆点（对齐 n8n 2.31 CanvasHandleDot）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorTaskNode data={{ task: { name: 'compile', command: 'echo', env: {}, retry: 0, depends_on: [] } }} />,
    );
    const inputHandle = container.querySelector('[data-handleid="in"]') as HTMLElement;
    const outputHandle = container.querySelector('[data-handleid="out"]') as HTMLElement;
    const inputShape = inputHandle.querySelector('.workflow-handle-shape') as HTMLElement;
    const outputShape = outputHandle.querySelector('.workflow-handle-shape') as HTMLElement;

    // 外层是 16px 透明命中区，形状在子元素上；v23: 输入输出均用当前 n8n 的白圆点
    expect(inputHandle.style.width).toBe('16px');
    // v21: 卡片在 Handle 之后渲染，Handle 必须抬高层级，否则卡片盖住命中区中心、hover 被拦截
    expect(inputHandle.style.zIndex).toBe('2');
    expect(outputHandle.style.zIndex).toBe('2');
    expect(inputShape.getAttribute('data-handle-shape')).toBe('input');
    expect(inputShape.style.width).toBe('12px');
    expect(inputShape.style.height).toBe('12px');
    expect(inputShape.style.borderRadius).toBe('50%');
    expect(outputShape.getAttribute('data-handle-shape')).toBe('output');
    expect(outputShape.style.width).toBe('12px');
    expect(outputShape.style.height).toBe('12px');
    expect(outputShape.style.borderRadius).toBe('50%');
    unmount();
  });

  it('START 只有右侧输出圆点，END 只有左侧输入矩形', () => {
    const start = renderWithProvider(<EditorStartEndNode data={{ variant: 'start' }} />);
    expect(start.container.querySelector('[data-handleid="in"]')).toBeNull();
    expect(start.container.querySelector('[data-handleid="out"] .workflow-handle-shape')?.getAttribute('data-handle-shape')).toBe('output');
    start.unmount();

    const end = renderWithProvider(<EditorStartEndNode data={{ variant: 'end' }} />);
    expect(end.container.querySelector('[data-handleid="out"]')).toBeNull();
    expect(end.container.querySelector('[data-handleid="in"] .workflow-handle-shape')?.getAttribute('data-handle-shape')).toBe('input');
    end.unmount();
  });
});

describe('节点卡片对齐 n8n（v21，用户反馈组件丑、要求直接对齐 n8n）', () => {
  it('Task 卡片 96×96、8px 圆角、1.5px 细边、40px 图标；标签 140px 且名称可折 2 行', () => {
    const { container, unmount } = renderWithProvider(
      <EditorTaskNode
        data={{ task: { name: 'install-dependencies', command: 'echo install', env: {}, retry: 0, depends_on: [] } }}
      />,
    );
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    const card = root.querySelector('[data-node-card="true"]') as HTMLElement;
    // v21: n8n 默认节点 96×96 方卡（GRID_SIZE*6），不再使用 v18 的 104×80 宽胶囊
    expect(card.style.width).toBe('96px');
    expect(card.style.height).toBe('96px');
    expect(card).toHaveClass('rounded-[8px]');
    expect(card).toHaveClass('border-[1.5px]');
    expect(card).toHaveClass('bg-card');
    // n8n 画布图标尺寸：40px（旧式） / 48（新式），这里取 40px
    expect(root.querySelector('svg.size-10')).not.toBeNull();
    // 标签容器 140px（溢出 22px 与容器 padding 对齐），名称 2 行折行、摘要 1 行
    const name = screen.getByText('install-dependencies');
    const label = name.parentElement as HTMLElement;
    expect(label.style.width).toBe('140px');
    expect(name).toHaveClass('line-clamp-2');
    expect(name).toHaveClass('min-h-10');
    expect(name).toHaveClass('font-medium');
    // 节点盒本身仍是卡片宽（96px），Handle 才与卡片左右边缘对齐
    const out = root.querySelector('.react-flow__handle[data-handleid="out"]') as HTMLElement;
    expect(out).not.toBeNull();
    expect(out.style.width).toBe('16px');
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
    expect(screen.getByLabelText('命令')).toHaveAttribute('aria-readonly', 'true');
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
