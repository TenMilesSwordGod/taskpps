import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useNow } from './useNow';

describe('useNow (v14 共享时钟)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('多个调用方共享同一个 interval 定时器，并同步刷新时间', () => {
    const first = renderHook(() => useNow(1000));
    const second = renderHook(() => useNow(1000));

    // 旧实现每个 hook 各起一个 setInterval；共享时钟下只剩 1 个
    expect(vi.getTimerCount()).toBe(1);
    expect(first.result.current).toBe(second.result.current);

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(first.result.current).toBe(Date.now());
    expect(second.result.current).toBe(Date.now());
    expect(first.result.current).toBeGreaterThan(new Date('2026-12-21T00:00:00.000Z').getTime());
  });

  it('最后一个订阅者卸载后清理定时器，重新挂载后恢复刷新', () => {
    const first = renderHook(() => useNow(1000));
    const second = renderHook(() => useNow(1000));
    expect(vi.getTimerCount()).toBe(1);

    first.unmount();
    expect(vi.getTimerCount()).toBe(1);
    second.unmount();
    expect(vi.getTimerCount()).toBe(0);

    const remounted = renderHook(() => useNow(1000));
    expect(vi.getTimerCount()).toBe(1);
    const before = remounted.result.current;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(remounted.result.current).toBeGreaterThan(before);
  });
});
