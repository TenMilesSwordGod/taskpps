/**
 * 运行耗时格式化（mm:ss / hh:mm:ss）。
 * 2026-12：从 RunDetailPage 抽到共享模块，流水线详情页的运行日志弹窗复用同一格式，
 * 避免节点执行状态与运行详情页对耗时口径不一致。
 */
export function formatRunDurationMs(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
