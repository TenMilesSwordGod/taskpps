import { describe, it, expect } from 'vitest';
import {
  charDisplayCols,
  measureDisplayCols,
  predictWrappedLines,
} from './logWrap';

/**
 * 日志换行高度估算测试（v2 2026-12 新增）
 *
 * 为什么单测这些纯函数：虚拟列表行高算少了会导致换行文字与下一行叠在一起（截图里的
 * 「乱码」）；这些用例锁定中英文宽度、空格与超长词的保守估算，防止后续改样式时回归。
 */
describe('logWrap 高度估算', () => {
  it('ASCII 半角字符 1 列，CJK / 全角字符 2 列，tab 8 列，控制字符 0 列', () => {
    expect(charDisplayCols('a')).toBe(1);
    expect(charDisplayCols('中')).toBe(2);
    expect(charDisplayCols('，')).toBe(2);
    expect(charDisplayCols('\t')).toBe(8);
    expect(charDisplayCols('\u0007')).toBe(0);
    expect(measureDisplayCols('echo "[build] 开始安装依赖"')).toBe(
      'echo "[build] '.length + 6 * 2 + 1,
    );
  });

  it('普通短行恒为 1 行；空字符串也返回 1 行', () => {
    expect(predictWrappedLines('', 20)).toBe(1);
    expect(predictWrappedLines('short line', 20)).toBe(1);
  });

  it('按列宽换行：正好填满算 1 行，超出 1 列就多 1 行', () => {
    expect(predictWrappedLines('a'.repeat(40), 40)).toBe(1);
    expect(predictWrappedLines('a'.repeat(41), 40)).toBe(2);
    expect(predictWrappedLines('a'.repeat(81), 40)).toBe(3);
  });

  it('在空格处换行：整体放不下时词移到下一行，不会少算行数', () => {
    // "prepare.install-deps [VERSION] ..." 这类带空格日志在旧算法下会低估
    const line = 'INFO Command: echo "hello world" && sleep 1';
    const lines = predictWrappedLines(line, 20);
    // 每行最多 20 列，总宽明显 > 40，至少 3 行才放得下
    expect(lines).toBeGreaterThanOrEqual(Math.ceil(measureDisplayCols(line) / 20));
  });

  it('中文日志按 2 列估算，长行行数不少于实际换行', () => {
    const line = '[INFO] Command: echo "[build] 开始安装依赖..." && sleep 1';
    const lines = predictWrappedLines(line, 30);
    expect(lines).toBeGreaterThanOrEqual(Math.ceil(measureDisplayCols(line) / 30));
    expect(lines).toBeGreaterThan(1);
  });

  it('超长无空格词（URL / 环境变量）按整行硬折', () => {
    expect(predictWrappedLines('x'.repeat(25), 10)).toBe(3);
    expect(predictWrappedLines('x'.repeat(30), 10)).toBe(3);
    expect(predictWrappedLines('x'.repeat(31), 10)).toBe(4);
  });

  it('显式换行符按多行累加', () => {
    expect(predictWrappedLines('a\nb', 40)).toBe(2);
    expect(predictWrappedLines('a\n\nb', 40)).toBe(3);
    expect(predictWrappedLines('x'.repeat(15) + '\n' + 'y'.repeat(5), 10)).toBe(3);
  });

  it('窄列下 tab 与宽字符也不会低估或死循环', () => {
    expect(predictWrappedLines('a\tb', 4)).toBeGreaterThanOrEqual(2);
    expect(predictWrappedLines('中文测试中文测试', 3)).toBeGreaterThanOrEqual(4);
    expect(predictWrappedLines('a\u0000b', 10)).toBe(1);
  });
});
