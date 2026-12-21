/**
 * Bug #48 测试 — 编辑模式和查看模式渲染一致
 *
 * 原始表现：
 *   WorkflowEditor 的 readOnly prop 只禁用交互（拖拽/连线/右键菜单），
 *   但节点视觉渲染不受影响——端口(Handle)、虚线边框、NodeResizer 等编辑态
 *   元素依然可见，与查看模式的简洁渲染不一致。
 *
 * v2 (2026-07) 契约更新：
 *   压力测试发现"只读模式不渲染 Handle"会让 React Flow 失去边锚点，
 *   导致查看模式所有连线消失。因此 Handle 必须保留但透明（isConnectable=false），
 *   本测试改为断言"存在且透明"。
 */

import { describe, it, expect } from 'vitest';
import { waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import WorkflowEditor from '../WorkflowEditor';

describe('Bug #48 — 编辑模式和查看模式渲染一致', () => {
  it('readOnly=true 模式保留 Handle（透明不可连接），保证连线可见', async () => {
    const { container } = renderWithProviders(
      <WorkflowEditor
        pipeline={{
          name: 'bug48',
          pipelines: [{
            name: 'build',
            depends_on: [],
            tasks: [{ name: 'compile', command: 'echo', env: {}, retry: 0, depends_on: [] }],
          }],
        }}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        readOnly={true}
      />,
    );

    // 等待 ReactFlow 渲染完毕
    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeTruthy();
    });

    // v2 (2026-07): Handle 必须存在（边锚点），但视觉透明
    const handles = container.querySelectorAll('[data-handleid]');
    expect(handles.length).toBeGreaterThan(0);
    for (const h of Array.from(handles)) {
      expect((h as HTMLElement).style.opacity).toBe('0');
    }
  });

  it('readOnly=true 时节点标记为只读，且不再使用虚线边框', async () => {
    const { container } = renderWithProviders(
      <WorkflowEditor
        pipeline={{
          name: 'bug48',
          pipelines: [{
            name: 'build',
            depends_on: [],
            tasks: [{ name: 'compile', command: 'echo', env: {}, retry: 0, depends_on: [] }],
          }],
        }}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        readOnly={true}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow__node')).toBeTruthy();
    });

    // v9 (2026-12): 视觉重设计移除彩色虚线边框；只读状态统一由 data-readonly 表达。
    // v10 (2026-12): 组框使用中性细虚线（Railway 分组框语法），卡片使用中性实线；
    // 因此这里只断言只读标记与「无红绿语义描边」，不再要求所有节点都是实线。
    const frames = container.querySelectorAll('.react-flow__node [data-node-kind]');
    expect(frames.length).toBeGreaterThan(0);
    frames.forEach((frame) => {
      expect(frame.getAttribute('data-readonly')).toBe('true');
      expect(frame.className).not.toContain('border-info');
      expect(frame.className).not.toContain('border-success');
      expect(frame.className).not.toContain('border-destructive');
    });
  });

  it('RED: readOnly=false（编辑模式）端口正常渲染', async () => {
    const { container } = renderWithProviders(
      <WorkflowEditor
        pipeline={{
          name: 'bug48',
          pipelines: [{
            name: 'build',
            depends_on: [],
            tasks: [{ name: 'compile', command: 'echo', env: {}, retry: 0, depends_on: [] }],
          }],
        }}
        selectedNodeId={null}
        onNodeSelect={() => {}}
        readOnly={false}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('.react-flow')).toBeTruthy();
    });

    // 编辑模式下端口应正常渲染
    const handles = container.querySelectorAll('[data-handleid]');
    expect(handles.length).toBeGreaterThan(0);
  });
});
