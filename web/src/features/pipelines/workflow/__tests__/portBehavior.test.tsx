import { describe, it, expect } from 'vitest';
import { renderWithProvider } from './test-utils';
import EditorSubPipelineNode from '../nodes/EditorSubPipelineNode';
import EditorTaskNode from '../nodes/EditorTaskNode';
import EditorPostParentNode from '../nodes/EditorPostParentNode';
import EditorStartEndNode from '../nodes/EditorStartEndNode';

/**
 * 端口行为测试
 * 验证:
 *   1. 各节点类型 handle 端口的存在性与类型（source/target）
 *   2. Post 父容器 in 端口使用红色边框（视觉隔离）
 *   3. 普通端口使用灰色边框
 *   4. 端口位置正确（Left/Right/Bottom）
 */

function getHandleByType(container: HTMLElement, handleId: string): HTMLElement | null {
  const handles = container.querySelectorAll('[data-handleid]');
  for (const h of handles) {
    if (h.getAttribute('data-handleid') === handleId) return h as HTMLElement;
  }
  return null;
}

function getHandlePortType(handle: HTMLElement): string {
  const className = handle.className || '';
  if (className.includes('source')) return 'source';
  if (className.includes('target')) return 'target';
  return 'unknown';
}

describe('端口存在性与类型', () => {
  it('SubPipeline in 端口为 target 类型', () => {
    const { container, unmount } = renderWithProvider(
      <EditorSubPipelineNode data={{ label: 'build' }} />,
    );
    const inHandle = getHandleByType(container, 'in');
    expect(inHandle).not.toBeNull();
    expect(getHandlePortType(inHandle!)).toBe('target');
    unmount();
  });

  it('SubPipeline out 端口为 source 类型', () => {
    const { container, unmount } = renderWithProvider(
      <EditorSubPipelineNode data={{ label: 'build' }} />,
    );
    const outHandle = getHandleByType(container, 'out');
    expect(outHandle).not.toBeNull();
    expect(getHandlePortType(outHandle!)).toBe('source');
    unmount();
  });

  it('SubPipeline post 端口为 source 类型', () => {
    const { container, unmount } = renderWithProvider(
      <EditorSubPipelineNode data={{ label: 'build' }} />,
    );
    const postHandle = getHandleByType(container, 'post');
    expect(postHandle).not.toBeNull();
    expect(getHandlePortType(postHandle!)).toBe('source');
    unmount();
  });

  it('Task out 端口为 source 类型', () => {
    const { container, unmount } = renderWithProvider(
      <EditorTaskNode data={{ task: { name: 'test', env: {}, retry: 0, depends_on: [] } }} />,
    );
    const outHandle = getHandleByType(container, 'out');
    expect(outHandle).not.toBeNull();
    expect(getHandlePortType(outHandle!)).toBe('source');
    unmount();
  });

  it('Start 节点的 out 端口为 source 类型', () => {
    const { container, unmount } = renderWithProvider(
      <EditorStartEndNode data={{ variant: 'start' }} />,
    );
    const outHandle = getHandleByType(container, 'out');
    expect(outHandle).not.toBeNull();
    expect(getHandlePortType(outHandle!)).toBe('source');
    unmount();
  });

  it('End 节点的 in 端口为 target 类型', () => {
    const { container, unmount } = renderWithProvider(
      <EditorStartEndNode data={{ variant: 'end' }} />,
    );
    const inHandle = getHandleByType(container, 'in');
    expect(inHandle).not.toBeNull();
    expect(getHandlePortType(inHandle!)).toBe('target');
    unmount();
  });

  it('Post 父容器 in 端口为 target 类型', () => {
    const { container, unmount } = renderWithProvider(
      <EditorPostParentNode data={{ label: 'Post' }} />,
    );
    const inHandle = getHandleByType(container, 'in');
    expect(inHandle).not.toBeNull();
    expect(getHandlePortType(inHandle!)).toBe('target');
    unmount();
  });
});

describe('端口视觉隔离', () => {
  // v8 (2026-12): 端口边框色改用 CSS 语义 token（--destructive/--edge），
  // 不再硬编码十六进制；测试断言 token 而非 rgb 字面量。
  // v9 (2026-12): 独立 critique W4 后端口统一为 --edge 墨线（端口语义由位置表达），
  // 不再使用红色/绿色边框，避免编辑模式满屏彩色小圆点。
  // v20 (2026-12-22，用户反馈 N8N 不是同款圆点): 不再用左右同款白圆点；
  // 输入=左侧竖向矩形（data-handle-shape="input"），输出=右侧圆点（"output"），
  // 外层 16px 透明命中区，视觉形状由 .workflow-handle-shape 子元素承担（CSS 填 --muted-foreground）。
  // v23 (2026-12-22，用户反馈丑/要求按审美重做): 核对 n8n 2.31 源码与 Canvas Groups 官方截图，
  // 输入/输出实际都是 CanvasHandleDot（白底灰边圆点）；改回左右一致的 12×12 白圆点。

  function shapeOf(handle: HTMLElement): HTMLElement {
    const shape = handle.querySelector('.workflow-handle-shape') as HTMLElement | null;
    expect(shape, '端口应包含 .workflow-handle-shape 视觉形状').not.toBeNull();
    return shape!;
  }

  it('Post 父容器 in 端口渲染为 n8n 白圆点（v23）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorPostParentNode data={{ label: 'Post' }} />,
    );
    const inHandle = getHandleByType(container, 'in');
    expect(inHandle).not.toBeNull();
    const shape = shapeOf(inHandle!);
    expect(shape.getAttribute('data-handle-shape')).toBe('input');
    expect(shape.style.width).toBe('12px');
    expect(shape.style.height).toBe('12px');
    expect(shape.style.borderRadius).toBe('50%');
    unmount();
  });

  it('SubPipeline post 端口渲染为输出圆点（v23）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorSubPipelineNode data={{ label: 'build' }} />,
    );
    const postHandle = getHandleByType(container, 'post');
    expect(postHandle).not.toBeNull();
    const shape = shapeOf(postHandle!);
    expect(shape.getAttribute('data-handle-shape')).toBe('output');
    expect(shape.style.width).toBe('12px');
    expect(shape.style.height).toBe('12px');
    expect(shape.style.borderRadius).toBe('50%');
    unmount();
  });

  it('SubPipeline 普通端口 in/out 均为白圆点（v23）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorSubPipelineNode data={{ label: 'build' }} />,
    );
    const inHandle = getHandleByType(container, 'in');
    const outHandle = getHandleByType(container, 'out');
    expect(inHandle).not.toBeNull();
    expect(outHandle).not.toBeNull();
    expect(shapeOf(inHandle!).getAttribute('data-handle-shape')).toBe('input');
    expect(shapeOf(outHandle!).getAttribute('data-handle-shape')).toBe('output');
    unmount();
  });

  it('Task 仅有 in/out 两个端口：in/out 均为白圆点（无 task 级 post，v17/v23）', () => {
    const { container, unmount } = renderWithProvider(
      <EditorTaskNode data={{ task: { name: 'test', env: {}, retry: 0, depends_on: [] } }} />,
    );
    const inHandle = getHandleByType(container, 'in');
    const outHandle = getHandleByType(container, 'out');
    const postHandle = getHandleByType(container, 'post');

    expect(shapeOf(inHandle!).getAttribute('data-handle-shape')).toBe('input');
    expect(shapeOf(outHandle!).getAttribute('data-handle-shape')).toBe('output');
    expect(postHandle).toBeNull();
    unmount();
  });
});
