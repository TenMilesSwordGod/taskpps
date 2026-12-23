import { MarkerType } from '@xyflow/react';

/**
 * 工作流节点尺寸与布局间距的单一事实来源（v9 2026-12）
 *
 * 为什么集中定义：
 * - 历史实现把 180×56、header 32、padding 24 等数字同时写在 yamlToNodes / layoutGraph / 节点组件里，
 *   视觉改版时三处漂移，直接导致节点内容溢出或容器包裹不住（截图里的 when 徽章溢出即为此类）。
 * - 重设计后画布节点更宽（320px）、更高（60px，含 when 82px），同时压缩容器与层间距，
 *   让 1440×900 首屏 fitView 后仍保持可读字号；这些数字必须由布局、反序列化与组件共同引用。
 * - 这里的尺寸是「画布坐标系」像素，fitView 缩放后才是屏幕像素。
 *
 * v13 (2026-12-21，第六轮 n8n 式画布)：节点从「280×50 文本卡片」改为 n8n 式「图标瓦片 + 下方标签」，
 * 布局改为 LTR。为什么尺寸缩到 116 宽：瓦片 80px 居中后两侧留 18px 给名称/摘要省略；
 * 6 列任务 + 3 个分组容器 + START/END 在 1440×900 画布内 fitView 后仍可保持 ~0.9 倍可读缩放。
 */
export const WORKFLOW_NODE_SIZES = {
  // v13 (2026-12-21): 图标瓦片节点（80px 瓦片 + 8px 间距 + 14px 名称 + 12px 摘要）
  // v14 (2026-12-21，用户反馈连线/箭头): 节点盒宽从 116 收回为 80（等于瓦片宽度），
  // 让 Handle 正对瓦片左右边缘；标签用 116px 溢出容器居中显示（n8n 同样让标签比瓦片宽）。
  // v18 (2026-12-22，用户反馈节点显示太拥挤): 节点盒宽 80→104（瓦片 104×80 宽瓦片），
  // 标签宽 116→140；两者仍保持 (140-104)/2=18 的溢出，与容器 padding 对齐。
  // 高度 128 与 Handle 垂直中心 44 不变，连线可见长度/箭头位置不受影响。
  // v21 (2026-12-22，用户反馈组件丑、要求直接对齐 n8n): 改为 n8n 默认节点规格：
  // 96×96 方形卡片 + 8px 小圆角 + 大图标（40px）+ 卡片下方 2 行名称（line-clamp-2）
  // 与 1 行摘要。节点盒 96×160 为「卡片 96 + 标签区 64」预留高度（布局不重叠），
  // 卡片顶部 0、Handle 垂直中心 48；标签宽 140 仍溢出 22px，容器 padding 同步 18→22。
  task: { width: 96, height: 160, withWhenHeight: 160 },
  postChild: { width: 96, height: 160 },
  // v13: START/END 从整行胶囊改为 64px 圆角瓦片 + 下方标签
  // v14: 节点盒宽同样收回为瓦片宽 64，Handle 与瓦片边缘对齐
  // v21: 对齐 n8n 默认节点 96×96 卡片（START 用 trigger 左圆角 36/右 8），下方标签预留高度 128
  startEnd: { width: 96, height: 128 },
  postParent: { width: 280, height: 140 },
  subPipeline: { width: 300, height: 140 },
  pipeline: { width: 800, height: 400 },
  /** 折叠态容器：需要容纳图标 + 名称 + 任务计数 + 展开按钮 */
  collapsed: { width: 220, height: 48 },
} as const;

/**
 * 节点瓦片几何（v14 2026-12-21）
 *
 * 为什么单独导出：Handle 必须落在瓦片左右的垂直中心，而不是整个节点盒（瓦片+标签）的 50%；
 * 旧实现 Handle 在 128px 盒子的 50%（y=64），比 80px 瓦片中心（y=44）低 20px，
 * 连线就像从任务名旁边/瓦片下缘长出来。布局、节点组件与测试统一引用这里的值。
 */
export const WORKFLOW_TILE = {
  // v18: 瓦片改为 104×80 的宽瓦片（图标仍居中），Handle y 仍落在 80 高瓦片中心。
  // v21: 按 n8n 默认节点改回 96×96 方形卡片（圆角 8），Handle 垂直中心 48。
  taskSize: 96,
  taskTop: 0,
  taskCenterY: 48,
  taskPostY: 68,
  startEndSize: 96,
  startEndTop: 0,
  startEndCenterY: 48,
  /** 任务标签宽度：比 96px 卡片宽，居中溢出到左右各 22px（与容器 padding 对齐）
   * v18: 116→140，名称/命令摘要多显示约 21% 字符
   * v21: 保留 140，改为 2 行 line-clamp（长名称可折行，不再半行省略） */
  labelWidth: 140,
} as const;

/**
 * 连线视觉（v14，对齐 n8n 2.45 实测：2px 线宽、12.5 箭头、strokeWidth 2 的实心箭头）
 * 旧实现 1.5px + 8px 箭头，在 26px 间距下只剩 14px 的短线，箭头像个悬浮的小三角。
 */
export const WORKFLOW_EDGE = {
  strokeWidth: 2,
  arrowWidth: 12.5,
  arrowHeight: 12.5,
  arrowStrokeWidth: 2,
} as const;

/** 生成与 n8n 参考一致的连线箭头 marker（颜色跟随边语义色） */
export function workflowArrow(color: string) {
  return {
    type: MarkerType.ArrowClosed,
    width: WORKFLOW_EDGE.arrowWidth,
    height: WORKFLOW_EDGE.arrowHeight,
    strokeWidth: WORKFLOW_EDGE.arrowStrokeWidth,
    color,
  };
}

/**
 * 分组容器最小尺寸（v25 2026-12-23，用户反馈拖 task 时 SubPipeline 边框应跟着变）
 *
 * 为什么集中在这里：自动贴合（containerAutoFit）与布局算法（layoutGraph）都要用同一下限；
 * 旧实现各自写 220/160，若后续只改一处，拖拽贴合后的分组会与首次布局出现尺寸跳变。
 * 高度 120 与 NodeResizer 的 minHeight 对齐，避免贴合后比手动缩放允许的下限还小。
 */
export const WORKFLOW_CONTAINER_MIN = {
  subPipeline: { width: 220, height: 120 },
  postParent: { width: 160, height: 120 },
} as const;

export const WORKFLOW_LAYOUT = {
  /** 容器内侧留白（左/右/底）；v14 18 与标签溢出宽度对齐（116-80）/2=18，标签不越出容器
   * v18 (140-104)/2=18 保持不变。
   * v21 卡片 96 → (140-96)/2=22，padding 同步 18→22，标签仍不越出容器。 */
  padding: 22,
  /** 容器标题栏高度：与节点组件 h-[36px] 对齐，子节点从 header + padding 开始
   * v13 (2026-12-21): 30→36，容纳分组标题的 28px 折叠按钮与图标 */
  headerHeight: 36,
  /** 同层节点间距（LR 下为垂直间距） */
  nodeSep: 20,
  /** 层与层之间的间距（LR 下为水平间距）
   * v14: 26→44。旧值下相邻 Handle 中心只差约 14px，箭头几乎占满整段线且与节点贴合；
   * 44 让普通节点连线有约 38px 可见线段，同时整图仍能在 1440×900 编辑模式 fitView 约 0.72 倍。
   * v21: 卡片 96 + 标签 140；44 时中心距 140 会让相邻标签贴边，52 时中心距 148、标签留 8px 间隙，
   * 同时卡片变小后整图仍略窄于 v18。 */
  rankSep: 52,
  /** 无连线孤立节点的堆叠间距 */
  isolatedGap: 12,
} as const;

/**
 * 任务节点高度随 when 条件行变化。
 * v13 (2026-12-21): when 条件改为瓦片角上的小标记（完整条件在 title 与 NDV 输入栏），
 * 不再占用卡片高度；保留函数签名，避免 yamlToNodes/layoutGraph 调用方大改。
 */
export function taskNodeHeight(hasWhen: boolean): number {
  // v13: 保留参数以兼容调用方（when 不再改变节点高度）；void 避免 no-unused-vars
  void hasWhen;
  return WORKFLOW_NODE_SIZES.task.height;
}

/**
 * 容器标题栏高度（v13 2026-12-21）
 *
 * 为什么单独成函数：n8n 画布没有「流水线根容器」这一层视觉框，根容器只是结构占位；
 * 若布局仍为它预留 36px 标题栏，根容器会比内容高出一截并留下无意义空白。
 * 子流水线/Post 容器需要标题栏，根容器为 0。
 */
export function containerHeaderHeight(containerType: string | undefined): number {
  if (containerType === 'editorPipeline') return 0;
  return WORKFLOW_LAYOUT.headerHeight;
}
