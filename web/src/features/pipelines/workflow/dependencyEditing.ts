import type { Edge, Node } from '@xyflow/react';
import type { EditorEdgeData, EditorNodeData } from './yamlToNodes';
import { WORKFLOW_EDGE, workflowArrow } from './nodeMetrics';

/**
 * 属性弹窗内的依赖编辑纯逻辑（2026-12-23，用户确认弹窗上下游可增删依赖）。
 *
 * 为什么拆成纯函数：依赖关系同时存在画布边（React Flow）与任务 YAML depends_on 两处，
 * 增删、防环、重新推导 depends_on 都需要在提交前计算；集中在这里便于单测覆盖，
 * PropertyPanel 只负责把结果接进表单/画布，不直接操作图数据细节。
 */

export type DependencyDirection = 'upstream' | 'downstream';

export interface DependencyItem {
  id: string;
  label: string;
}

/** 仅任务与子流水线容器支持依赖编辑；START/END/POST/Pipeline 保持只读展示 */
export function isDependencyEditableNode(node: Node<EditorNodeData> | null | undefined): boolean {
  return node?.type === 'editorTask' || node?.type === 'editorSubPipeline';
}

/** 节点在依赖列表里的可读名称（与旧 NDV 文案保持一致） */
export function dependencyNodeLabel(node: Node<EditorNodeData>): string {
  if (node.type === 'editorStartEnd') {
    return node.data?.variant === 'end' ? '结束节点' : '开始节点';
  }
  if (node.type === 'editorPipeline') return node.data?.label || '流水线';
  return node.data?.task?.name || node.data?.label || node.id;
}

/**
 * 是否是真实依赖边。
 * 注意：implicit 边是 execution_strategy 顺序执行的视觉补充、display 边是 START/END 的展示骨架、
 * post_routing 是 Post 容器路由，它们都不是 YAML depends_on；不纳入可编辑依赖，否则删除后不可持久化。
 */
export function isDependencyEdge(edge: Edge<EditorEdgeData>): boolean {
  const edgeType = edge.data?.edgeType;
  if (edgeType) return edgeType === 'explicit' || edgeType === 'cross_container';
  // 测试/历史手绘边可能没有 data.edgeType，排除显式 display 类型后按依赖处理
  return edge.type !== 'display';
}

/** 同容器任务（含根级未分组任务）或同级 SubPipeline 容器可作为依赖候选 */
export function getDependencyCandidates(
  selectedNode: Node<EditorNodeData>,
  nodes: Node<EditorNodeData>[],
): Node<EditorNodeData>[] {
  if (selectedNode.type === 'editorTask') {
    const parentId = selectedNode.parentId ?? null;
    return nodes.filter(
      (node) =>
        node.type === 'editorTask' &&
        node.id !== selectedNode.id &&
        (node.parentId ?? null) === parentId,
    );
  }
  if (selectedNode.type === 'editorSubPipeline') {
    return nodes.filter((node) => node.type === 'editorSubPipeline' && node.id !== selectedNode.id);
  }
  return [];
}

function isSameContainerTask(
  source: Node<EditorNodeData>,
  target: Node<EditorNodeData>,
): boolean {
  return (
    source.type === 'editorTask' &&
    target.type === 'editorTask' &&
    (source.parentId ?? null) === (target.parentId ?? null)
  );
}

/**
 * 两个节点之间是否已存在依赖（边或 depends_on 兜底）。
 * 为什么同时看 depends_on：YAML 已声明依赖但画布边尚未生成时，属性面板仍需展示上游。
 */
export function dependencyExists(
  source: Node<EditorNodeData>,
  target: Node<EditorNodeData>,
  edges: Edge<EditorEdgeData>[],
): boolean {
  if (edges.some((edge) => edge.source === source.id && edge.target === target.id && isDependencyEdge(edge))) {
    return true;
  }
  if (!isSameContainerTask(source, target)) return false;
  const sourceName = source.data?.task?.name;
  if (!sourceName) return false;
  return (target.data?.task?.depends_on ?? []).includes(sourceName);
}

/** 构建依赖邻接表（含 edges 与任务 depends_on 的兜底边），用于判断新增依赖是否会成环 */
export function buildDependencyAdjacency(
  nodes: Node<EditorNodeData>[],
  edges: Edge<EditorEdgeData>[],
): Map<string, Set<string>> {
  const adjacency = new Map<string, Set<string>>();
  const addEdge = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    let next = adjacency.get(sourceId);
    if (!next) {
      next = new Set<string>();
      adjacency.set(sourceId, next);
    }
    next.add(targetId);
  };

  for (const edge of edges) {
    if (isDependencyEdge(edge)) addEdge(edge.source, edge.target);
  }

  const taskByParentAndName = new Map<string, Node<EditorNodeData>>();
  for (const node of nodes) {
    if (node.type !== 'editorTask') continue;
    const name = node.data?.task?.name;
    if (!name) continue;
    taskByParentAndName.set(`${node.parentId ?? ''}\u0000${name}`, node);
  }
  for (const node of nodes) {
    if (node.type !== 'editorTask') continue;
    for (const dep of node.data?.task?.depends_on ?? []) {
      const source = taskByParentAndName.get(`${node.parentId ?? ''}\u0000${dep}`);
      if (source) addEdge(source.id, node.id);
    }
  }

  return adjacency;
}

/** 判断新增 source→target 边后是否形成环（target 已能到达 source 即成环） */
export function wouldCreateCycle(
  sourceId: string,
  targetId: string,
  nodes: Node<EditorNodeData>[],
  edges: Edge<EditorEdgeData>[],
): boolean {
  if (sourceId === targetId) return true;
  const adjacency = buildDependencyAdjacency(nodes, edges);
  const visited = new Set<string>();
  const stack = [targetId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === sourceId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adjacency.get(current) ?? []) {
      if (!visited.has(next)) stack.push(next);
    }
  }
  return false;
}

/**
 * 为两节点创建显式依赖边。
 * 为什么任务边沿用 yamlToNodes 的 edge id 约定、容器边保留 out/in handle：
 * 保存时 nodesToYaml 依赖 source/target 节点身份而非 id 本身，但稳定 id 便于去重与调试。
 */
export function createDependencyEdge(
  source: Node<EditorNodeData>,
  target: Node<EditorNodeData>,
  edges: Edge<EditorEdgeData>[],
): Edge<EditorEdgeData> | null {
  if (source.type === 'editorTask' && target.type === 'editorTask') {
    if ((source.parentId ?? null) !== (target.parentId ?? null)) return null;
    const sourceTask = source.data?.task?.name;
    const targetTask = target.data?.task?.name;
    if (!sourceTask || !targetTask) return null;
    const subName = source.data?.subpipelineName ?? target.data?.subpipelineName ?? '';
    const baseId = `__edge__${subName}.${sourceTask}_to_${subName}.${targetTask}`;
    let id = baseId;
    let suffix = 2;
    while (edges.some((edge) => edge.id === id)) {
      id = `${baseId}__${suffix}`;
      suffix += 1;
    }
    return {
      id,
      source: source.id,
      target: target.id,
      type: 'default',
      markerEnd: workflowArrow('var(--edge)'),
      style: { stroke: 'var(--edge)', strokeWidth: WORKFLOW_EDGE.strokeWidth },
      data: {
        edgeType: 'explicit',
        subpipelineName: subName,
        sourceTask,
        targetTask,
        explicit: true,
        implicit: false,
      },
    };
  }

  if (source.type === 'editorSubPipeline' && target.type === 'editorSubPipeline') {
    const sourceName = source.data?.label ?? '';
    const targetName = target.data?.label ?? '';
    if (!sourceName || !targetName) return null;
    const baseId = `__edge__cross_pipeline_${sourceName}_${targetName}`;
    let id = baseId;
    let suffix = 2;
    while (edges.some((edge) => edge.id === id)) {
      id = `${baseId}__${suffix}`;
      suffix += 1;
    }
    return {
      id,
      source: source.id,
      sourceHandle: 'out',
      target: target.id,
      targetHandle: 'in',
      type: 'default',
      markerEnd: workflowArrow('var(--edge)'),
      style: { stroke: 'var(--edge)', strokeWidth: WORKFLOW_EDGE.strokeWidth },
      data: {
        edgeType: 'cross_container',
        explicit: true,
        implicit: false,
      },
    };
  }

  return null;
}

/** 移除 source→target 的依赖边（只移除真实依赖边，不动 display/post_routing/implicit） */
export function removeDependencyEdges(
  edges: Edge<EditorEdgeData>[],
  sourceId: string,
  targetId: string,
): Edge<EditorEdgeData>[] {
  return edges.filter(
    (edge) =>
      !(edge.source === sourceId && edge.target === targetId && isDependencyEdge(edge)),
  );
}

/**
 * 按当前显式依赖边重新推导指定任务节点的 depends_on。
 * 为什么只更新受影响节点：其余节点保留原始 depends_on 兜底（画布未连线场景），
 * 避免一次编辑把未触及任务的 YAML 依赖静默清空。
 */
export function recomputeTaskDependsOn(
  nodes: Node<EditorNodeData>[],
  edges: Edge<EditorEdgeData>[],
  targetNodeIds: Set<string>,
): Node<EditorNodeData>[] {
  if (targetNodeIds.size === 0) return nodes;
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  return nodes.map((node) => {
    if (!targetNodeIds.has(node.id) || node.type !== 'editorTask') return node;
    const task = node.data?.task;
    if (!task) return node;
    const names: string[] = [];
    for (const edge of edges) {
      if (!isDependencyEdge(edge) || edge.target !== node.id) continue;
      const source = nodeById.get(edge.source);
      if (!source || !isSameContainerTask(source, node)) continue;
      const sourceName = source.data?.task?.name;
      if (sourceName && sourceName !== task.name && !names.includes(sourceName)) {
        names.push(sourceName);
      }
    }
    return {
      ...node,
      data: {
        ...node.data,
        task: { ...task, depends_on: names },
      },
    };
  });
}
