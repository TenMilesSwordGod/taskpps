import { describe, it, expect } from 'vitest';
import { stripTerminalControl } from './logText';

/**
 * 日志净化测试（v2 2026-12 新增）
 *
 * 锁定：ANSI 颜色/光标序列、控制字符、\r、零宽字符被清除；业务方括号标签与中文原样保留。
 */
describe('stripTerminalControl', () => {
  it('清除 SGR 颜色/光标序列，保留业务文本', () => {
    const raw = '\u001b[31m[ERROR]\u001b[0m 构建失败 \u001b[2K\u001b[1G';
    expect(stripTerminalControl(raw)).toBe('[ERROR] 构建失败 ');
  });

  it('保留 [INFO] / [build] 等业务方括号，不会误删', () => {
    const raw = '[INFO] [build] 开始安装依赖...';
    expect(stripTerminalControl(raw)).toBe(raw);
  });

  it('去掉 \\r、BEL、零宽字符与 OSC 标题序列，保留 tab 与换行', () => {
    const raw = 'a\r\nb\u0007c\u200bd\u001b]0;title\u0007\te\nf';
    expect(stripTerminalControl(raw)).toBe('a\nbcd\te\nf');
  });

  it('空字符串原样返回', () => {
    expect(stripTerminalControl('')).toBe('');
  });
});
