/**
 * 只读模式下允许回写的节点变化（v9 2026-12）
 *
 * 为什么需要这个过滤：
 * - 查看模式（readOnly）不允许拖拽/增删/连线，所以历史上 `handleNodesChange` 直接 return；
 * - 但 React Flow 初始化节点后必须通过 `dimensions` 变化把 DOM 实测宽高写回 node.measured，
 *   MiniMap 的选择器 `nodeHasDimensions` 依赖这个字段——被丢掉的后果是查看模式
 *   `.react-flow__minimap-node` 数量为 0（截图里浅/深色都像一块白色空板的根因之一）；
 * - 因此只读模式只放行被动变化（dimensions / select），不触发 dirty，也不改变编辑契约。
 */
export function pickReadOnlyNodeChanges<T extends { type: string }>(changes: T[]): T[] {
  return changes.filter((change) => change.type === 'dimensions' || change.type === 'select');
}
