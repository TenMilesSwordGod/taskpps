import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { EditorView } from '@codemirror/view';
import type { Edge, Node } from '@xyflow/react';
import { renderWithProviders } from '@/test/render';
import PropertyPanel from '../PropertyPanel';
import WorkflowEditor, { type WorkflowEditorRef } from '../WorkflowEditor';
import { yamlToNodes, type EditorEdgeData, type EditorNodeData } from '../yamlToNodes';
import type { TaskType, TaskYAML } from '@/types';

/**
 * 2026-12-23：用户反馈「不能所有类型的节点都是一样」「Pipeline 的 steps 应该不是一个命令的 text」
 * 「上下游输入输出也可以在 modal 弹窗编辑」「包括鼠标放上去的悬浮窗也是」。
 * 本文件覆盖：类型专属属性编辑器、弹窗内依赖增删/防环、新建节点类型字段初始化与代码编辑器。
 */

function makeTaskNode(
  id: string,
  name: string,
  task: Partial<TaskYAML> = {},
  taskType: TaskType = 'command',
): Node<EditorNodeData> {
  return {
    id,
    type: 'editorTask',
    position: { x: 0, y: 0 },
    data: {
      task: { name, env: {}, retry: 0, depends_on: [], ...task },
      taskType,
      subpipelineName: 'build',
    },
  };
}

function makeSubPipelineNode(id: string, label: string): Node<EditorNodeData> {
  return {
    id,
    type: 'editorSubPipeline',
    position: { x: 0, y: 0 },
    data: { label, executionStrategy: 'sequential' },
  };
}

function makeExplicitEdge(source: Node<EditorNodeData>, target: Node<EditorNodeData>): Edge<EditorEdgeData> {
  return {
    id: `e-${source.id}-${target.id}`,
    source: source.id,
    target: target.id,
    type: 'default',
    data: { edgeType: 'explicit', explicit: true, implicit: false },
  };
}

function renderPanel(
  node: Node<EditorNodeData>,
  props: {
    nodes?: Node<EditorNodeData>[];
    edges?: Edge<EditorEdgeData>[];
    onSave?: (node: Node<EditorNodeData>) => void;
    onSaveGraph?: (nodes: Node<EditorNodeData>[], edges: Edge<EditorEdgeData>[]) => void;
    readOnly?: boolean;
  } = {},
) {
  return renderWithProviders(
    <PropertyPanel
      selectedNode={node}
      visible
      nodes={props.nodes}
      edges={props.edges}
      onClose={() => {}}
      onSave={props.onSave ?? (() => {})}
      onSaveGraph={props.onSaveGraph}
      onDelete={() => {}}
      readOnly={props.readOnly}
    />,
  );
}

function getEditorValue(label: string): string {
  const content = screen.getByLabelText(label) as HTMLElement;
  const view = EditorView.findFromDOM(content);
  return view ? view.state.doc.toString() : (content.textContent ?? '');
}

function setEditorValue(label: string, value: string) {
  const content = screen.getByLabelText(label) as HTMLElement;
  const view = EditorView.findFromDOM(content);
  if (!view) throw new Error(`CodeMirror editor not found for ${label}`);
  act(() => {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  });
}

describe('按任务类型渲染属性编辑器', () => {
  it('CMD 使用代码编辑器并把编辑结果写回 command', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const node = makeTaskNode('__task__build.compile', 'compile', { command: 'echo old' });
    renderPanel(node, { onSave });
    await screen.findByRole('dialog');

    expect(document.querySelector('.cm-editor')).toBeTruthy();
    expect(screen.getByText('命令配置')).toBeInTheDocument();
    expect(getEditorValue('命令')).toBe('echo old');

    setEditorValue('命令', 'echo new');
    await user.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect((onSave.mock.calls[0][0] as Node<EditorNodeData>).data?.task?.command).toBe('echo new');
  });

  it('STEPS 显示步骤列表（run/cd/env）而非单个命令文本，并能保存步骤', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const node = makeTaskNode(
      '__task__build.steps',
      'build-steps',
      {
        steps: [{ run: 'pnpm install', cd: 'apps/web', env: { NODE_ENV: 'test' } }],
      },
      'steps',
    );
    renderPanel(node, { onSave });
    await screen.findByRole('dialog');

    expect(document.querySelector('.cm-editor')).toBeTruthy();
    expect(screen.getByText('步骤配置')).toBeInTheDocument();
    expect(screen.queryByLabelText('命令')).not.toBeInTheDocument();
    expect(getEditorValue('步骤 1 命令')).toBe('pnpm install');
    expect(screen.getByLabelText('步骤目录')).toHaveValue('apps/web');
    expect(screen.getByLabelText('环境变量名')).toHaveValue('NODE_ENV');
    expect(screen.getByLabelText('环境变量值')).toHaveValue('test');

    setEditorValue('步骤 1 命令', 'pnpm build');
    await user.click(screen.getByRole('button', { name: '新增步骤' }));
    setEditorValue('步骤 2 命令', 'pnpm test');
    await user.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = onSave.mock.calls[0][0] as Node<EditorNodeData>;
    expect(saved.data?.task?.steps).toEqual([
      { run: 'pnpm build', cd: 'apps/web', env: { NODE_ENV: 'test' } },
      { run: 'pnpm test', env: {} },
    ]);
    expect(saved.data?.task?.command).toBeUndefined();
  });

  it('PLUGIN 显示插件名与 params JSON，保存时解析为对象', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const node = makeTaskNode(
      '__task__build.echo',
      'echo',
      { plugin: 'echo', params: { message: 'hi' } },
      'plugin',
    );
    renderPanel(node, { onSave });
    await screen.findByRole('dialog');

    expect(screen.getByText('插件配置')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^插件/ })).toHaveValue('echo');
    expect(screen.getByLabelText('参数 (JSON)')).toHaveValue('{\n  "message": "hi"\n}');

    const pluginInput = screen.getByRole('textbox', { name: /^插件/ });
    await user.clear(pluginInput);
    await user.type(pluginInput, 'hello');
    fireEvent.change(screen.getByLabelText('参数 (JSON)'), {
      target: { value: '{"message": "bye", "delay": 2}' },
    });
    await user.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = onSave.mock.calls[0][0] as Node<EditorNodeData>;
    expect(saved.data?.task?.plugin).toBe('hello');
    expect(saved.data?.task?.params).toEqual({ message: 'bye', delay: 2 });
    expect(saved.data?.task?.command).toBeUndefined();
  });

  it('INVOKE 显示 task/args/kwargs 并校验 JSON 后保存', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const node = makeTaskNode(
      '__task__build.call',
      'call',
      {
        invoke: { task: 'review_tasks.notify', args: ['build'], kwargs: { flag: true } },
      },
      'invoke',
    );
    renderPanel(node, { onSave });
    await screen.findByRole('dialog');

    expect(screen.getByText('调用配置')).toBeInTheDocument();
    expect(screen.getByLabelText(/调用任务/)).toHaveValue('review_tasks.notify');
    expect(screen.getByLabelText('参数 (JSON 数组)')).toHaveValue('[\n  "build"\n]');
    expect(screen.getByLabelText('关键字参数 (JSON 对象)')).toHaveValue('{\n  "flag": true\n}');

    fireEvent.change(screen.getByLabelText('参数 (JSON 数组)'), {
      target: { value: '["build", "--release"]' },
    });
    fireEvent.change(screen.getByLabelText('关键字参数 (JSON 对象)'), {
      target: { value: '{"flag": false, "timeout": 10}' },
    });
    await user.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = onSave.mock.calls[0][0] as Node<EditorNodeData>;
    expect(saved.data?.task?.invoke).toEqual({
      task: 'review_tasks.notify',
      args: ['build', '--release'],
      kwargs: { flag: false, timeout: 10 },
    });
    expect(saved.data?.task?.command).toBeUndefined();
  });

  it('非法 JSON 阻止保存并展示字段错误', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const node = makeTaskNode('__task__build.echo', 'echo', { plugin: 'echo', params: {} }, 'plugin');
    renderPanel(node, { onSave });
    await screen.findByRole('dialog');

    fireEvent.change(screen.getByLabelText('参数 (JSON)'), { target: { value: '{bad json' } });
    await user.click(screen.getByRole('button', { name: '确认' }));

    expect(await screen.findByText('参数不是合法的 JSON')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('commands 列表任务显示多条命令编辑器而不是单个命令框', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const node = makeTaskNode('__task__build.unit', 'unit', {
      commands: ['echo one', 'echo two'],
    });
    renderPanel(node, { onSave });
    await screen.findByRole('dialog');

    expect(screen.queryByLabelText('命令')).not.toBeInTheDocument();
    expect(getEditorValue('命令 1 内容')).toBe('echo one');
    expect(getEditorValue('命令 2 内容')).toBe('echo two');

    setEditorValue('命令 2 内容', 'echo changed');
    await user.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = onSave.mock.calls[0][0] as Node<EditorNodeData>;
    expect(saved.data?.task?.commands).toEqual(['echo one', 'echo changed']);
  });

  it('GIT/NEXUS 等遗留类型显示专属提示而不出现命令输入框', async () => {
    const node = makeTaskNode(
      '__task__build.clone',
      'clone',
      { git: { repo: 'https://example.com/repo.git', dest: './src', depth: 1, submodules: false } },
      'git',
    );
    renderPanel(node);
    await screen.findByRole('dialog');

    expect(screen.getByText('GIT 配置由 YAML 维护')).toBeInTheDocument();
    expect(screen.queryByLabelText('命令')).not.toBeInTheDocument();
  });
});

describe('弹窗内编辑上下游依赖', () => {
  it('添加下游依赖后保存整图：产生显式边并同步 depends_on', async () => {
    const user = userEvent.setup();
    const onSaveGraph = vi.fn();
    const compile = makeTaskNode('__task__build.compile', 'compile', { command: 'echo compile' });
    const bundle = makeTaskNode('__task__build.bundle', 'bundle', { command: 'echo bundle' });
    renderPanel(compile, {
      nodes: [compile, bundle],
      edges: [],
      onSaveGraph,
    });
    await screen.findByRole('dialog');

    await user.click(screen.getByRole('button', { name: '添加下游依赖' }));
    await user.click(await screen.findByRole('menuitem', { name: 'bundle' }));
    await user.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => expect(onSaveGraph).toHaveBeenCalledTimes(1));
    const [nodes, edges] = onSaveGraph.mock.calls[0] as [
      Node<EditorNodeData>[],
      Edge<EditorEdgeData>[],
    ];
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({
      source: compile.id,
      target: bundle.id,
      data: { edgeType: 'explicit' },
    });
    expect(nodes.find((n) => n.id === bundle.id)?.data?.task?.depends_on).toEqual(['compile']);
  });

  it('移除上游依赖后保存：删除显式边并清空目标 depends_on', async () => {
    const user = userEvent.setup();
    const onSaveGraph = vi.fn();
    const compile = makeTaskNode('__task__build.compile', 'compile', { command: 'echo compile' });
    const bundle = makeTaskNode('__task__build.bundle', 'bundle', {
      command: 'echo bundle',
      depends_on: ['compile'],
    });
    const edge = makeExplicitEdge(compile, bundle);
    renderPanel(bundle, {
      nodes: [compile, bundle],
      edges: [edge],
      onSaveGraph,
    });
    await screen.findByRole('dialog');

    await user.click(screen.getByRole('button', { name: '移除上游依赖 compile' }));
    await user.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => expect(onSaveGraph).toHaveBeenCalledTimes(1));
    const [nodes, edges] = onSaveGraph.mock.calls[0] as [
      Node<EditorNodeData>[],
      Edge<EditorEdgeData>[],
    ];
    expect(edges).toHaveLength(0);
    expect(nodes.find((n) => n.id === bundle.id)?.data?.task?.depends_on).toEqual([]);
  });

  it('会形成环的节点不出现在可添加列表，并给出隐藏提示', async () => {
    const onSaveGraph = vi.fn();
    const a = makeTaskNode('__task__build.a', 'a', { command: 'echo a' });
    const b = makeTaskNode('__task__build.b', 'b', { command: 'echo b' });
    const c = makeTaskNode('__task__build.c', 'c', { command: 'echo c' });
    const edges = [makeExplicitEdge(a, b), makeExplicitEdge(b, c)];
    renderPanel(c, { nodes: [a, b, c], edges, onSaveGraph });
    await screen.findByRole('dialog');

    expect(screen.queryByRole('button', { name: '添加下游依赖' })).not.toBeInTheDocument();
    expect(screen.getByText('已隐藏 2 个会形成环的节点')).toBeInTheDocument();
  });

  it('SubPipeline 容器之间也能增删依赖边', async () => {
    const user = userEvent.setup();
    const onSaveGraph = vi.fn();
    const build = makeSubPipelineNode('__pipeline__build', 'build');
    const deploy = makeSubPipelineNode('__pipeline__deploy', 'deploy');
    renderPanel(build, {
      nodes: [build, deploy],
      edges: [],
      onSaveGraph,
    });
    await screen.findByRole('dialog');

    await user.click(screen.getByRole('button', { name: '添加下游依赖' }));
    await user.click(await screen.findByRole('menuitem', { name: 'deploy' }));
    await user.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => expect(onSaveGraph).toHaveBeenCalledTimes(1));
    const [, edges] = onSaveGraph.mock.calls[0] as [
      Node<EditorNodeData>[],
      Edge<EditorEdgeData>[],
    ];
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({
      source: build.id,
      target: deploy.id,
      data: { edgeType: 'cross_container' },
    });
  });
});

describe('新建节点按类型初始化字段', () => {
  it.each([
    { nodeType: 'task_atomic_step', taskType: 'steps' },
    { nodeType: 'task_atomic_plugin', taskType: 'plugin' },
    { nodeType: 'task_atomic_invoke', taskType: 'invoke' },
  ] as const)('拖 $nodeType 创建的节点保留 $taskType 类型字段', async ({ nodeType, taskType }) => {
    const onGraphChange = vi.fn();
    const { container, unmount } = renderWithProviders(
      <WorkflowEditor
        pipeline={{ name: `init-${taskType}` }}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        onGraphChange={onGraphChange}
      />,
    );
    await waitFor(() => expect(container.querySelector('.react-flow')).toBeInTheDocument());

    const dt = new DataTransfer();
    dt.setData('application/reactflow-type', 'task');
    dt.setData('application/reactflow-node-type', nodeType);
    dt.setData('application/reactflow-label', 'NEW');
    const pane = container.querySelector('[class*="react-flow__pane"]');
    fireEvent.drop(pane!, { dataTransfer: dt, clientX: 400, clientY: 400 });

    await waitFor(() => expect(onGraphChange).toHaveBeenCalled());
    const latestNodes = onGraphChange.mock.calls.at(-1)![0] as Node<EditorNodeData>[];
    const created = latestNodes.find(
      (node) => node.type === 'editorTask' && node.data?.task?.name === 'NEW',
    );
    expect(created).toBeDefined();
    expect(created?.data?.taskType).toBe(taskType);
    const task = created?.data?.task;
    if (taskType === 'steps') {
      expect(task?.steps).toEqual([]);
    } else if (taskType === 'plugin') {
      expect(task?.plugin).toBe('');
      expect(task?.params).toEqual({});
    } else {
      expect(task?.invoke).toEqual({ task: '', args: [], kwargs: {} });
    }
    unmount();
  });

  it('WorkflowEditor.updateGraph 同步属性弹窗保存的节点与依赖边', async () => {
    const ref = createRef<WorkflowEditorRef>();
    const onGraphChange = vi.fn();
    const pipeline = {
      name: 'graph-sync',
      pipelines: [
        {
          name: 'build',
          depends_on: [],
          tasks: [{ name: 'compile', command: 'echo compile', env: {}, retry: 0, depends_on: [] }],
        },
      ],
    };
    const { container } = renderWithProviders(
      <WorkflowEditor
        ref={ref}
        pipeline={pipeline}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        onGraphChange={onGraphChange}
      />,
    );
    await waitFor(() => expect(container.querySelector('.react-flow')).toBeInTheDocument());

    const graph = yamlToNodes(pipeline);
    act(() => {
      ref.current?.updateGraph(graph.nodes, graph.edges);
    });
    await waitFor(() => expect(onGraphChange).toHaveBeenCalledWith(graph.nodes, graph.edges));
  });
});
