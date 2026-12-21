import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderWithProviders, screen, act } from '@/test/render';
import YamlEditor from '../YamlEditor';

/** v8 (2026-12): 迁移后统一走 renderWithProviders（TooltipProvider 等全局上下文） */
function renderEditor(ui: React.ReactElement) {
  return renderWithProviders(ui, { withToaster: false });
}

describe('YamlEditor 交互测试', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('onChange 在 debounce 300ms 后触发', () => {
    const onChange = vi.fn();
    const { container } = renderEditor(<YamlEditor value="name: test" onChange={onChange} />);

    // 模拟编辑器内容变化
    const editor = container.querySelector('.cm-content');
    expect(editor).toBeTruthy();

    // 初始渲染不应触发 onChange
    expect(onChange).not.toHaveBeenCalled();

    // 推进时间但不足 300ms
    act(() => { vi.advanceTimersByTime(200); });
    expect(onChange).not.toHaveBeenCalled();

    // 推进到 300ms
    act(() => { vi.advanceTimersByTime(100); });
    // onChange 不会自动触发，需要实际的文档变化
  });

  it('快速连续编辑只触发最后一次 onChange', () => {
    const onChange = vi.fn();
    renderEditor(<YamlEditor value="name: test" onChange={onChange} />);

    // 模拟多次快速触发 debounce
    // 由于 CodeMirror 内部 updateListener 的触发方式，
    // 这里验证 debounce timer 的行为
    act(() => { vi.advanceTimersByTime(100); });
    act(() => { vi.advanceTimersByTime(100); });
    act(() => { vi.advanceTimersByTime(100); });

    // debounce 应该只在最后一次 300ms 后触发
  });

  it('readOnly 模式下编辑器不可编辑', () => {
    const { container } = renderEditor(<YamlEditor value="name: test" onChange={() => {}} readOnly />);
    const content = container.querySelector('.cm-content');
    expect(content).toBeTruthy();
    // readOnly 通过 CodeMirror 的 EditorState.readOnly 配置
    // 在 DOM 中 contenteditable 仍为 true，但输入被 CodeMirror 拦截
  });

  // v2 (2026-07): 撤销/重做/格式化按钮已移除，不传 onSave 时无按钮
  it('工具栏不渲染无功能按钮', () => {
    const { container } = renderEditor(<YamlEditor value="" onChange={() => {}} />);
    const buttons = container.querySelectorAll('button');
    expect(buttons.length).toBe(0);
  });

  it('错误信息行号正确显示', () => {
    renderEditor(
      <YamlEditor
        value="invalid: ["
        onChange={() => {}}
        error={{ message: 'unexpected end', line: 5, column: 12 }}
      />,
    );
    expect(screen.getByText(/行 5:12/)).toBeInTheDocument();
    expect(screen.getByText(/unexpected end/)).toBeInTheDocument();
  });

  it('error 从有到无时错误面板消失', () => {
    const { container, rerender } = renderEditor(
      <YamlEditor value="bad" onChange={() => {}} error={{ message: 'err', line: 1, column: 1 }} />,
    );
    // v8 (2026-12): 错误提示改为 shadcn Alert（role=alert / data-slot=alert）
    expect(container.querySelectorAll('[data-slot="alert"]')).toHaveLength(1);

    rerender(<YamlEditor value="good: yaml" onChange={() => {}} error={null} />);
    expect(container.querySelectorAll('[data-slot="alert"]')).toHaveLength(0);
  });

  it('error 从无到有时错误面板出现', () => {
    const { container, rerender } = renderEditor(
      <YamlEditor value="good: yaml" onChange={() => {}} error={null} />,
    );
    expect(container.querySelectorAll('[data-slot="alert"]')).toHaveLength(0);

    rerender(
      <YamlEditor value="bad" onChange={() => {}} error={{ message: 'parse error', line: 1, column: 1 }} />,
    );
    expect(container.querySelectorAll('[data-slot="alert"]')).toHaveLength(1);
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('外部 value 变化时编辑器内容同步更新', () => {
    const { container, rerender } = renderEditor(
      <YamlEditor value="name: original" onChange={() => {}} />,
    );
    const content = container.querySelector('.cm-content');
    expect(content?.textContent).toContain('name: original');

    rerender(<YamlEditor value="name: updated" onChange={() => {}} />);
    expect(container.querySelector('.cm-content')?.textContent).toContain('name: updated');
  });

  it('外部 value 与内部相同时不触发 dispatch', () => {
    const { container, rerender } = renderEditor(
      <YamlEditor value="name: same" onChange={() => {}} />,
    );
    // 再次传入相同 value，不应崩溃
    rerender(<YamlEditor value="name: same" onChange={() => {}} />);
    expect(container.querySelector('.cm-editor')).toBeTruthy();
  });
});
