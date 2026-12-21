/* eslint-disable no-control-regex, no-misleading-character-class -- 日志净化必须显式匹配 ANSI 转义/控制字符/零宽字符，属于本模块的唯一职责 */
/**
 * 日志文本净化（v2 2026-12 新增）
 *
 * 为什么单独实现：
 * - 任务输出可能带 ANSI 颜色转义（`\x1b[31m`）或终端控制序列，直接按文本渲染会露出
 *   `[31m` 等残片，叠加在中文日志里看起来像乱码；
 * - 不可见控制字符（BEL/BS/VT/FF 等）会被字体渲染成方块或让光标位置错乱；
 * - 只剥离「终端控制序列 + 不可打印控制符 + 零宽字符」，保留 tab / 换行与所有正常文本，
 *   `[INFO]`、`[build]` 这类业务方括号标签不受影响（不能误删）。
 */

/** 剥离 ANSI 转义序列（OSC、CSI 与两字节 ESC 序列）以及不可打印控制符 / 零宽字符 */
export function stripTerminalControl(text: string): string {
  if (!text) return text;
  return (
    text
      // OSC：ESC ] ... (BEL | ESC \)
      .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
      // CSI：ESC [ 参数 中间字节 终止字节（颜色/光标定位等）
      .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
      // 其余两字节 ESC 序列
      .replace(/\u001b[@-_]/g, '')
      // 回车符（终端覆盖行首的写法在网页里没有意义，直接去掉）
      .replace(/\r/g, '')
      // 除 \t(09) 与 \n(0A) 外的 C0/C1 控制字符与 DEL
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '')
      // 零宽空格/连接符与 BOM：复制粘贴日志常带，宽度不可见但会干扰排版
      .replace(/[\u200b\u200c\u200d\ufeff]/g, '')
  );
}
