import { describe, it, expect } from 'vitest';
import type { Node } from '@xyflow/react';
import { fitSubPipelineContainers } from '../containerAutoFit';
import { WORKFLOW_LAYOUT } from '../nodeMetrics';
import { yamlToNodes } from '../yamlToNodes';
import { layoutGraph } from '../layoutGraph';
import type { PipelineDetail } from '@/types';

/**
 * SubPipeline 分组边框随子 task 拖拽实时贴合内容的回归测试。
 *
 * 为什么测纯函数：拖拽每一帧都会触发 onNodesChange，边界计算若混在组件状态里很难验证；
 * 这里固定「内容包围盒 + 标题栏 + 内边距」契约，避免后续布局常量调整时分组边框再次错位。
 * 期望行为（用户确认）：实时贴合内容，可扩可缩，且拖动左/上越界时通过移动容器原点保持
 * 兄弟节点的绝对位置不变（视觉上只有边框在伸缩，节点不会跳）。
 */

const HEADER = WORKFLOW_LAYOUT.headerHeight;
const PAD = WORKFLOW_LAYOUT.padding;

function node(partial: Partial<Node> & { id: string; type: string }): Node {
  return {
    position: { x: 0, y: 0 },
    data: {},
    ...partial,
  } as Node;
}

function baseGraph() {
  const container = node({
    id: 'sub',
    type: 'editorSubPipeline',
    parentId: '__pipeline__',
    position: { x: 100, y: 50 },
    style: { width: 288, height: 240 },
  });
  const childA = node({
    id: 'a',
    type: 'editorTask',
    parentId: 'sub',
    position: { x: PAD, y: HEADER + PAD },
    style: { width: 96, height: 160 },
  });
  const childB = node({
    id: 'b',
    type: 'editorTask',
    parentId: 'sub',
    position: { x: PAD + 96 + 52, y: HEADER + PAD },
    style: { width: 96, height: 160 },
  });
  return { nodes: [container, childA, childB], container, childA, childB };
}

describe('SubPipeline 边框随 task 拖拽自动贴合', () => {
  it('拖出右边框时容器宽度实时扩大，左/上边与节点相对位置不变', () => {
    const { nodes } = baseGraph();
    // 把 B 往右拖 180（超出原 288 宽度）
    const moved = nodes.map((n) =>
      n.id === 'b' ? { ...n, position: { x: n.position.x + 180, y: n.position.y } } : n,
    );
    const next = fitSubPipelineContainers(moved, ['b']);
    const sub = next.find((n) => n.id === 'sub')!;
    const b = next.find((n) => n.id === 'b')!;
    // 内容包围盒：x 从 PAD 到 (350+96)，宽 424 + 两侧 PAD
    expect(sub.position).toEqual({ x: 100, y: 50 });
    expect(sub.style).toMatchObject({ width: 424 + PAD * 2, height: 240 });
    expect(b.position).toEqual({ x: 350, y: HEADER + PAD });
  });

  it('拖出左边框时容器左移扩大，并把兄弟节点的相对坐标补偿回原绝对位置', () => {
    const { nodes } = baseGraph();
    // 把 A 往左拖到 -100（超出容器左边缘）
    const moved = nodes.map((n) =>
      n.id === 'a' ? { ...n, position: { x: -100, y: n.position.y } } : n,
    );
    const next = fitSubPipelineContainers(moved, ['a']);
    const sub = next.find((n) => n.id === 'sub')!;
    const a = next.find((n) => n.id === 'a')!;
    const b = next.find((n) => n.id === 'b')!;
    // 父容器左移到 -22（=100 + (-100 - PAD)），A 重新贴在 PAD，B 相对坐标 +122 保持绝对位置
    expect(sub.position.x).toBe(-22);
    expect(sub.position.y).toBe(50);
    expect(sub.style).toMatchObject({ width: 366 + PAD * 2, height: 240 });
    expect(a.position).toEqual({ x: PAD, y: HEADER + PAD });
    expect(b.position).toEqual({ x: PAD + 96 + 52 + 122, y: HEADER + PAD });
    // 绝对坐标：A 仍在原父容器 100 + (-100)=0；B 仍在 100 + 170=270
    expect(sub.position.x + a.position.x).toBe(0);
    expect(sub.position.x + b.position.x).toBe(270);
  });

  it('节点拖回内侧时边框收缩到内容大小（保留最小宽高）', () => {
    const { nodes } = baseGraph();
    // 初始容器被手动拉大到 600×400；把 B 往左拖近 A
    const moved = nodes.map((n) => {
      if (n.id === 'sub') return { ...n, style: { width: 600, height: 400 } };
      if (n.id === 'b') return { ...n, position: { x: PAD + 96 + 52 - 50, y: n.position.y } };
      return n;
    });
    const next = fitSubPipelineContainers(moved, ['b']);
    const sub = next.find((n) => n.id === 'sub')!;
    expect(sub.position).toEqual({ x: 100, y: 50 });
    expect(sub.style).toMatchObject({ width: (PAD + 96 + 2 + 96 - PAD) + PAD * 2, height: 240 });
  });

  it('单节点拖到右侧时容器整体跟随但宽度不低于最小宽度', () => {
    const single = [
      node({
        id: 'sub',
        type: 'editorSubPipeline',
        parentId: '__pipeline__',
        position: { x: 100, y: 50 },
        style: { width: 220, height: 240 },
      }),
      node({
        id: 'only',
        type: 'editorTask',
        parentId: 'sub',
        position: { x: PAD + 60, y: HEADER + PAD },
        style: { width: 96, height: 160 },
      }),
    ];
    const next = fitSubPipelineContainers(single, ['only']);
    const sub = next.find((n) => n.id === 'sub')!;
    const only = next.find((n) => n.id === 'only')!;
    // 容器左边缘跟随节点：x = 100 + (82 - 22) = 160；宽度取最小 220
    expect(sub.position).toEqual({ x: 160, y: 50 });
    expect(sub.style).toMatchObject({ width: 220, height: 240 });
    expect(only.position.x).toBe(PAD);
  });

  it('折叠态的 SubPipeline 不因隐藏子节点拖拽而被重算尺寸', () => {
    const { nodes } = baseGraph();
    const collapsed = nodes.map((n) =>
      n.id === 'sub' ? { ...n, data: { collapsed: true }, style: { width: 220, height: 48 } } : n,
    );
    const next = fitSubPipelineContainers(collapsed, ['b']);
    expect(next.find((n) => n.id === 'sub')!.style).toEqual({ width: 220, height: 48 });
  });

  it('容器自身被拖动、或父容器不是 SubPipeline 时不做贴合', () => {
    const { nodes } = baseGraph();
    const moved = nodes.map((n) =>
      n.id === 'sub' ? { ...n, position: { x: 180, y: 90 } } : n,
    );
    const next = fitSubPipelineContainers(moved, ['sub']);
    expect(next.find((n) => n.id === 'sub')!.style).toEqual({ width: 288, height: 240 });
    expect(next.find((n) => n.id === 'b')!.position).toEqual({ x: PAD + 96 + 52, y: HEADER + PAD });
  });

  it('子节点尺寸变化（resize）时也按 measured 尺寸重新贴合', () => {
    const { nodes } = baseGraph();
    const resized = nodes.map((n) =>
      n.id === 'b'
        ? { ...n, measured: { width: 200, height: 160 }, width: 200, height: 160 }
        : n,
    );
    const next = fitSubPipelineContainers(resized, ['b']);
    const sub = next.find((n) => n.id === 'sub')!;
    // B 右边界 = 170 + 200 = 370，内容宽 348 + 两侧 PAD
    expect(sub.style).toMatchObject({ width: 348 + PAD * 2, height: 240 });
  });
});

describe('向左拖出边框后再点自动布局', () => {
  it('自动布局从头按结构排版，不保留拖拽位置/临时尺寸，不与其它分组交织', () => {
    const pipeline: PipelineDetail = {
      name: 'autofit-then-layout',
      pipelines: [
        {
          name: 'Sync Automation code',
          depends_on: [],
          tasks: [
            { name: 'sync code', command: 'ls', env: {}, retry: 0, depends_on: [] },
            { name: 'list files', command: 'ls', env: {}, retry: 0, depends_on: [] },
          ],
        },
        {
          name: 'Automation Weekly Tests',
          depends_on: [],
          tasks: [
            { name: 'AOSP', command: 'echo a', env: {}, retry: 0, depends_on: [] },
            { name: 'Graphics', command: 'echo g', env: {}, retry: 0, depends_on: [] },
          ],
        },
      ],
    };
    const graph = yamlToNodes(pipeline);
    const targetId = '__task__Automation Weekly Tests.AOSP';
    const containerId = '__pipeline__Automation Weekly Tests';
    const original = graph.nodes.find((n) => n.id === containerId)!;
    // 模拟用户把 AOSP 拖到容器左边界之外（容器原点会被 fit 左移）
    const dragged = graph.nodes.map((n) =>
      n.id === targetId ? { ...n, position: { x: -200, y: n.position.y } } : n,
    );
    const fitted = fitSubPipelineContainers(dragged, [targetId]);
    const fittedContainer = fitted.find((n) => n.id === containerId)!;
    expect(fittedContainer.position.x).toBeLessThan(original.position.x);

    const relaid = layoutGraph(fitted, graph.edges);
    const baseline = layoutGraph(graph.nodes, graph.edges);
    const strip = (nodes: typeof relaid) =>
      nodes
        .map((n) => ({ id: n.id, position: n.position, style: n.style }))
        .sort((a, b) => a.id.localeCompare(b.id));
    // 自动布局必须还原到未拖拽前的干净排版（位置、分组尺寸都由结构重算）
    expect(strip(relaid)).toEqual(strip(baseline));

    // 两个分组的外接矩形不能相交（无交织/重叠）
    const boxes = relaid
      .filter((n) => n.type === 'editorSubPipeline')
      .map((n) => {
        const style = n.style as { width: number; height: number };
        return { x: n.position.x, y: n.position.y, w: style.width, h: style.height };
      });
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
        expect(overlap).toBe(false);
      }
    }
  });
});
