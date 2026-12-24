/**
 * 节点状态小条的紧凑耗时格式化（12s / 1m 23s / 1h 02m）。
 * 挂到独立模块：同时被组件与单测引用，避免组件文件混合导出引发 Fast Refresh 警告。
 */
export function formatNodeDuration(ms: number): string {
  const total = Math.max(0, ms);
  if (total < 60_000) {
    const seconds = total / 1000;
    return total < 10_000 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
  }
  const totalSeconds = Math.floor(total / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes > 0 ? `${hours}h ${String(restMinutes).padStart(2, '0')}m` : `${hours}h`;
}
