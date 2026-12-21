/**
 * 日志行换行高度估算（v2 2026-12 新增）
 *
 * 为什么需要独立的估算工具：
 * - 虚拟列表（react-window VariableSizeList）要求每行高度由外部给出，而日志内容
 *   在终端里会按容器宽度自动换行；估算不足时，换行后的文字会覆盖下一行，
 *   在截图里表现为「乱码/方块叠字」——实际并不是 ANSI 或控制字符；
 * - 真实日志里混有中文（全角字宽约为等宽英文字符的 2 倍）、长命令和长 URL，
 *   单纯用 `字符数 / 每行字符数` 会低估换行数，因此这里按「显示列宽」做保守估算：
 *   宁可比浏览器多算一行（留下空白），也不能少算（叠字）。
 * - 估算按浏览器 `white-space: pre-wrap; overflow-wrap: break-word` 的行为近似：
 *   优先在空格、全角字符处换行；超长词放不下时按列宽硬折行。
 */

/** 全角/宽字符码点范围（CJK、假名、谚文、全角标点、emoji 等） */
function isWideCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0x303e) ||
    (codePoint >= 0x3041 && codePoint <= 0x33ff) ||
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0xa000 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  );
}

/**
 * 单个字符占用的等宽列数。
 * - 制表符按浏览器默认 tab-size=8 计；
 * - 控制字符不占宽度（与终端渲染的零宽行为一致）；
 * - 宽字符按 2 列估算（比真实 CJK 字宽略大，偏保守）。
 */
export function charDisplayCols(ch: string): number {
  const codePoint = ch.codePointAt(0) ?? 0;
  if (codePoint === 0x09) return 8;
  if (codePoint < 0x20 || codePoint === 0x7f) return 0;
  if (isWideCodePoint(codePoint)) return 2;
  return 1;
}

/** 计算一段文本的显示列宽（按等宽字符计） */
export function measureDisplayCols(text: string): number {
  let total = 0;
  for (const ch of text) total += charDisplayCols(ch);
  return total;
}

/** 单个显式换行段（不含 \n）的换行行数近似，至少 1 行 */
function countSegmentLines(segment: string, limit: number): number {
  if (!segment) return 1;
  // 快路径：整段宽度不超过一行时无需逐词模拟
  if (measureDisplayCols(segment) <= limit) return 1;

  const chars = [...segment];
  let lines = 1;
  let used = 0;
  let index = 0;

  /** 放置一个不可拆单元（空格/制表符/宽字符），放不下就换行 */
  const placeUnit = (width: number) => {
    if (width <= 0) return;
    if (width > limit) {
      // 极端窄列（如单个 tab 宽于整行）：先结束当前行再按整行硬折
      if (used > 0) {
        lines += 1;
        used = 0;
      }
      const full = Math.floor(width / limit);
      const rest = width % limit;
      if (rest === 0) {
        lines += full - 1;
        used = limit;
      } else {
        lines += full;
        used = rest;
      }
      return;
    }
    if (used + width > limit) {
      lines += 1;
      used = 0;
    }
    used += width;
  };

  while (index < chars.length) {
    const ch = chars[index];
    const width = charDisplayCols(ch);
    // 空格 / 制表符 / 宽字符都是浏览器允许的换行点：逐字符放入
    if (ch === ' ' || ch === '\t' || width >= 2) {
      placeUnit(width);
      index += 1;
      continue;
    }

    // 连续 ASCII 片段视为一个不可拆的「词」（词内只有超出整行时才硬折）
    let end = index;
    let wordCols = 0;
    while (end < chars.length) {
      const current = chars[end];
      const currentWidth = charDisplayCols(current);
      if (current === ' ' || current === '\t' || currentWidth >= 2) break;
      wordCols += currentWidth;
      end += 1;
    }

    if (wordCols <= limit) {
      // 整个词放不进当前行剩余空间时整体移到下一行（浏览器对 break-word 词的常规做法）
      if (used + wordCols > limit) {
        lines += 1;
        used = 0;
      }
      used += wordCols;
    } else {
      // 超长词（无空格命令/URL）：先另起一行再按整行硬折
      if (used > 0) {
        lines += 1;
        used = 0;
      }
      const full = Math.floor(wordCols / limit);
      const rest = wordCols % limit;
      if (rest === 0) {
        lines += full - 1;
        used = limit;
      } else {
        lines += full;
        used = rest;
      }
    }
    index = end;
  }

  return lines;
}

/**
 * 估算一条日志（可能含 \n）在给定列宽下占用的可视行数。
 * 返回值恒 >= 1，供虚拟列表按 `行数 * 行高` 分配高度。
 */
export function predictWrappedLines(text: string, cols: number): number {
  const limit = Math.max(1, Math.floor(cols));
  let total = 0;
  for (const segment of text.split('\n')) {
    total += countSegmentLines(segment, limit);
  }
  return Math.max(1, total);
}
