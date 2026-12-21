import { describe, it, expect, vi } from 'vitest';
import { renderWithProviders, screen, waitFor, within, fireEvent } from '@/test/render';
import userEvent from '@testing-library/user-event';
import LogViewer from './LogViewer';
import type { LogEntry } from './hooks/useSSELogs';

function makeLog(seq: number, taskName: string, content: string): LogEntry {
  return { seq, taskName, content, timestamp: Date.now() + seq };
}

const baseProps = {
  connected: true,
  onClear: vi.fn(),
};

describe('<LogViewer /> Issue #71 - 任务颜色优化', () => {
  it('不同任务名分配不同颜色（避免 hash 碰撞）', () => {
    // 这两个任务名在旧 hash 算法下会碰撞到同一颜色
    const logs: LogEntry[] = [
      makeLog(1, 'Sync Automation code.list files', '[INFO] start'),
      makeLog(2, 'Sync Automation code.list files', '10.239.146.127'),
      makeLog(3, 'Automation Weekly Tests.AOSP', '[INFO] AgentExecutor'),
      makeLog(4, 'Automation Weekly Tests.AOSP', 'uv run run.py'),
    ];
    renderWithProviders(<LogViewer logs={logs} {...baseProps} />);

    // 找到两个任务名的 span（每个任务出现 2 次，取第一个即可）
    const syncSpans = screen.getAllByText('[Sync Automation code.list files]');
    const aospSpans = screen.getAllByText('[Automation Weekly Tests.AOSP]');

    const syncColor = (syncSpans[0] as HTMLElement).style.color;
    const aospColor = (aospSpans[0] as HTMLElement).style.color;

    // 两个不同任务必须有不同颜色
    expect(syncColor).toBeTruthy();
    expect(aospColor).toBeTruthy();
    expect(syncColor).not.toBe(aospColor);
  });

  it('同一任务名始终使用相同颜色', () => {
    const logs: LogEntry[] = [
      makeLog(1, 'TaskA', 'line 1'),
      makeLog(2, 'TaskB', 'line 2'),
      makeLog(3, 'TaskA', 'line 3'),
    ];
    renderWithProviders(<LogViewer logs={logs} {...baseProps} />);

    const aSpans = screen.getAllByText('[TaskA]');
    expect(aSpans.length).toBe(2);
    const color1 = (aSpans[0] as HTMLElement).style.color;
    const color2 = (aSpans[1] as HTMLElement).style.color;
    expect(color1).toBe(color2);
  });

  it('多个任务按首次出现顺序分配颜色，相邻不同色', () => {
    const logs: LogEntry[] = [
      makeLog(1, 'T1', 'a'),
      makeLog(2, 'T2', 'b'),
      makeLog(3, 'T3', 'c'),
      makeLog(4, 'T4', 'd'),
    ];
    renderWithProviders(<LogViewer logs={logs} {...baseProps} />);

    const colors = ['T1', 'T2', 'T3', 'T4'].map((name) => {
      const span = screen.getByText(`[${name}]`) as HTMLElement;
      return span.style.color;
    });

    // 相邻任务颜色不同
    for (let i = 0; i < colors.length - 1; i++) {
      expect(colors[i]).not.toBe(colors[i + 1]);
    }
  });

  it('Issue #113: 传入 onCopyLogs 时显示复制按钮，点击后触发回调', () => {
    const onCopyLogs = vi.fn();
    const logs: LogEntry[] = [makeLog(1, 'TaskA', 'line 1')];
    renderWithProviders(<LogViewer logs={logs} {...baseProps} onCopyLogs={onCopyLogs} />);

    const copyBtn = screen.getByRole('button', { name: '复制' });
    expect(copyBtn).toBeInTheDocument();

    copyBtn.click();
    expect(onCopyLogs).toHaveBeenCalledTimes(1);
  });

  it('Issue #113: 未传入 onCopyLogs 时不显示复制按钮', () => {
    const logs: LogEntry[] = [makeLog(1, 'TaskA', 'line 1')];
    renderWithProviders(<LogViewer logs={logs} {...baseProps} />);

    expect(screen.queryByRole('button', { name: '复制' })).not.toBeInTheDocument();
  });

  it('v2 (2026-09): 选中任务树 phase 节点时按 phase 名过滤，而不是过滤 scope', () => {
    // 任务树 phase 节点 key 为 __phase__<scope>__<name>__<phase>
    const logs: LogEntry[] = [
      makeLog(1, '__phase__test.hello', '[INFO] Executing task hello'),
      makeLog(2, '__phase__test.test', '[WARN] empty command'),
    ];
    renderWithProviders(
      <LogViewer
        logs={logs}
        {...baseProps}
        selectedTaskId="__phase__task__test.hello__setup"
        onClearTaskFilter={vi.fn()}
      />,
    );

    expect(screen.getByText('[INFO] Executing task hello')).toBeInTheDocument();
    expect(screen.queryByText('[WARN] empty command')).not.toBeInTheDocument();
    // phase chip 把 key 格式化为可读路径
    expect(screen.getByText('task → test.hello → setup')).toBeInTheDocument();
  });
});

describe('<LogViewer /> 搜索与高亮', () => {
  it('按关键字过滤日志并高亮命中片段；清空搜索后恢复全部日志', async () => {
    const user = userEvent.setup();
    const logs: LogEntry[] = [
      makeLog(1, 'TaskA', '[INFO] deploy start'),
      makeLog(2, 'TaskA', '[ERROR] deploy failed'),
      makeLog(3, 'TaskA', '[INFO] other line'),
    ];
    const { container } = renderWithProviders(<LogViewer logs={logs} {...baseProps} />);

    const input = screen.getByRole('textbox', { name: '搜索日志内容' });
    await user.type(input, 'deploy');

    // 只保留命中行，且每行命中片段用 <mark> 高亮
    await waitFor(() => expect(document.querySelectorAll('mark').length).toBe(2));
    const marks = Array.from(document.querySelectorAll('mark'));
    expect(marks.every((mark) => mark.textContent === 'deploy')).toBe(true);
    // 命中两行（start / failed），不匹配行被过滤
    expect(container.querySelectorAll('[data-task-name]').length).toBe(2);
    expect(screen.queryByText('other line', { exact: false })).not.toBeInTheDocument();

    // 清空搜索按钮恢复全部日志并清除高亮
    await user.click(screen.getByRole('button', { name: '清空搜索' }));
    await waitFor(() => expect(document.querySelectorAll('mark').length).toBe(0));
    expect(screen.getByText('[INFO] other line')).toBeInTheDocument();
    expect(screen.getByText('[INFO] deploy start')).toBeInTheDocument();
    expect(screen.getByText('[ERROR] deploy failed')).toBeInTheDocument();
  });
});

describe('<LogViewer /> v2 行高估算', () => {
  it('长日志行（含中文/长命令）按列宽分配到多行高度，不再叠到下一行', () => {
    const longContent =
      '[INFO] Command: echo "[build] 开始安装依赖..." && sleep 1 && echo "[build] 依赖安装完成"';
    const logs: LogEntry[] = [
      makeLog(1, 'TaskA', longContent),
      makeLog(2, 'TaskA', '[INFO] Timeout: 120s'),
    ];
    const { container } = renderWithProviders(<LogViewer logs={logs} {...baseProps} />);
    const rows = container.querySelectorAll<HTMLElement>('[data-task-name]');
    expect(rows.length).toBe(2);
    const longRowHeight = Number.parseFloat(rows[0].style.height);
    const shortRowHeight = Number.parseFloat(rows[1].style.height);
    // 基准单行高度 = 20px 行高 + 2px 上下 padding
    expect(shortRowHeight).toBe(22);
    expect(longRowHeight).toBeGreaterThan(shortRowHeight);
    expect(longRowHeight % 20).toBe(2);
  });
});

describe('<LogViewer /> 级别过滤与任务过滤', () => {
  it('ToggleGroup 级别过滤：关闭 ERROR 后隐藏错误行，全部关闭时展示无匹配日志', async () => {
    const user = userEvent.setup();
    const logs: LogEntry[] = [
      makeLog(1, 'TaskA', '[ERROR] boom'),
      makeLog(2, 'TaskA', '[INFO] ok'),
    ];
    renderWithProviders(<LogViewer logs={logs} {...baseProps} />);

    expect(screen.getByText('[ERROR] boom')).toBeInTheDocument();
    const errorToggle = screen.getByRole('button', { name: 'ERROR (1)' });
    expect(errorToggle).toHaveAttribute('aria-pressed', 'true');

    await user.click(errorToggle);
    await waitFor(() => expect(screen.queryByText('[ERROR] boom')).not.toBeInTheDocument());
    expect(screen.getByText('[INFO] ok')).toBeInTheDocument();
    expect(errorToggle).toHaveAttribute('aria-pressed', 'false');

    // 再关闭 INFO，过滤结果为 0 → 显示无匹配日志，但仍保留总行数
    await user.click(screen.getByRole('button', { name: 'INFO (1)' }));
    expect(await screen.findByText('无匹配日志')).toBeInTheDocument();
    expect(screen.getByText(/0 \/ 2 行/)).toBeInTheDocument();
  });

  it('任务过滤 Combobox：选择任务后仅显示该任务日志，清空后恢复', async () => {
    const logs: LogEntry[] = [
      makeLog(1, 'task-a', 'alpha'),
      makeLog(2, 'task-b', 'beta'),
    ];
    renderWithProviders(<LogViewer logs={logs} {...baseProps} onClear={vi.fn()} />);

    const combobox = screen.getByRole('combobox', { name: '按任务过滤' });
    combobox.click();
    const option = await screen.findByRole('option', { name: 'task-a' });
    option.click();

    await waitFor(() => expect(screen.queryByText('beta', { exact: false })).not.toBeInTheDocument());
    expect(screen.getByText('alpha', { exact: false })).toBeInTheDocument();

    // 已选任务展示在触发器上，点击清空按钮恢复全部任务
    await userEvent.setup().click(within(combobox).getByRole('button', { name: '清空选择' }));
    await waitFor(() => expect(screen.getByText('beta', { exact: false })).toBeInTheDocument());
  });

  it('selectedTaskId 受控过滤时展示可清除的任务标签，并回调 onClearTaskFilter', async () => {
    const onClearTaskFilter = vi.fn();
    const logs: LogEntry[] = [
      makeLog(1, 'task-a', 'alpha'),
      makeLog(2, 'task-b', 'beta'),
    ];
    renderWithProviders(
      <LogViewer
        logs={logs}
        {...baseProps}
        selectedTaskId="task-a"
        onClearTaskFilter={onClearTaskFilter}
      />,
    );

    expect(screen.getByText('task-a')).toBeInTheDocument();
    expect(screen.queryByText('beta', { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '按任务过滤' })).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: '清除任务筛选' }));
    expect(onClearTaskFilter).toHaveBeenCalledTimes(1);
  });

  it('显示/隐藏任务名：按钮带 aria-pressed 与动态可访问名称', async () => {
    const user = userEvent.setup();
    const logs: LogEntry[] = [makeLog(1, 'task-a', 'hello')];
    renderWithProviders(<LogViewer logs={logs} {...baseProps} />);

    expect(screen.getByText('[task-a]')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: '隐藏任务名' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await user.click(toggle);

    await waitFor(() => expect(screen.queryByText('[task-a]')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '显示任务名' })).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('<LogViewer /> 自动滚动', () => {
  it('用户上翻离开底部后显示「滚动到底部」，点击后隐藏并恢复底部跟随', async () => {
    const logs = Array.from({ length: 100 }, (_, i) => makeLog(i + 1, 'TaskA', `line-${i + 1}`));
    const { container } = renderWithProviders(<LogViewer logs={logs} {...baseProps} />);
    await waitFor(() =>
      expect(container.querySelectorAll('[data-task-name]').length).toBeGreaterThan(0),
    );

    // 虚拟列表的外层滚动容器（inline overflow: auto）
    const outer = container.querySelector<HTMLDivElement>('.log-viewer div[style*="overflow: auto"]');
    expect(outer).not.toBeNull();
    Object.defineProperty(outer!, 'scrollHeight', { value: 2400, configurable: true });
    Object.defineProperty(outer!, 'clientHeight', { value: 400, configurable: true });
    outer!.scrollTop = 100;
    fireEvent.scroll(outer!);

    const jump = await screen.findByRole('button', { name: '滚动到底部' });
    expect(jump).toBeInTheDocument();
    fireEvent.click(jump);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '滚动到底部' })).not.toBeInTheDocument(),
    );
  });
});

describe('<LogViewer /> 虚拟滚动', () => {
  it('大量日志时只渲染可视区行（虚拟列表）', async () => {
    const logs = Array.from({ length: 400 }, (_, i) => makeLog(i + 1, 'TaskA', `line-${i + 1}`));
    const { container } = renderWithProviders(<LogViewer logs={logs} {...baseProps} />);

    await waitFor(() =>
      expect(container.querySelectorAll('[data-task-name]').length).toBeGreaterThan(0),
    );
    const renderedRows = container.querySelectorAll('[data-task-name]').length;
    expect(renderedRows).toBeLessThan(400);
    expect(renderedRows).toBeLessThanOrEqual(40);
    expect(screen.getByText(/400 行/)).toBeInTheDocument();
  });
});

/**
 * v12 (2026-12): 回归用例。
 * 旧实现（react-window）滚动时会卸载不可见行，浏览器随即清空跨行选区，
 * 用户选中日志后滚动鼠标滚轮再 Ctrl+C 会复制为空/不全；现在选区覆盖的行必须保持挂载。
 */
describe('<LogViewer /> 选区跨滚动保留', () => {
  it('选中多行日志后滚动到底部，选中行保持挂载且选区文本完整', async () => {
    const logs = Array.from({ length: 100 }, (_, i) => makeLog(i + 1, 'TaskA', `line-${i + 1}`));
    const { container } = renderWithProviders(<LogViewer logs={logs} {...baseProps} />);
    await waitFor(() =>
      expect(container.querySelectorAll('[data-log-index]').length).toBeGreaterThan(0),
    );

    const outer = container.querySelector<HTMLDivElement>('.log-viewer div[style*="overflow: auto"]');
    expect(outer).not.toBeNull();
    const firstContent = container.querySelector<HTMLElement>(
      '[data-log-index="0"] span.text-terminal-foreground',
    );
    const thirdContent = container.querySelector<HTMLElement>(
      '[data-log-index="2"] span.text-terminal-foreground',
    );
    expect(firstContent).not.toBeNull();
    expect(thirdContent).not.toBeNull();

    const range = document.createRange();
    range.setStart(firstContent!.firstChild!, 0);
    range.setEnd(thirdContent!.firstChild!, thirdContent!.textContent!.length);
    const selection = window.getSelection();
    expect(selection).not.toBeNull();
    selection!.removeAllRanges();
    selection!.addRange(range);
    fireEvent(document, new Event('selectionchange'));

    Object.defineProperty(outer!, 'scrollHeight', { value: 2200, configurable: true });
    Object.defineProperty(outer!, 'clientHeight', { value: 400, configurable: true });
    outer!.scrollTop = 1800;
    fireEvent.scroll(outer!);

    await waitFor(() =>
      expect(container.querySelector('[data-log-index="99"]')).toBeInTheDocument(),
    );
    expect(container.querySelector('[data-log-index="0"]')).toBeInTheDocument();
    expect(container.querySelector('[data-log-index="2"]')).toBeInTheDocument();
    expect(firstContent!.isConnected).toBe(true);
    expect(selection!.toString()).toContain('line-1');
    expect(selection!.toString()).toContain('line-3');

    // 取消选区后不再额外保留旧行，确认上面的保留来自选区而不是渲染区间本身
    selection!.removeAllRanges();
    fireEvent(document, new Event('selectionchange'));
    await waitFor(() =>
      expect(container.querySelector('[data-log-index="0"]')).not.toBeInTheDocument(),
    );
  });
});

// v8 (2026-12): 工具条改用官方 Button / Badge 后，锁定真实连接状态与按钮语义不回退
describe('<LogViewer /> v8 终端工具条语义', () => {
  it('连接状态以 role=status 暴露真实生命周期文案（完成态）', () => {
    renderWithProviders(
      <LogViewer logs={[makeLog(1, 'TaskA', 'hello')]} connected={false} streamState="done" onClear={vi.fn()} />,
    );
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('日志已加载完成');
    expect(status).not.toHaveTextContent(/连接已断开|重连中/);
  });

  it('清空/复制/导出与任务名开关是官方 Button（type=button，aria-pressed 保留）', () => {
    renderWithProviders(
      <LogViewer logs={[makeLog(1, 'TaskA', 'hello')]} {...baseProps} onCopyLogs={vi.fn()} />,
    );
    for (const name of ['清空', '复制', '导出']) {
      const btn = screen.getByRole('button', { name });
      expect(btn.tagName).toBe('BUTTON');
      expect(btn).toHaveAttribute('type', 'button');
    }
    const taskNameToggle = screen.getByRole('button', { name: '隐藏任务名' });
    expect(taskNameToggle.tagName).toBe('BUTTON');
    expect(taskNameToggle).toHaveAttribute('aria-pressed', 'true');
  });
});
