import { describe, it, expect } from 'vitest';
import { findDropParentContext, validateDrop } from '../validateDrop';
import type { Node } from '@xyflow/react';
import type { EditorNodeData } from '../yamlToNodes';

/**
 * Bug #42 历史回归（v15 语义已更新）：
 * v2~v12 曾把 editorTask 当作 Task 容器（原子节点嵌套其内）。
 * v13 起画布改为 n8n 式单瓦片 Task，本文件改为断言新语义：
 * Task 范围内的落点继续归入外层 SubPipeline（或 canvas-root），原子卡片与其同级。
 */

function makeTaskNode(overrides: Partial<Node<EditorNodeData>> = {}): Node<EditorNodeData> {
  return {
    id: 'task1',
    type: 'editorTask',
    position: { x: 100, y: 100 },
    width: 260,
    height: 120,
    data: { label: 'myTask' },
    ...overrides,
  } as Node<EditorNodeData>;
}

describe('Bug#42 (v15): Task 不再是拖放父容器', () => {
  it('根级 Task 内部落点应返回 canvas-root（无外层容器）', () => {
    const nodes: Node<EditorNodeData>[] = [
      makeTaskNode({ id: 't1', position: { x: 0, y: 0 }, width: 200, height: 80 }),
    ];
    // 落点在 Task 内部 (50, 40)
    const result = findDropParentContext({ x: 50, y: 40 }, nodes);

    expect(result.context).toBe('canvas-root');
    expect(result.parentId).toBeUndefined();
  });

  it('SubPipeline 内嵌 Task 时落点应归入外层 SubPipeline', () => {
    const sp: Node<EditorNodeData> = {
      id: 'sp1',
      type: 'editorSubPipeline',
      position: { x: 0, y: 0 },
      width: 500,
      height: 400,
      data: { label: 'sub' },
    };
    // Task 作为 SubPipeline 的子节点，position 相对父节点
    // 相对 (50,50) => 绝对 (50, 50)；尺寸 200x80 => 绝对范围 (50~250, 50~130)
    const task: Node<EditorNodeData> = {
      id: 't1',
      type: 'editorTask',
      parentId: 'sp1',
      position: { x: 50, y: 50 },
      width: 200,
      height: 80,
      data: { label: 'myTask' },
    };
    const nodes = [sp, task];

    // 绝对落点 (100, 80) 在 Task 绝对范围 (50~250, 50~130) 内
    const result = findDropParentContext({ x: 100, y: 80 }, nodes);

    expect(result.context).toBe('subpipeline');
    expect(result.parentId).toBe('sp1');
  });

  it('原子节点落入 Task 区域时 validateDrop 应通过（归属外层容器）', () => {
    const nodes: Node<EditorNodeData>[] = [
      makeTaskNode({ id: 't1', position: { x: 0, y: 0 }, width: 200, height: 80 }),
    ];
    const ctx = findDropParentContext({ x: 50, y: 40 }, nodes);

    // v15: 原子卡片允许直接落入 SubPipeline/canvas-root
    const error = validateDrop('task_atomic_cmd', ctx.context, nodes);
    expect(error).toBeNull();
  });
});
