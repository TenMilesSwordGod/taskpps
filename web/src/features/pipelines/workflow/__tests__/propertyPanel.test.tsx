import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditorView } from '@codemirror/view';
import { renderWithProviders } from '@/test/render';
import PropertyPanel from '../PropertyPanel';
import type { Node } from '@xyflow/react';
import type { EditorNodeData } from '../yamlToNodes';

/**
 * PropertyPanel 组件测试
 * 验证:
 *   - 属性面板渲染（Sheet + RHF/zod 表单）
 *   - 字段编辑与保存
 *   - 校验错误与非法数值拦截
 *   - 节点删除
 *   - 关闭行为
 *   - 容器/原子节点的不同编辑内容
 *
 * v8 (2026-12): 迁移后改为 renderWithProviders 渲染；断言从旧 Drawer 类名改为
 *   Radix dialog/combobox/field 语义，并补充校验、Select、关闭按钮等交互用例。
 */

function makeTaskNode(overrides: Partial<Node<EditorNodeData>> = {}): Node<EditorNodeData> {
  return {
    id: '__task__build.compile',
    type: 'editorTask',
    position: { x: 0, y: 0 },
    data: {
      task: {
        name: 'compile',
        command: 'gcc main.c',
        cwd: '/build',
        env: { CC: 'gcc' },
        retry: 1,
        timeout: 300,
        when: '${env.BRANCH} == main',
        depends_on: [],
      },
      taskType: 'command',
      subpipelineName: 'build',
    },
    ...overrides,
  };
}

function makeSubPipelineNode(): Node<EditorNodeData> {
  return {
    id: '__pipeline__build',
    type: 'editorSubPipeline',
    position: { x: 0, y: 0 },
    style: { width: 260, height: 200 },
    data: {
      label: 'build',
      executionStrategy: 'sequential',
      maxConcurrentTasks: 5,
    },
  };
}

/** 读取 CodeMirror 编辑器的当前文档（测试里替代原生 textarea 的 toHaveValue） */
function getEditorValue(label: string): string {
  const content = screen.getByLabelText(label) as HTMLElement;
  const view = EditorView.findFromDOM(content);
  return view ? view.state.doc.toString() : (content.textContent ?? '');
}

/** 通过 EditorView transaction 修改文档，等价于真实输入（userEvent 无法驱动 contenteditable） */
function setEditorValue(label: string, value: string) {
  const content = screen.getByLabelText(label) as HTMLElement;
  const view = EditorView.findFromDOM(content);
  if (!view) throw new Error(`CodeMirror editor not found for ${label}`);
  act(() => {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  });
}

function renderPanel(
  node: Node<EditorNodeData> | null,
  props: Partial<{
    visible: boolean;
    onClose: () => void;
    onSave: (node: Node<EditorNodeData>) => void;
    onDelete: (nodeId: string) => void;
  }> = {},
) {
  return renderWithProviders(
    <PropertyPanel
      selectedNode={node}
      visible={props.visible ?? true}
      onClose={props.onClose ?? (() => {})}
      onSave={props.onSave ?? (() => {})}
      onDelete={props.onDelete ?? (() => {})}
    />,
  );
}

describe('PropertyPanel', () => {
  describe('渲染', () => {
    it('visible=false 时不渲染面板内容', () => {
      renderPanel(makeTaskNode(), { visible: false });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('task 节点显示属性编辑面板标题', async () => {
      renderPanel(makeTaskNode());

      const dialog = await screen.findByRole('dialog');
      expect(dialog).toBeInTheDocument();
      expect(screen.getByText(/属性编辑.*compile/)).toBeInTheDocument();
      expect(screen.getByText('修改节点属性，确认后同步到画布。')).toBeInTheDocument();
    });

    it('task 节点显示命令、描述、工作目录等字段', async () => {
      renderPanel(makeTaskNode());

      await screen.findByRole('dialog');
      expect(screen.getByText('名称')).toBeInTheDocument();
      expect(screen.getByText('描述')).toBeInTheDocument();
      expect(screen.getByText('命令')).toBeInTheDocument();
      expect(screen.getByText('工作目录')).toBeInTheDocument();
      expect(screen.getByLabelText(/名称/)).toHaveValue('compile');
      expect(getEditorValue('命令')).toBe('gcc main.c');
    });

    it('SubPipeline 节点显示执行策略选择与最大并发数', async () => {
      renderPanel(makeSubPipelineNode());

      await screen.findByRole('dialog');
      expect(screen.getByText('执行策略')).toBeInTheDocument();
      expect(screen.getByText('最大并发数')).toBeInTheDocument();
      expect(screen.getByLabelText('最大并发数')).toHaveValue(5);
    });

    it('task 节点显示 when 条件字段', async () => {
      renderPanel(makeTaskNode());

      await screen.findByRole('dialog');
      expect(screen.getByText('When 条件')).toBeInTheDocument();
      expect(screen.getByLabelText('When 条件')).toHaveValue('${env.BRANCH} == main');
    });

    it('v9: task 表单按基础信息 / 命令配置 / 执行控制分组，层级清晰', async () => {
      renderPanel(makeTaskNode());

      await screen.findByRole('dialog');
      expect(screen.getByRole('heading', { name: '基础信息' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '命令配置' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '执行控制' })).toBeInTheDocument();
      // 节点类型图标（与画布卡片同一套 nodeMeta，title 给出类型说明）
      expect(screen.getByTitle('任务 · CMD')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '删除节点' })).toBeInTheDocument();
    });

    it('v9: 子流水线表单按基础信息 / 调度策略分组', async () => {
      renderPanel(makeSubPipelineNode());

      await screen.findByRole('dialog');
      expect(screen.getByRole('heading', { name: '基础信息' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '调度策略' })).toBeInTheDocument();
      expect(screen.getByTitle('子流水线')).toBeInTheDocument();
    });

    it('task 节点显示 超时/重试/失败策略 字段', async () => {
      renderPanel(makeTaskNode());

      await screen.findByRole('dialog');
      expect(screen.getByText('超时 (秒)')).toBeInTheDocument();
      expect(screen.getByText('重试次数')).toBeInTheDocument();
      expect(screen.getByText('失败策略')).toBeInTheDocument();
      expect(screen.getByLabelText('超时 (秒)')).toHaveValue(300);
      expect(screen.getByLabelText('重试次数')).toHaveValue(1);
    });
  });

  describe('交互: 关闭与取消', () => {
    it('点击取消按钮触发 onClose 且不保存', async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const onSave = vi.fn();
      renderPanel(makeTaskNode(), { onClose, onSave });

      await screen.findByRole('dialog');
      await user.click(screen.getByRole('button', { name: '取消' }));

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onSave).not.toHaveBeenCalled();
    });

    it('点击关闭图标触发 onClose', async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      renderPanel(makeTaskNode(), { onClose });

      await screen.findByRole('dialog');
      await user.click(screen.getByRole('button', { name: '关闭属性面板' }));

      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('交互: 保存', () => {
    it('点击确认按钮触发 onSave 并携带更新后的节点数据', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn();
      const onClose = vi.fn();
      renderPanel(makeTaskNode(), { onSave, onClose });

      await screen.findByRole('dialog');
      const nameInput = screen.getByLabelText(/名称/);
      await user.clear(nameInput);
      await user.type(nameInput, 'build-final');
      setEditorValue('命令', 'make -j4');
      await user.click(screen.getByRole('button', { name: '确认' }));

      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
      const saved = onSave.mock.calls[0][0] as Node<EditorNodeData>;
      expect(saved.data?.task?.name).toBe('build-final');
      expect(saved.data?.task?.command).toBe('make -j4');
      expect(saved.data?.task?.cwd).toBe('/build');
      expect(saved.data?.task?.timeout).toBe(300);
      expect(onClose).toHaveBeenCalled();
    });

    it('容器节点保存执行策略与最大并发数', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn();
      renderPanel(makeSubPipelineNode(), { onSave });

      await screen.findByRole('dialog');
      const maxInput = screen.getByLabelText('最大并发数');
      // 受控 number input 在 jsdom 下 user.clear/type 的选择行为不可靠，用 change 直接驱动
      fireEvent.change(maxInput, { target: { value: '8' } });

      // Radix Select：打开后选择并发策略
      await user.click(screen.getByRole('combobox', { name: '执行策略' }));
      const parallelOption = await screen.findByRole('option', { name: '并发 (parallel)' });
      await user.click(parallelOption);

      await user.click(screen.getByRole('button', { name: '确认' }));

      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
      const saved = onSave.mock.calls[0][0] as Node<EditorNodeData>;
      expect(saved.data?.label).toBe('build');
      expect(saved.data?.executionStrategy).toBe('parallel');
      expect(saved.data?.maxConcurrentTasks).toBe(8);
    });

    it('失败策略选择 continue 后保存写入 on_failure', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn();
      renderPanel(makeTaskNode(), { onSave });

      await screen.findByRole('dialog');
      await user.click(screen.getByRole('combobox', { name: '失败策略' }));
      const continueOption = await screen.findByRole('option', { name: '继续执行 (continue)' });
      await user.click(continueOption);
      await user.click(screen.getByRole('button', { name: '确认' }));

      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
      const saved = onSave.mock.calls[0][0] as Node<EditorNodeData>;
      expect(saved.data?.task?.on_failure).toBe('continue');
    });

    it('旧 on_failure 值 stop 归一为 fail（保持 v7 语义）', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn();
      const node = makeTaskNode();
      node.data = {
        ...node.data,
        task: { ...node.data!.task!, on_failure: 'stop' },
      };
      renderPanel(node, { onSave });

      await screen.findByRole('dialog');
      expect(screen.getByRole('combobox', { name: '失败策略' })).toHaveTextContent('失败即停止 (fail)');
      await user.click(screen.getByRole('button', { name: '确认' }));
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
      expect((onSave.mock.calls[0][0] as Node<EditorNodeData>).data?.task?.on_failure).toBe('fail');
    });
  });

  describe('校验', () => {
    it('名称为空时阻止保存并展示错误', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn();
      renderPanel(makeTaskNode(), { onSave });

      await screen.findByRole('dialog');
      await user.clear(screen.getByLabelText(/名称/));
      await user.click(screen.getByRole('button', { name: '确认' }));

      expect(await screen.findByText('请输入名称')).toBeInTheDocument();
      expect(onSave).not.toHaveBeenCalled();
    });

    it('重试次数超过 10 时阻止保存并展示错误', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn();
      renderPanel(makeTaskNode(), { onSave });

      await screen.findByRole('dialog');
      const retryInput = screen.getByLabelText('重试次数');
      fireEvent.change(retryInput, { target: { value: '11' } });
      await user.click(screen.getByRole('button', { name: '确认' }));

      expect(await screen.findByText('重试次数不超过 10')).toBeInTheDocument();
      expect(onSave).not.toHaveBeenCalled();
    });

    it('最大并发数超过 20 时阻止保存并展示错误', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn();
      renderPanel(makeSubPipelineNode(), { onSave });

      await screen.findByRole('dialog');
      const maxInput = screen.getByLabelText('最大并发数');
      fireEvent.change(maxInput, { target: { value: '21' } });
      await user.click(screen.getByRole('button', { name: '确认' }));

      expect(await screen.findByText('最大为 20')).toBeInTheDocument();
      expect(onSave).not.toHaveBeenCalled();
    });
  });

  describe('交互: 删除', () => {
    it('点击删除按钮触发 onDelete 并关闭', async () => {
      const user = userEvent.setup();
      const onDelete = vi.fn();
      const onClose = vi.fn();
      renderPanel(makeTaskNode(), { onDelete, onClose });

      await screen.findByRole('dialog');
      await user.click(screen.getByRole('button', { name: '删除节点' }));

      expect(onDelete).toHaveBeenCalledWith('__task__build.compile');
      expect(onClose).toHaveBeenCalled();
    });
  });

  describe('null node 处理', () => {
    it('selectedNode=null 时不渲染面板内容', () => {
      renderPanel(null, { visible: true });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
