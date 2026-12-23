import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderWithProviders, screen, fireEvent, waitFor, within } from '@/test/render';
import TaskTree from './TaskTree';
import type { PipelineDetail, TaskYAML, SubPipeline } from '@/types';

// useRunConsole 在 TaskTree 中被调用（debugVisible=false 时 runId 传 undefined）
vi.mock('@/api/runs', () => ({
  useRunConsole: () => ({ data: null }),
}));

function makeTask(overrides: Partial<TaskYAML> = {}): TaskYAML {
  return {
    name: 'taskA',
    command: 'echo hello',
    env: {},
    retry: 0,
    depends_on: [],
    ...overrides,
  };
}

function makeSub(overrides: Partial<SubPipeline> = {}): SubPipeline {
  return {
    name: 'sub1',
    depends_on: [],
    tasks: [makeTask()],
    ...overrides,
  };
}

function makePipeline(overrides: Partial<PipelineDetail> = {}): PipelineDetail {
  return {
    name: 'demo',
    pipelines: [makeSub()],
    ...overrides,
  };
}

/** 找到包含指定文本的最近 treeitem 节点 */
function treeItemFor(text: string): HTMLElement {
  const item = screen.getByText(text).closest<HTMLElement>('[role="treeitem"]');
  if (!item) throw new Error(`未找到 treeitem: ${text}`);
  return item;
}

describe('<TaskTree /> Issue #72 - 右键重试 + 重试版本徽标', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('有重试版本时显示重试数徽标', () => {
    const pipeline = makePipeline();
    const taskRuns = [
      {
        task_name: 'sub1.taskA',
        status: 'failed' as const,
        exit_code: 1,
        error: null,
        started_at: '2026-01-01T00:00:00Z',
        finished_at: '2026-01-01T00:00:10Z',
      },
    ];

    renderWithProviders(
      <TaskTree
        pipeline={pipeline}
        taskRuns={taskRuns}
        onSelect={vi.fn()}
        isLive={false}
        retryCounts={{ 'sub1.taskA': 2 }}
      />,
    );

    // 重试数徽标显示 "2"（subpipeline 任务数徽标显示 "1"，所以 "2" 唯一）
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('无重试版本时不显示徽标', () => {
    const pipeline = makePipeline();
    const taskRuns = [
      {
        task_name: 'sub1.taskA',
        status: 'success' as const,
        exit_code: 0,
        error: null,
        started_at: '2026-01-01T00:00:00Z',
        finished_at: '2026-01-01T00:00:10Z',
      },
    ];

    renderWithProviders(
      <TaskTree
        pipeline={pipeline}
        taskRuns={taskRuns}
        onSelect={vi.fn()}
        isLive={false}
        retryCounts={{}}
      />,
    );

    // 无重试版本时不应有紫色徽标数字 "2"
    expect(screen.queryByText('2')).not.toBeInTheDocument();
  });

  // v2 (2026-12): 迁移后自建语义树，右键菜单改用 Radix DropdownMenu，jsdom 可直接验证真实交互
  it('右键任务节点弹出菜单，可触发重试与重试版本回调', async () => {
    const onRetry = vi.fn();
    const onShowVersions = vi.fn();
    const taskRuns = [
      {
        task_name: 'sub1.taskA',
        status: 'failed' as const,
        exit_code: 1,
        error: null,
        started_at: '2026-01-01T00:00:00Z',
        finished_at: '2026-01-01T00:00:10Z',
      },
    ];

    renderWithProviders(
      <TaskTree
        pipeline={makePipeline()}
        taskRuns={taskRuns}
        onSelect={vi.fn()}
        isLive={false}
        onRetry={onRetry}
        onShowVersions={onShowVersions}
        retryCounts={{ 'sub1.taskA': 2 }}
      />,
    );

    fireEvent.contextMenu(screen.getByText('taskA'), { clientX: 120, clientY: 80 });

    const retryItem = await screen.findByRole('menuitem', { name: '重试此任务' });
    fireEvent.click(retryItem);
    await waitFor(() => {
      expect(onRetry).toHaveBeenCalledWith('sub1.taskA');
    });

    fireEvent.contextMenu(screen.getByText('taskA'), { clientX: 120, clientY: 80 });
    const versionsItem = await screen.findByRole('menuitem', { name: '重试版本 (2)' });
    fireEvent.click(versionsItem);
    await waitFor(() => {
      expect(onShowVersions).toHaveBeenCalledWith('sub1.taskA');
    });
  });

  it('运行中（isLive=true）的任务不显示重试菜单（canRetry=false）', async () => {
    const onRetry = vi.fn();
    const taskRuns = [
      {
        task_name: 'sub1.taskA',
        status: 'running' as const,
        exit_code: null,
        error: null,
        started_at: '2026-01-01T00:00:00Z',
        finished_at: null,
      },
    ];

    // isLive=true 时 canRetry=false，即使有 retryCounts 也不应能重试
    // 但 retryCounts > 0 时仍显示版本徽标
    renderWithProviders(
      <TaskTree
        pipeline={makePipeline()}
        taskRuns={taskRuns}
        onSelect={vi.fn()}
        isLive={true}
        onRetry={onRetry}
        onShowVersions={vi.fn()}
        retryCounts={{ 'sub1.taskA': 2 }}
      />,
    );

    // 版本徽标仍显示（"2" 唯一，因为 subpipeline 任务数是 "1"）
    expect(screen.getByText('2')).toBeInTheDocument();

    fireEvent.contextMenu(screen.getByText('taskA'), { clientX: 50, clientY: 50 });
    // 运行中只保留版本入口，不提供重试
    expect(await screen.findByRole('menuitem', { name: '重试版本 (2)' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '重试此任务' })).not.toBeInTheDocument();
  });

  it('Issue #154: 结果页节点出现在树中', () => {
    const pipeline = makePipeline();
    const onSelectResult = vi.fn();

    renderWithProviders(
      <TaskTree
        pipeline={pipeline}
        taskRuns={[]}
        onSelect={vi.fn()}
        isLive={false}
        onSelectResult={onSelectResult}
        resultSelected={false}
      />,
    );

    expect(screen.getByText('结果页')).toBeInTheDocument();
  });

  it('Issue #99: 服务端终态不被陈旧 SSE 覆盖', () => {
    const pipeline = makePipeline();
    const taskRuns = [
      {
        task_name: 'sub1.taskA',
        status: 'success' as const,
        exit_code: 0,
        error: null,
        started_at: '2026-01-01T00:00:00Z',
        finished_at: '2026-01-01T00:00:10Z',
      },
    ];

    renderWithProviders(
      <TaskTree
        pipeline={pipeline}
        taskRuns={taskRuns}
        onSelect={vi.fn()}
        isLive={false}
        // 陈旧的 SSE 状态为 failed，但服务端已返回 success
        taskStatusMap={{ 'sub1.taskA': 'failed' }}
      />,
    );

    // 任务状态保持 success，任务名不使用失败语义色
    const taskItem = treeItemFor('taskA');
    expect(taskItem).toHaveAttribute('data-status', 'success');
    expect(screen.getByText('taskA')).not.toHaveClass('text-destructive');
  });

  // v3 (2026-09): 任务树开关从页面头部移入树面板头部 — 控制项靠近被控对象
  it('提供 onCollapse 时在面板头部渲染收起按钮，点击触发回调', () => {
    const onCollapse = vi.fn();
    renderWithProviders(
      <TaskTree pipeline={makePipeline()} onSelect={vi.fn()} onCollapse={onCollapse} />,
    );

    const btn = screen.getByRole('button', { name: '隐藏任务树' });
    fireEvent.click(btn);
    expect(onCollapse).toHaveBeenCalledTimes(1);
  });

  it('未提供 onCollapse 时不渲染收起按钮', () => {
    renderWithProviders(
      <TaskTree pipeline={makePipeline()} onSelect={vi.fn()} />,
    );

    expect(screen.queryByRole('button', { name: '隐藏任务树' })).not.toBeInTheDocument();
  });
});

// v2 (2026-12): 自建语义树（role=tree/treeitem）的选中、展开与键盘交互
describe('<TaskTree /> 语义树与键盘可达性', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('渲染 role=tree 容器与 role=treeitem 节点，默认展开子流水线', () => {
    renderWithProviders(
      <TaskTree pipeline={makePipeline()} taskRuns={[]} onSelect={vi.fn()} isLive={false} />,
    );

    expect(screen.getByRole('tree', { name: '任务树' })).toBeInTheDocument();
    expect(screen.getAllByRole('treeitem').length).toBeGreaterThanOrEqual(3);

    const subItem = treeItemFor('sub1');
    expect(subItem).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('taskA')).toBeInTheDocument();
  });

  it('点击任务节点选中并再次点击取消选择；点击结果页触发 onSelectResult', () => {
    const onSelect = vi.fn();
    const onSelectResult = vi.fn();
    renderWithProviders(
      <TaskTree
        pipeline={makePipeline()}
        taskRuns={[]}
        selectedTaskId={undefined}
        onSelect={onSelect}
        isLive={false}
        onSelectResult={onSelectResult}
        resultSelected={false}
      />,
    );

    fireEvent.click(screen.getByText('taskA'));
    expect(onSelect).toHaveBeenLastCalledWith('sub1.taskA');

    fireEvent.click(screen.getByText('结果页'));
    expect(onSelectResult).toHaveBeenCalledTimes(1);
  });

  it('点击已选中的任务节点会取消筛选（保持原 AntD Tree 行为）', () => {
    const onSelect = vi.fn();
    renderWithProviders(
      <TaskTree
        pipeline={makePipeline()}
        taskRuns={[]}
        selectedTaskId="sub1.taskA"
        onSelect={onSelect}
        isLive={false}
      />,
    );

    const taskItem = treeItemFor('taskA');
    expect(taskItem).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByText('taskA'));
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it('键盘 ←/→ 折叠展开子流水线，↑/↓ 移动焦点，Enter 选中任务', async () => {
    const onSelect = vi.fn();
    renderWithProviders(
      <TaskTree
        pipeline={makePipeline({
          pipelines: [
            makeSub({
              tasks: [makeTask({ name: 'taskA' }), makeTask({ name: 'taskB', command: 'echo b' })],
            }),
          ],
        })}
        taskRuns={[]}
        onSelect={onSelect}
        isLive={false}
      />,
    );

    const subItem = treeItemFor('sub1');
    subItem.focus();
    expect(document.activeElement).toBe(subItem);

    // 左键折叠：子节点从 DOM 与可访问树中移除
    fireEvent.keyDown(subItem, { key: 'ArrowLeft' });
    expect(subItem).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('taskA')).not.toBeInTheDocument();

    // 右键展开：子节点恢复；再按右键进入第一个子节点
    fireEvent.keyDown(subItem, { key: 'ArrowRight' });
    expect(subItem).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(subItem, { key: 'ArrowRight' });
    const firstTask = treeItemFor('taskA');
    expect(document.activeElement).toBe(firstTask);

    // 下键移动到下一个任务
    fireEvent.keyDown(firstTask, { key: 'ArrowDown' });
    const secondTask = treeItemFor('taskB');
    expect(document.activeElement).toBe(secondTask);

    // 左键在已折叠/叶子节点上回到父节点
    fireEvent.keyDown(secondTask, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(subItem);

    // Enter 触发选中，Space 同样可激活
    fireEvent.keyDown(subItem, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('sub1.taskA');
  });
});

// v8 (2026-12): 任务树改用官方 Card 外框 + Sidebar accent 选中态
// v11 (2026-12): 选中态改为 accent 浅钴蓝底 + 2px primary 左条；头部补阶段/任务汇总，图标全部 Lucide 1.75
// v13 (2026-12-23): 用户反馈任务树不像正儿八经的侧边栏；改为停靠 <aside> 侧栏，移除 Card 外框
describe('<TaskTree /> v13 停靠侧栏与选中态', () => {
  it('头部展示由流水线结构计算的阶段与任务汇总', () => {
    const pipeline = makePipeline({
      pipelines: [
        makeSub({ name: 'prepare', tasks: [makeTask({ name: 'install' }), makeTask({ name: 'lint' })] }),
        makeSub({ name: 'build', tasks: [makeTask({ name: 'compile' })] }),
      ],
    });
    renderWithProviders(
      <TaskTree pipeline={pipeline} taskRuns={[]} onSelect={vi.fn()} isLive={false} />,
    );

    expect(screen.getByText('2 个阶段')).toBeInTheDocument();
    expect(screen.getByText('3 个任务')).toBeInTheDocument();
    const header = screen.getByText('demo').closest('[data-slot="task-tree-header"]');
    expect(header).not.toBeNull();
    // v10 (2026-12-18): 面板头不再放装饰性图标（只有可选的折叠按钮才带 svg），结构靠字重与留白
    expect(header?.querySelector('svg')).toBeNull();
  });

  it('整棵树位于停靠侧栏而非浮动 Card 内，选中任务行使用中性淡底 + 左 2px ring 蓝条', () => {
    renderWithProviders(
      <TaskTree
        pipeline={makePipeline()}
        taskRuns={[]}
        selectedTaskId="sub1.taskA"
        onSelect={vi.fn()}
        isLive={false}
      />,
    );

    const tree = screen.getByRole('tree', { name: '任务树' });
    const sidebar = tree.closest('aside[aria-label="任务树侧栏"]');
    expect(sidebar).not.toBeNull();
    expect(sidebar).not.toHaveClass('rounded-2xl');
    expect(tree.closest('[data-slot="card"]')).toBeNull();
    const row = treeItemFor('taskA').querySelector('[data-tree-row]');
    // v10 (2026-12-18): 选中态只保留中性 accent 底 + 左侧 2px Apple system blue（ring）细条，
    // 不再使用整行钴蓝或 primary 实心条，避免列表显得“彩色后台”。
    expect(row).toHaveClass('bg-accent');
    expect(row.className).toContain('before:bg-ring');
    expect(row.className).not.toContain('before:bg-primary');
  });
});

// v12 (2026-12-22): 任务树降噪与层级重排
// 为什么新增这些测试：
// - 用户反馈左侧结构树“不好看”，实测每行常驻 CMD 类型字、调色细条和竖向 rail 线让 248px 面板更像文件树；
// - 目标是把主读收敛为「状态点 + 任务名」，command 类型不再逐行占位，非 command 仍保留类型标识；
// - 长任务名在窄面板里必须可截断且可通过 title 读取完整名称，避免视觉改善后丢失信息可达性。
describe('<TaskTree /> v12 任务树降噪与信息可达性', () => {
  it('command 任务不再逐行显示 CMD，非 command 任务保留类型标识', () => {
    const pipeline = makePipeline({
      pipelines: [
        makeSub({
          tasks: [
            makeTask({ name: 'taskA' }),
            makeTask({
              name: 'taskB',
              command: null,
              invoke: { task: 'demo.handler', args: [], kwargs: {} },
            }),
          ],
        }),
      ],
    });

    renderWithProviders(
      <TaskTree pipeline={pipeline} taskRuns={[]} onSelect={vi.fn()} isLive={false} />,
    );

    const tree = screen.getByRole('tree', { name: '任务树' });
    expect(within(tree).queryByText('CMD')).not.toBeInTheDocument();
    expect(within(tree).getByText('INV')).toBeInTheDocument();
  });

  it('状态点提供屏幕阅读器可读的状态名称，避免只依赖颜色', () => {
    const pipeline = makePipeline();
    const taskRuns = [
      {
        task_name: 'sub1.taskA',
        status: 'failed' as const,
        exit_code: 1,
        error: null,
        started_at: '2026-01-01T00:00:00Z',
        finished_at: '2026-01-01T00:00:01Z',
      },
    ];

    renderWithProviders(
      <TaskTree pipeline={pipeline} taskRuns={taskRuns} onSelect={vi.fn()} isLive={false} />,
    );

    const tree = screen.getByRole('tree', { name: '任务树' });
    expect(within(tree).getByRole('img', { name: '失败' })).toBeInTheDocument();
  });

  it('长任务名被截断时仍通过 title 提供完整名称', () => {
    const longName = 'a-very-long-task-name-that-needs-truncation-in-the-sidebar';
    const pipeline = makePipeline({
      pipelines: [makeSub({ tasks: [makeTask({ name: longName })] })],
    });

    renderWithProviders(
      <TaskTree pipeline={pipeline} taskRuns={[]} onSelect={vi.fn()} isLive={false} />,
    );

    expect(screen.getByText(longName)).toHaveAttribute('title', longName);
  });
});
