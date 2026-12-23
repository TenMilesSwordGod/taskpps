import type { Node } from '@xyflow/react';
import {
  WORKFLOW_CONTAINER_MIN,
  WORKFLOW_LAYOUT,
  WORKFLOW_NODE_SIZES,
  containerHeaderHeight,
} from './nodeMetrics';

/**
 * 子 task 拖拽时让 SubPipeline 分组边框实时贴合内容（v25 2026-12-23）
 *
 * 为什么需要：
 * - React Flow 的 parentId 只决定坐标参照，不会因为子节点被拖出而扩大父节点尺寸；
 *   旧实现里 SubPipeline 保持布局时的固定宽高，task 拖到边框外就视觉溢出，用户反馈
 *   「我拖动 node，边框应该跟着变动大小」。
 * - 本函数刻意保持纯函数：拖拽每秒会触发多次 onNodesChange，状态更新里只做纯计算，
 *   便于单测覆盖「右/下扩张、左/上扩张、向内收缩、最小尺寸」等边界。
 *
 * 行为约定（用户确认「实时贴合内容，可扩可缩」）：
 * - 容器边界 = 所有直接子节点的包围盒 + 标题栏 + 四周内边距；宽度/高度不低于最小尺寸。
 * - 节点拖到左边/上边之外时，容器原点跟着移动（边框向左/上扩张），同时补偿全部子节点的
 *   相对坐标，保证兄弟节点的绝对位置不变、不出现跳动。
 * - 只处理展开态的 editorSubPipeline；容器自身拖动、折叠态容器、Post 容器都不触碰。
 * - 只重算与本次变化节点直接相关的容器，避免拖动 A 分组时把 B 分组的手动缩放重置。
 */

interface Size {
  width: number;
  height: number;
}

/** 读取子节点尺寸：优先 React Flow 实测值（resize 后的真实尺寸），再回退显式 style 与类型默认值 */
function childSize(node: Node): Size {
  const measured = node.measured;
  if (measured?.width && measured?.height) {
    return { width: measured.width, height: measured.height };
  }
  const style = node.style as { width?: number | string; height?: number | string } | undefined;
  if (typeof style?.width === 'number' && typeof style?.height === 'number') {
    return { width: style.width, height: style.height };
  }
  return WORKFLOW_NODE_SIZES.task;
}

/**
 * 按内容重算受影响 SubPipeline 的边框。
 *
 * @param nodes 已应用本次位置/尺寸变化后的节点列表
 * @param changedIds 本次发生位置或尺寸变化的节点 id（拖动、键盘微调、NodeResizer 等）
 * @returns 新节点数组（不修改入参）；未受影响的节点保持原对象引用
 */
export function fitSubPipelineContainers<N extends Node>(
  nodes: N[],
  changedIds: Iterable<string>,
): N[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // 从变化节点反查父容器：只有直接父节点是展开态 SubPipeline 才需要重算。
  // 为什么用 Set：多选拖动时同一容器会被多个子节点命中，只计算一次避免重复位移。
  const containerIds = new Set<string>();
  for (const id of changedIds) {
    const node = byId.get(id);
    if (!node?.parentId) continue;
    const parent = byId.get(node.parentId);
    if (
      parent?.type === 'editorSubPipeline' &&
      (parent.data as { collapsed?: boolean } | undefined)?.collapsed !== true
    ) {
      containerIds.add(parent.id);
    }
  }
  if (containerIds.size === 0) return nodes;

  // 先做一次深拷贝映射表：同一帧多个容器（虽然当前规则禁止嵌套）更新时互不污染。
  const next = new Map(nodes.map((n) => [n.id, n]));
  for (const containerId of containerIds) {
    const container = next.get(containerId);
    if (!container) continue;
    const children = nodes.filter((n) => n.parentId === containerId);
    if (children.length === 0) continue;

    // 计算内容包围盒（子节点坐标是相对容器的）
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const child of children) {
      const { width, height } = childSize(child);
      minX = Math.min(minX, child.position.x);
      minY = Math.min(minY, child.position.y);
      maxX = Math.max(maxX, child.position.x + width);
      maxY = Math.max(maxY, child.position.y + height);
    }

    const padding = WORKFLOW_LAYOUT.padding;
    const header = containerHeaderHeight('editorSubPipeline');
    // 目标原点 = 内容左上角减去标题栏与内边距；这样向内拖动时容器会跟着收缩/回贴。
    const desiredX = container.position.x + (minX - padding);
    const desiredY = container.position.y + (minY - header - padding);
    const deltaX = desiredX - container.position.x;
    const deltaY = desiredY - container.position.y;
    const width = Math.max(
      WORKFLOW_CONTAINER_MIN.subPipeline.width,
      maxX - minX + padding * 2,
    );
    const height = Math.max(
      WORKFLOW_CONTAINER_MIN.subPipeline.height,
      maxY - minY + header + padding * 2,
    );

    next.set(containerId, {
      ...container,
      position: { x: desiredX, y: desiredY },
      style: { ...((container.style as object) ?? {}), width, height },
    } as N);

    // 容器整体位移后，子节点的相对坐标要反向补偿，才能保持它们在画布上的绝对位置：
    // 否则拖左边界时所有 task 会跟着容器一起向左跳。
    if (deltaX !== 0 || deltaY !== 0) {
      for (const child of children) {
        const latest = next.get(child.id) ?? child;
        next.set(child.id, {
          ...latest,
          position: {
            x: latest.position.x - deltaX,
            y: latest.position.y - deltaY,
          },
        } as N);
      }
    }
  }

  // 保持原数组顺序；只替换实际变化的节点，未命中容器时引用不变，避免无谓重渲染。
  let changed = false;
  const result = nodes.map((n) => {
    const updated = next.get(n.id);
    if (updated && updated !== n) {
      changed = true;
      return updated;
    }
    return n;
  });
  return changed ? result : nodes;
}
