import { useCallback, useSyncExternalStore } from 'react';

/**
 * 共享时钟（v14 2026-12）
 *
 * 为什么改成按 interval 共享的单一 Store：
 * - 旧实现每个调用方各自 useState + setInterval，页面上 N 个相对时间就产生 N 个定时器、
 *   N 次独立重渲染；按 interval 复用同一时间戳后定时器与重渲染次数都收敛为 1；
 * - 仅在有订阅者时启动 interval，最后一个组件卸载即清理，避免后台常驻定时器泄漏；
 * - 用 useSyncExternalStore 读取稳定快照 now，符合 React 并发渲染对 tearing 的要求。
 */
interface ClockTicker {
  now: number;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | null;
}

const clockTickers = new Map<number, ClockTicker>();

function getClockTicker(interval: number): ClockTicker {
  let ticker = clockTickers.get(interval);
  if (!ticker) {
    ticker = { now: Date.now(), listeners: new Set(), timer: null };
    clockTickers.set(interval, ticker);
  }
  return ticker;
}

function subscribeClock(interval: number, listener: () => void): () => void {
  const ticker = getClockTicker(interval);
  ticker.listeners.add(listener);
  if (ticker.timer === null) {
    // 首个订阅者出现时刷新一次时间戳并启动定时器；中途 1~2ms 的差值由
    // useSyncExternalStore 订阅后快照比对自动补偿，不会长期停留在旧时间。
    ticker.now = Date.now();
    ticker.timer = setInterval(() => {
      ticker.now = Date.now();
      for (const notify of ticker.listeners) notify();
    }, interval);
  }
  return () => {
    ticker.listeners.delete(listener);
    if (ticker.listeners.size === 0 && ticker.timer !== null) {
      clearInterval(ticker.timer);
      ticker.timer = null;
    }
  };
}

/** 每 interval 毫秒返回一次当前时间戳，用于驱动"X秒前"等相对时间的实时刷新 */
export function useNow(interval = 1000): number {
  const subscribe = useCallback(
    (listener: () => void) => subscribeClock(interval, listener),
    [interval],
  );
  const getSnapshot = useCallback(() => getClockTicker(interval).now, [interval]);
  const getServerSnapshot = useCallback(() => Date.now(), []);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
