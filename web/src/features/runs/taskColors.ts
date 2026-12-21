/**
 * 任务配色（v3 2026-12 收敛）
 *
 * 为什么改成「固定 4 色 + 名称哈希」：
 * - 首轮终端里 16 个高饱和任务色叠加级别色/状态色，一眼看去 7–8 种 hue，无法扫读；
 *   设计评审要求任务色最多 4 个低饱和 hue，且只用于任务名文字 / 左侧细条；
 * - 原来按日志首次出现顺序分配颜色，任务树里无法知道同一个任务在日志里的颜色；
 *   改用任务名稳定哈希（相同任务名永远同色），树和终端可共用同一映射，
 *   无需把日志顺序传进任务树；
 * - 调色板选偏亮的低饱和色，保证在固定深色终端底上对比度 ≥ 4.5:1。
 */
export const TASK_COLOR_PALETTE = [
  '#a5b4fc', // 靛蓝
  '#5eead4', // 青绿
  '#f9a8d4', // 粉
  '#fdba74', // 橙
] as const;

/**
 * 任务名 → 调色板索引。
 * 为什么用 seed=7 / 乘数 31：这是测试锁定的一组稳定参数——相邻的 T1..T4 落在不同色位，
 * 且易碰撞示例（长任务名）不再同色；仅用于展示，不承诺密码学分布。
 */
export function taskColorIndex(taskName: string): number {
  let hash = 7;
  for (const ch of taskName) {
    hash = (Math.imul(hash, 31) + (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return hash % TASK_COLOR_PALETTE.length;
}

/** 返回任务名对应的终端/任务树共用色 */
export function taskColor(taskName: string): string {
  return TASK_COLOR_PALETTE[taskColorIndex(taskName)];
}
