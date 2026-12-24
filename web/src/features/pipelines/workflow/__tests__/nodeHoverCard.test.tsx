import { describe, it, expect } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactFlowProvider } from '@xyflow/react';
import { renderWithProvider } from './test-utils';
import EditorTaskNode from '../nodes/EditorTaskNode';
import EditorPostChildNode from '../nodes/EditorPostChildNode';
import { NodeHoverCardSuppressCtx } from '../nodes/NodeHoverCardContext';

/**
 * v24 (2026-12-22，用户反馈):
 * 节点下方不再直接显示会被省略的命令；命令/类型/条件/重试/超时/环境变量等概览信息
 * 改为鼠标悬浮节点时出现在自定义悬浮信息卡里，完整可读。
 */
describe('节点悬浮信息卡（v24）', () => {
  it('Task 节点下方不显示命令；hover 后信息卡展示完整命令与条件/重试/超时/环境变量', async () => {
    const user = userEvent.setup();
    const longCommand = 'mkdir -p dist && echo "long command for hover card" && pnpm build';
    const { container } = renderWithProvider(
      <EditorTaskNode
        data={{
          task: {
            name: 'install-dependencies',
            command: longCommand,
            env: { A: '1', B: '2' },
            retry: 2,
            timeout: 30,
            when: 'branch == main',
            depends_on: ['prepare'],
          },
          taskType: 'command',
        }}
      />,
    );
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    // 节点下只显示干净的类型副标题，命令默认不在 DOM 中
    expect(screen.queryByText(longCommand)).toBeNull();
    expect(screen.getByText('Shell 命令')).toBeInTheDocument();

    await user.hover(root);
    await waitFor(() => expect(screen.getByTestId('node-hover-card')).toBeInTheDocument());
    const card = screen.getByTestId('node-hover-card');
    expect(within(card).getByText(longCommand)).toBeInTheDocument();
    expect(within(card).getByText('执行命令')).toBeInTheDocument();
    expect(within(card).getByText('branch == main')).toBeInTheDocument();
    expect(within(card).getByText('2 次')).toBeInTheDocument();
    expect(within(card).getByText('30 秒')).toBeInTheDocument();
    expect(within(card).getByText('2 项')).toBeInTheDocument();
  });

  it('steps 节点：节点下显示「多步骤脚本」，悬浮卡列出每一步 run', async () => {
    const user = userEvent.setup();
    const { container } = renderWithProvider(
      <EditorTaskNode
        data={{
          task: {
            name: 'build-steps',
            steps: [
              { run: 'pnpm install', env: {} },
              { run: 'pnpm build', env: {} },
            ],
            env: {},
            retry: 0,
            depends_on: [],
          },
          taskType: 'steps',
        }}
      />,
    );
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    expect(screen.getByText('多步骤脚本')).toBeInTheDocument();
    expect(screen.queryByText(/pnpm install/)).toBeNull();
    await user.hover(root);
    await waitFor(() => expect(screen.getByTestId('node-hover-card')).toBeInTheDocument());
    const card = screen.getByTestId('node-hover-card');
    expect(within(card).getByText('执行步骤')).toBeInTheDocument();
    expect(within(card).getByText(/1\. pnpm install/)).toBeInTheDocument();
    expect(within(card).getByText(/2\. pnpm build/)).toBeInTheDocument();
  });

  it('按住/点击节点（pointerdown）后信息卡立即收起，不干扰拖拽或打开属性面板', async () => {
    const user = userEvent.setup();
    const { container } = renderWithProvider(
      <EditorTaskNode
        data={{
          task: { name: 'compile', command: 'echo compile', env: {}, retry: 0, depends_on: [] },
          taskType: 'command',
        }}
      />,
    );
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    await user.hover(root);
    await waitFor(() => expect(screen.getByTestId('node-hover-card')).toBeInTheDocument());
    await user.pointer({ keys: '[MouseLeft>]', target: root });
    await waitFor(() => expect(screen.queryByTestId('node-hover-card')).toBeNull());
    await user.pointer({ keys: '[/MouseLeft]', target: root });
  });

  it('PostChild 节点：副标题只保留时机标签，悬浮卡显示时机徽标与执行命令', async () => {
    const user = userEvent.setup();
    const command = 'echo "notify failure"';
    const { container } = renderWithProvider(
      <EditorPostChildNode
        data={{
          task: { name: 'notify-fail', command, env: {}, retry: 0, depends_on: [] },
          taskType: 'command',
          postVariant: 'on_fail',
        }}
      />,
    );
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    expect(screen.getByText('失败时')).toBeInTheDocument();
    expect(screen.queryByText(command)).toBeNull();
    await user.hover(root);
    await waitFor(() => expect(screen.getByTestId('node-hover-card')).toBeInTheDocument());
    const card = screen.getByTestId('node-hover-card');
    expect(within(card).getByText(command)).toBeInTheDocument();
    expect(within(card).getByText('失败时')).toBeInTheDocument();
    expect(within(card).getByText('执行命令')).toBeInTheDocument();
  });

  it('日志弹窗等覆盖层打开时抑制悬浮卡并收起已显示的卡', async () => {
    const user = userEvent.setup();
    const tree = (suppressed: boolean) => (
      <NodeHoverCardSuppressCtx.Provider value={suppressed}>
        <EditorTaskNode
          data={{
            task: { name: 'compile', command: 'echo compile', env: {}, retry: 0, depends_on: [] },
            taskType: 'command',
          }}
        />
      </NodeHoverCardSuppressCtx.Provider>
    );
    const { container, rerender } = renderWithProvider(tree(false));
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    await user.hover(root);
    await waitFor(() => expect(screen.getByTestId('node-hover-card')).toBeInTheDocument());

    rerender(
      <ReactFlowProvider>
        {tree(true)}
      </ReactFlowProvider>,
    );
    await waitFor(() => expect(screen.queryByTestId('node-hover-card')).toBeNull());
  });

  it('steps 悬浮卡展示每步的目录与环境变量摘要，而不只是 run', async () => {
    const user = userEvent.setup();
    const { container } = renderWithProvider(
      <EditorTaskNode
        data={{
          task: {
            name: 'build-steps',
            steps: [
              { run: 'pnpm build', cd: 'apps/web', env: { NODE_ENV: 'test' } },
              { run: 'pnpm test', env: {} },
            ],
            env: {},
            retry: 0,
            depends_on: [],
          },
          taskType: 'steps',
        }}
      />,
    );
    const root = container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    await user.hover(root);
    await waitFor(() => expect(screen.getByTestId('node-hover-card')).toBeInTheDocument());
    const card = screen.getByTestId('node-hover-card');
    expect(card.textContent).toContain('1. [cd apps/web] pnpm build');
    expect(card.textContent).toContain('env: NODE_ENV=test');
    expect(card.textContent).toContain('2. pnpm test');
  });

  it('plugin 悬浮卡展示插件名与 params，invoke 展示 task/args/kwargs', async () => {
    const user = userEvent.setup();
    const plugin = renderWithProvider(
      <EditorTaskNode
        data={{
          task: {
            name: 'notify',
            plugin: 'echo',
            params: { message: 'hello', delay: 2 },
            env: {},
            retry: 0,
            depends_on: [],
          },
          taskType: 'plugin',
        }}
      />,
    );
    const pluginRoot = plugin.container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    await user.hover(pluginRoot);
    await waitFor(() => expect(screen.getByTestId('node-hover-card')).toBeInTheDocument());
    let card = screen.getByTestId('node-hover-card');
    expect(card.textContent).toContain('插件配置');
    expect(card.textContent).toContain('plugin: echo');
    expect(card.textContent).toContain('"message": "hello"');
    plugin.unmount();

    const invoke = renderWithProvider(
      <EditorTaskNode
        data={{
          task: {
            name: 'call-review',
            invoke: { task: 'review_tasks.notify', args: ['build'], kwargs: { flag: true } },
            env: {},
            retry: 0,
            depends_on: [],
          },
          taskType: 'invoke',
        }}
      />,
    );
    const invokeRoot = invoke.container.querySelector('[data-testid="workflow-node"]') as HTMLElement;
    await user.hover(invokeRoot);
    await waitFor(() => expect(screen.getByTestId('node-hover-card')).toBeInTheDocument());
    card = screen.getByTestId('node-hover-card');
    expect(card.textContent).toContain('调用配置');
    expect(card.textContent).toContain('task: review_tasks.notify');
    expect(card.textContent).toContain('"build"');
    expect(card.textContent).toContain('"flag": true');
  });
});
