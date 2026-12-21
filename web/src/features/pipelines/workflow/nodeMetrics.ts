/**
 * 工作流节点尺寸与布局间距的单一事实来源（v9 2026-12）
 *
 * 为什么集中定义：
 * - 历史实现把 180×56、header 32、padding 24 等数字同时写在 yamlToNodes / layoutGraph / 节点组件里，
 *   视觉改版时三处漂移，直接导致节点内容溢出或容器包裹不住（截图里的 when 徽章溢出即为此类）。
 * - 重设计后画布节点更宽（320px）、更高（60px，含 when 82px），同时压缩容器与层间距，
 *   让 1440×900 首屏 fitView 后仍保持可读字号；这些数字必须由布局、反序列化与组件共同引用。
 * - 这里的尺寸是「画布坐标系」像素，fitView 缩放后才是屏幕像素。
 */
export const WORKFLOW_NODE_SIZES = {
  // v10 (2026-12): 参考 Railway deployment canvas / GitHub Actions graph 收敛为真实开发者工具尺寸：
  // 平直卡片 280×50（含 when 68）、8px 圆角；配合紧凑间距（header 30 / padding 8 / rank 14），
  // 典型 3 组流程总高约 666，在 1440×900 画布高度 ≥704 时 fitView 可达 1.0 倍，
  // 标题 13px、命令 12px 按原尺寸渲染（W1 可读下限）；1280×800 下约 0.9 倍 + 可平移。
  task: { width: 280, height: 50, withWhenHeight: 68 },
  postChild: { width: 280, height: 50 },
  startEnd: { width: 72, height: 24 },
  postParent: { width: 280, height: 140 },
  subPipeline: { width: 320, height: 140 },
  pipeline: { width: 640, height: 360 },
  /** 折叠态容器：需要容纳图标 + 名称 + 任务计数 + 展开按钮 */
  collapsed: { width: 260, height: 40 },
} as const;

export const WORKFLOW_LAYOUT = {
  /** 容器内侧留白（左/右/底） */
  padding: 8,
  /** 容器标题栏高度：与节点组件 h-[30px] 对齐，子节点从 header + padding 开始 */
  headerHeight: 30,
  /** 同层节点水平间距 */
  nodeSep: 14,
  /** 层与层之间的垂直间距 */
  rankSep: 14,
  /** 无连线孤立节点的堆叠间距 */
  isolatedGap: 8,
} as const;

/**
 * 任务节点高度随 when 条件行变化。
 * 为什么不做固定高度：旧实现固定 56px 把 when 徽章挤出卡片边界；
 * 让高度随内容走，既保住 when 的完整可读，又不让无 when 的卡片虚高。
 */
export function taskNodeHeight(hasWhen: boolean): number {
  return hasWhen ? WORKFLOW_NODE_SIZES.task.withWhenHeight : WORKFLOW_NODE_SIZES.task.height;
}
