import { createContext } from 'react';

/**
 * 2026-12：是否抑制节点悬浮信息卡。
 * 居中日志弹窗打开时，画布仍在其后；若鼠标停留在节点上，HoverCard 的 portal 会晚于 Dialog
 * 挂载并盖在弹窗之上，还会抢走 Esc（第一次 Esc 只关闭悬浮卡）。由详情页按弹窗状态统一抑制。
 */
export const NodeHoverCardSuppressCtx = createContext(false);
