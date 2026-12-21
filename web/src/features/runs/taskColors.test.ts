import { describe, it, expect } from 'vitest';
import { TASK_COLOR_PALETTE, taskColor, taskColorIndex } from './taskColors';

/**
 * 任务配色测试（v3 2026-12 新增）
 *
 * 锁定两点：① 调色板收敛为 4 个低饱和色（避免终端彩虹化）；
 * ② 同一任务名稳定同色、相邻 T1..T4 及旧碰撞样例不同色，任务树与日志能共用同一映射。
 */
describe('taskColors', () => {
  it('调色板收敛为 4 个低饱和任务色', () => {
    expect(TASK_COLOR_PALETTE).toHaveLength(4);
    expect(new Set(TASK_COLOR_PALETTE).size).toBe(4);
  });

  it('同一任务名始终返回相同颜色', () => {
    expect(taskColor('prepare.install-deps')).toBe(taskColor('prepare.install-deps'));
    expect(taskColorIndex('build.compile')).toBe(taskColorIndex('build.compile'));
  });

  it('相邻任务 T1..T4 落在 4 个不同色位', () => {
    const indexes = ['T1', 'T2', 'T3', 'T4'].map(taskColorIndex);
    expect(new Set(indexes).size).toBe(4);
  });

  it('Issue #71 的两个长任务名不再同色', () => {
    expect(taskColor('Sync Automation code.list files')).not.toBe(
      taskColor('Automation Weekly Tests.AOSP'),
    );
  });
});
