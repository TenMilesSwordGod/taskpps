import type { Node } from '@xyflow/react';
import type { EditorNodeData } from './yamlToNodes';
import { WORKFLOW_NODE_SIZES } from './nodeMetrics';

/**
 * 容器折叠/展开工具
 *
 * v1 (2026-07): 从 WorkflowEditor / EditorSubPipelineNode 两处重复逻辑中提取。
 * 修复两个压测暴露的问题：
 *   1. 折叠后子节点仍在渲染并溢出紧凑容器 → 折叠时隐藏全部后代节点
 *   2. 展开时 style 已被折叠尺寸覆盖，容器恢复不了原尺寸 → 折叠前把原 style
 *      存入 data.__expandedStyle，展开时恢复
 * 布局侧配合：layoutGraph 对 collapsed 容器不递归布局内部，保持折叠尺寸，
 * 避免点击"布局"把折叠容器撑开。
 */

/** 折叠态紧凑尺寸（v9 2026-12: 140→220 宽，容纳图标/名称/任务摘要/展开按钮） */
export const COLLAPSED_SIZE = WORKFLOW_NODE_SIZES.collapsed;

/** 沿 parentId 链判断 node 是否为 containerId 的后代 */
function isDescendantOf<N extends Node>(
  node: N,
  containerId: string,
  nodeMap: Map<string, N>,
): boolean {
  let cur = node.parentId ? nodeMap.get(node.parentId) : undefined;
  while (cur) {
    if (cur.id === containerId) return true;
    cur = cur.parentId ? nodeMap.get(cur.parentId) : undefined;
  }
  return false;
}

/**
 * 折叠/展开容器，返回新的节点数组（不修改输入）。
 *
 * @param collapse true=折叠，false=展开
 */
export function applyCollapse<N extends Node>(
  nodes: N[],
  containerId: string,
  collapse: boolean,
): N[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  // v9 (2026-12): 折叠时把后代任务数写入 data.childrenCount，折叠卡片才能显示真实摘要
  // （旧实现只读 data.childrenCount，但 yamlToNodes 从不写入，真实流水线折叠后永远没有计数）。
  // 为什么不用节点组件里数：折叠后后代已 hidden，组件侧拿不到稳定子树；在折叠动作发生时一次性计算最可靠。
  const descendantTaskCount = collapse
    ? nodes.filter(
        (n) =>
          isDescendantOf(n, containerId, nodeMap) &&
          (n.type === 'editorTask' || n.type === 'editorPostChild'),
      ).length
    : 0;
  return nodes.map((n) => {
    if (n.id === containerId) {
      const data = { ...(n.data as Record<string, unknown> | undefined) };
      const expandedStyle = (data.__expandedStyle as object | undefined) ?? n.style;
      if (collapse) {
        // 保存折叠前尺寸，供展开恢复
        data.__expandedStyle = n.style;
        data.collapsed = true;
        if (descendantTaskCount > 0) data.childrenCount = descendantTaskCount;
        else delete data.childrenCount;
        // 旧 data 里可能来自测试的占位计数不再可信，统一清理
        delete data.atomicCount;
      } else {
        delete data.__expandedStyle;
        data.collapsed = false;
        delete data.childrenCount;
        delete data.atomicCount;
      }
      return {
        ...n,
        data,
        style: collapse ? { ...((n.style as object) ?? {}), ...COLLAPSED_SIZE } : expandedStyle,
      } as N;
    }
    if (isDescendantOf(n, containerId, nodeMap)) {
      return { ...n, hidden: collapse };
    }
    return n;
  });
}

/** 读取节点当前的折叠状态 */
export function isCollapsed(node: Node<EditorNodeData> | undefined): boolean {
  return node?.data?.collapsed === true;
}
