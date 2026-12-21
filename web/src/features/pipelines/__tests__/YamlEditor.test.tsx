import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderWithProviders, screen, act, fireEvent } from '@/test/render';
import { useRef, type ReactElement } from 'react';
import YamlEditor, { type YamlEditorRef } from '../YamlEditor';

/**
 * v8 (2026-12): 迁移到 shadcn/Radix 后工具栏使用 Tooltip（依赖 TooltipProvider），
 * 因此统一走 renderWithProviders；本文件不涉及通知，关掉 Toaster 避免无关 DOM 干扰。
 */
function renderEditor(ui: ReactElement) {
  return renderWithProviders(ui, { withToaster: false });
}

// CodeMirror 需要 DOM 环境，jsdom 下做基本渲染测试
describe('YamlEditor', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('渲染编辑器容器', () => {
    const { container } = renderEditor(
      <YamlEditor value="name: test" onChange={() => {}} />,
    );
    // 应该有 CodeMirror 编辑器 DOM
    const editor = container.querySelector('.cm-editor');
    expect(editor).toBeTruthy();
  });

  it('显示 YAML 编辑器标题', () => {
    renderEditor(<YamlEditor value="" onChange={() => {}} />);
    expect(screen.getByText('YAML 编辑器')).toBeInTheDocument();
  });

  it('显示错误信息', () => {
    renderEditor(
      <YamlEditor
        value="invalid: ["
        onChange={() => {}}
        error={{ message: 'unexpected end', line: 1, column: 11 }}
      />,
    );
    expect(screen.getByText(/unexpected end/)).toBeInTheDocument();
    expect(screen.getByText(/行 1:11/)).toBeInTheDocument();
  });

  it('不显示错误信息当 error 为 null', () => {
    const { container } = renderEditor(
      <YamlEditor value="name: test" onChange={() => {}} error={null} />,
    );
    // v8 (2026-12): 错误提示改为 shadcn Alert（data-slot=alert），不再依赖旧组件内部类
    const alerts = container.querySelectorAll('[data-slot="alert"]');
    expect(alerts).toHaveLength(0);
  });

  it('支持 readOnly 模式', () => {
    const { container } = renderEditor(
      <YamlEditor value="name: test" onChange={() => {}} readOnly />,
    );
    const editor = container.querySelector('.cm-editor');
    expect(editor).toBeTruthy();
    // CodeMirror 的 readOnly 通过 state 配置，DOM 中可验证 cm-readOnly class 或 contenteditable
    const content = container.querySelector('.cm-content');
    expect(content).toBeTruthy();
  });

  // v2 (2026-07): 撤销/重做/格式化按钮已移除（无实际功能），
  // 不传 onSave 时工具栏仅剩标题文字，不渲染任何按钮
  it('不传 onSave 时不渲染工具栏按钮', () => {
    const { container } = renderEditor(<YamlEditor value="" onChange={() => {}} />);
    const toolbar = container.querySelector('.flex.items-center.justify-between');
    const buttons = toolbar?.querySelectorAll('button');
    expect(buttons).toHaveLength(0);
  });

  it('渲染初始值', () => {
    const { container } = renderEditor(
      <YamlEditor value="name: hello-world\npipelines: []" onChange={() => {}} />,
    );
    const content = container.querySelector('.cm-content');
    expect(content?.textContent).toContain('name: hello-world');
  });

  it('暴露 scrollToLine 方法', () => {
    function TestWrapper() {
      const ref = useRef<YamlEditorRef>(null);
      return (
        <div>
          <YamlEditor
            ref={ref}
            value="name: test\npipelines:\n  - name: build\n    tasks:\n      - name: compile"
            onChange={() => {}}
          />
          <button onClick={() => ref.current?.scrollToLine(3)}>go to line 3</button>
        </div>
      );
    }
    const { container } = renderEditor(<TestWrapper />);
    // ref 应该指向编辑器实例
    const button = container.querySelector('button');
    expect(button).toBeTruthy();
    // 点击不应报错
    act(() => { button!.click(); });
  });

  // v8 (2026-12): 新增主题/保存链路断言，覆盖迁移后的语义 CSS 变量与 SubmitButton
  it('CodeMirror 主题使用语义 CSS 变量（随浅/深主题切换，不写死 hex）', () => {
    renderEditor(<YamlEditor value="name: theme-check" onChange={() => {}} />);
    const cmStyles = Array.from(document.querySelectorAll('style')).filter((style) =>
      (style.textContent ?? '').includes('.cm-content'),
    );
    expect(cmStyles.length).toBeGreaterThan(0);
    const css = cmStyles.map((style) => style.textContent ?? '').join('\n');
    expect(css).toContain('var(--card)');
    expect(css).toContain('var(--foreground)');
    expect(css).toContain('var(--primary)');
    // 旧实现写死的浅色主题 hex 不应再出现在主题规则里
    expect(css).not.toContain('#FFFFFF');
    expect(css).not.toContain('#334155');
  });

  it('onSave 工具栏按钮使用 shadcn Button，点击后冲刷当前文档并回调', () => {
    const onChange = vi.fn();
    const onSave = vi.fn();
    renderEditor(
      <YamlEditor value="name: save-check" onChange={onChange} onSave={onSave} />,
    );
    const saveBtn = screen.getByRole('button', { name: /保存/ });
    // TooltipTrigger asChild 会透传/合并 data-slot=tooltip-trigger，故用 shadcn Button 的 data-variant 与原生语义断言
    expect(saveBtn.tagName).toBe('BUTTON');
    // v4 (2026-12): 第二轮视觉重设计 —— 保存按钮降为 outline，
    // 详情页首屏唯一实心主按钮留给「触发运行」（G-K3 / 参考 Vercel/GitHub 动作层级）
    expect(saveBtn).toHaveAttribute('data-variant', 'outline');

    fireEvent.click(saveBtn);
    // saveRef 先同步 onChange 再调用 onSave，避免 debounce 窗口丢内容
    expect(onChange).toHaveBeenCalledWith('name: save-check');
    expect(onSave).toHaveBeenCalledWith('name: save-check');
  });

  it('saving 时保存按钮 disabled 且 aria-busy（SubmitButton pending 语义）', () => {
    renderEditor(
      <YamlEditor value="name: saving" onChange={() => {}} onSave={() => {}} saving />,
    );
    const saveBtn = screen.getByRole('button', { name: /保存/ });
    expect(saveBtn).toBeDisabled();
    expect(saveBtn).toHaveAttribute('aria-busy', 'true');
  });
});
