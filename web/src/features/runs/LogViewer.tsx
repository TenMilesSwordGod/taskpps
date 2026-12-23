import { useState, useMemo, useRef, useEffect, useCallback, Fragment } from 'react';
import {
  Trash2,
  Filter,
  Download,
  Copy,
  AlertCircle,
  Terminal,
  ArrowDownToLine,
  Search,
  X,
  Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { EmptyState } from '@/components/app/empty-state';
import { Combobox } from '@/components/app/combobox';
import { cn } from '@/lib/utils';
import { measureDisplayCols, predictWrappedLines } from './logWrap';
import { stripTerminalControl } from './logText';
import { taskColor } from './taskColors';
import type { LogEntry, SSEStreamState } from './hooks/useSSELogs';

interface LogViewerProps {
  logs: LogEntry[];
  connected: boolean;
  /**
   * v2 (2026-12): SSE 生命周期状态（可选，兼容旧调用方）。
   * 未传入时按 connected 推导：true=已连接，false=断线重连中，保证既有调用与测试语义不变。
   */
  streamState?: SSEStreamState;
  /**
   * v2 (2026-12): 运行是否仍在进行。终态运行绝不展示「连接已断开，重连中…」，
   * 即使日志流恰好中断也改为「日志连接中断，正在重试…」；默认 true 兼容旧调用方。
   */
  runActive?: boolean;
  onClear: () => void;
  selectedTaskId?: string | null;
  onClearTaskFilter?: () => void;
  failedCount?: number;
  onCopyLogs?: () => void;
}

type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'unknown';

interface FilteredLogEntry extends LogEntry {
  level: LogLevel;
  stderr: boolean;
}

const LEVEL_PATTERNS: Array<{ level: LogLevel; regex: RegExp }> = [
  { level: 'error', regex: /^(?:\[ERROR\]|\[ERR\]|ERROR:|\[FATAL\]|Traceback \(most recent call last\)[:\s]|\bError:|\bException:)/i },
  { level: 'warn', regex: /^(?:\[WARN(?:ING)?\]|WARN(?:ING)?:|\[WARN\])/i },
  { level: 'debug', regex: /^(?:\[DEBUG\]|DEBUG:)/i },
  { level: 'info', regex: /^(?:\[INFO\]|INFO:)/i },
];

function detectLevel(content: string): LogLevel {
  for (const { level, regex } of LEVEL_PATTERNS) {
    if (regex.test(content)) return level;
  }
  return 'unknown';
}

function isStderr(content: string): boolean {
  return /^\[STDERR\]/.test(content);
}

/**
 * v14 (2026-12): 逐条日志的分析结果（ANSI 清理 + 级别 + stderr 判定）缓存。
 *
 * 为什么用 WeakMap 按 LogEntry 对象缓存：
 * - SSE 追加日志时已有行对象保持不变（只在尾部追加），旧实现每次收到日志都对全量日志
 *   重新 stripTerminalControl、跑 4 条正则判断级别并创建全新对象，5 万行日志下每批都是
 *   O(n) 正则扫描 + n 个新对象，既卡主线程又让所有已渲染行的 props 引用失效；
 * - WeakMap 不阻止被裁剪掉的日志对象被 GC，无需手工清理；source 比对避免测试/调用方
 *   复用同一个 LogEntry 对象并就地修改 content 时返回旧结果。
 */
const logAnalysisCache = new WeakMap<LogEntry, { source: string; entry: FilteredLogEntry }>();

function analyzeLog(log: LogEntry): FilteredLogEntry {
  const cached = logAnalysisCache.get(log);
  if (cached && cached.source === log.content) return cached.entry;
  const content = log.content ? stripTerminalControl(log.content) : log.content;
  const entry: FilteredLogEntry = {
    ...log,
    content,
    level: detectLevel(content),
    stderr: isStderr(content),
  };
  logAnalysisCache.set(log, { source: log.content, entry });
  return entry;
}

/**
 * 终端配色（2026-12 迁移，v8 2026-12 改为语义 token 派生）
 *
 * 为什么用 color-mix 而不是写死 hex：
 * - 终端面板在浅/深主题下都锚定深色 --terminal 底，语义状态色（--destructive/--warning/--info/--success）
 *   在浅色主题偏深，直接放在深底上对比度不足；以语义 token 为基色向白色方向提亮，既保证深底 ≥4.5:1 可读，
 *   又让日志级别色跟随时主题 token 演进，不再散落 hard-coded 颜色；
 * - 只保留 --terminal* 与语义状态 token 两类变量来源，避免在组件里写死 hex。
 */
const TERMINAL_COLOR = {
  error: 'color-mix(in oklab, var(--destructive) 58%, white)',
  warn: 'color-mix(in oklab, var(--warning) 55%, white)',
  info: 'color-mix(in oklab, var(--info) 55%, white)',
  debug: 'var(--terminal-muted)',
  unknown: 'var(--terminal-foreground)',
  connected: 'color-mix(in oklab, var(--success) 58%, white)',
  disconnected: 'color-mix(in oklab, var(--destructive) 58%, white)',
  connecting: 'color-mix(in oklab, var(--info) 55%, white)',
  idle: 'var(--terminal-muted)',
  taskFallback: 'var(--terminal-foreground)',
  failedBorder: 'color-mix(in oklab, var(--destructive) 45%, transparent)',
  highlightBg: 'color-mix(in oklab, var(--warning) 65%, white)',
  highlightFg: 'var(--terminal)',
  errorBg: 'color-mix(in oklab, var(--destructive) 15%, transparent)',
} as const;

const LEVEL_STYLE: Record<LogLevel, { color: string; bg: string; border: string; label: string }> = {
  error: { color: TERMINAL_COLOR.error, bg: TERMINAL_COLOR.errorBg, border: TERMINAL_COLOR.error, label: 'ERROR' },
  warn: { color: TERMINAL_COLOR.warn, bg: 'transparent', border: 'transparent', label: 'WARN' },
  info: { color: TERMINAL_COLOR.info, bg: 'transparent', border: 'transparent', label: 'INFO' },
  debug: { color: TERMINAL_COLOR.debug, bg: 'transparent', border: 'transparent', label: 'DEBUG' },
  unknown: { color: TERMINAL_COLOR.unknown, bg: 'transparent', border: 'transparent', label: 'LOG' },
};

/**
 * v2 (2026-12): 流状态 → 可见反馈。
 * 为什么单列映射：完成态（done）必须与断线重连（reconnecting）区分，
 * 否则已完成运行会显示「连接已断开，重连中…」，让用户误以为日志还没跑完。
 */
const STREAM_STATUS_META: Record<
  SSEStreamState,
  { label: string; color: string; spinning: boolean }
> = {
  idle: { label: '未连接', color: TERMINAL_COLOR.idle, spinning: false },
  connecting: { label: '连接中…', color: TERMINAL_COLOR.connecting, spinning: true },
  connected: { label: '已连接', color: TERMINAL_COLOR.connected, spinning: false },
  reconnecting: {
    label: '连接已断开，重连中…',
    color: TERMINAL_COLOR.disconnected,
    spinning: false,
  },
  done: { label: '日志已加载完成', color: TERMINAL_COLOR.connected, spinning: false },
};

/** 终态运行日志连接短暂中断时的文案：不再使用会与「已完成」矛盾的「重连中…」 */
const FINISHED_STREAM_INTERRUPTED = {
  label: '日志连接中断，正在重试…',
  color: TERMINAL_COLOR.warn,
  spinning: true,
};

const ALL_LEVELS: LogLevel[] = ['error', 'warn', 'info', 'debug'];
const ROW_HEIGHT = 20;
/** 悬浮「滚动到底部」条占用的底部高度：从列表高度中扣除，避免按钮遮住最后一行日志 */
const SCROLL_BUTTON_RESERVE_PX = 44;
/** 行上下 padding 合计（style 里的 1px 上下） */
const ROW_V_PADDING = 2;
/** 行左侧级别色条宽度（始终占位，避免错误行横向跳动） */
const ROW_BORDER_PX = 3;
/** 行左右 padding 合计（style 里的 12px 左右） */
const ROW_H_PADDING = 24;
/** 级别列与列间距 */
const LEVEL_COL_PX = 48;
const COL_GAP_PX = 8;
/**
 * 单个等宽字符的保守像素宽度：13px JetBrains Mono 实际约 7.8px，
 * 向上取 8px 让列数少算一点 → 行数只会多估不会少估，避免换行叠字。
 * v11 (2026-12): 正文字号收敛为 12px Geist Mono（约 7.2px/字符），取 7.5px 作为保守上限；
 *   行高仍保持 ROW_HEIGHT=20px（虚拟列表测试与滚动估算依赖该常量），字号变小后单行容纳更多列，
 *   换行估算只会偏保守，不会出现旧版叠字。
 */
const ROW_FONT_SIZE = 12;
const MONO_CHAR_PX = 7.5;
/** 为滚动条/字体回退预留的安全余量 */
const WIDTH_SAFETY_PX = 16;
/** 任务名列最大宽度（列数）：超出截断并用 title 展示全名，避免挤扁日志正文 */
const MAX_TASK_NAME_COLS = 36;
/**
 * v12 (2026-12): 日志虚拟列表的固定 overscan 行数。
 * 选区覆盖的行会额外保留挂载（见 renderIndices），这里只负责可视区上下的缓冲。
 */
const VIRTUAL_OVERSCAN = 2;

/** 计算任务名列实际占用的列数（含方括号，超长截断） */
function taskNameCols(taskName: string): number {
  if (!taskName) return 0;
  return Math.min(measureDisplayCols(`[${taskName}]`), MAX_TASK_NAME_COLS);
}

/** 计算每行顶部偏移与总高度：偏移数组长度 = 行数 + 1，便于用 offsets[i+1] 取行底部 */
function buildOffsets(count: number, getSize: (index: number) => number) {
  const offsets = new Array<number>(count + 1);
  offsets[0] = 0;
  for (let i = 0; i < count; i++) offsets[i + 1] = offsets[i] + getSize(i);
  return { offsets, totalHeight: offsets[count] };
}

/**
 * 可视区起始行：第一个 bottom 大于 scrollTop 的行。
 * 为什么用二分：日志上限 5 万行，滚动时线性扫描会拖慢主线程。
 */
function findVisibleStartIndex(offsets: number[], scrollTop: number, count: number): number {
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid + 1] > scrollTop) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** 可视区结束行：最后一个 top 小于视口底部的行 */
function findVisibleEndIndex(offsets: number[], viewportBottom: number, count: number): number {
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] < viewportBottom) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * 选区端点 → 日志行下标。
 * 为什么返回 null：选区可能落在工具栏/搜索框或列表空白处，不能把整段日志都当作选中。
 */
function findLogRowIndex(node: Node | null, listEl: HTMLElement): number | null {
  if (!node) return null;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el || !listEl.contains(el)) return null;
  const row = el.closest<HTMLElement>('[data-log-index]');
  if (!row || !listEl.contains(row)) return null;
  const index = Number(row.dataset.logIndex);
  return Number.isInteger(index) ? index : null;
}

/**
 * 终端面板内控件统一风格（v8 2026-12）：
 * v11 (2026-12): 去掉所有手写 dark: 变体（终端面板在浅/深主题下都固定深色，hover/选中统一走
 *   terminal-foreground 半透明 token），遵循「终端只做最小语义 token 覆盖」规范。
 * 工具条按钮改用官方 Button 变体，只覆盖配色为终端色板（--terminal-* / terminal-foreground 半透明悬停），
 * 不再手写 button 元素与白底/蓝底按钮，避免在浅色主题下深色终端里出现发光白块。
 */
const TERMINAL_CONTROL_CLASS =
  'h-8 gap-1.5 rounded-full px-3 text-xs font-normal text-terminal-muted hover:bg-terminal-foreground/10 hover:text-terminal-foreground aria-pressed:bg-terminal-foreground/10 aria-pressed:text-terminal-foreground';

/** 任务筛选 Tag 文案：phase 节点 key `__phase__<scope>__<name>__<phase>` 展示为「<scope> → <name> → <phase>」 */
function formatTaskFilterLabel(taskId: string): string {
  return taskId.startsWith('__phase__') ? taskId.split('__').slice(2).join(' → ') : taskId;
}

/**
 * 搜索命中高亮：按字面量切分（不做正则转义），未搜索时直接返回原字符串，
 * 保证普通渲染仍是单个文本节点，不影响复制/选择与既有断言。
 */
function renderHighlightedContent(content: string, searchText: string) {
  if (!searchText) return content;
  const parts = content.split(searchText);
  if (parts.length === 1) return content;
  return parts.map((part, index) => (
    <Fragment key={index}>
      {part}
      {index < parts.length - 1 && (
        <mark
          className="rounded-sm px-0.5"
          style={{ backgroundColor: TERMINAL_COLOR.highlightBg, color: TERMINAL_COLOR.highlightFg }}
        >
          {searchText}
        </mark>
      )}
    </Fragment>
  ));
}

/**
 * 日志查看器（终端风格，2026-12 迁移到 shadcn/Tailwind v4）
 *
 * 为什么这么写：
 * - 保留 react-window 可变高虚拟列表：大日志下只渲染可视区，变量高度根据容器宽度估算换行行数；
 * - 保留「粘底」自动跟随：仅当用户位于底部（距底 < 50px）时新日志到来才滚动到底，
 *   用户上翻查看历史时不再被强行拽回（Jenkins 式行为）；
 * - 界面控件从旧版组件库的 Select/Input/空态/Tag/按钮 替换为 foundation 的 Combobox / ToggleGroup /
 *   InputGroup / EmptyState / Badge / Button；级别多选改用 ToggleGroup（2-7 个选项规则），
 *   任务筛选改用可搜索 Combobox，原多选下拉的能力不减；
 * - 面板底色统一走 --terminal token（bg-terminal / border-terminal-border / text-terminal-foreground），
 *   移除旧的 #111827/#1f2937/#374151 散落内联色；
 * - 搜索从「仅过滤」增强为「过滤 + 命中高亮」，但过滤语义（区分大小写的子串匹配）与旧实现一致。
 * v12 (2026-12): 虚拟列表由 react-window 改为组件内自维护实现（原实现滚动会卸载选中行，
 *   浏览器随之清空选区，导致选中日志后滚轮滚动再 Ctrl+C 复制为空/不全）；
 *   新实现渲染可视区 + overscan + 选区覆盖行，见 renderIndices。
 */
export default function LogViewer({
  logs,
  connected,
  streamState,
  runActive = true,
  onClear,
  selectedTaskId,
  onClearTaskFilter,
  failedCount = 0,
  onCopyLogs,
}: LogViewerProps) {
  const [taskFilter, setTaskFilter] = useState<string | undefined>();
  const [searchText, setSearchText] = useState('');
  const [levelFilter, setLevelFilter] = useState<LogLevel[]>([...ALL_LEVELS]);
  const [showTaskNames, setShowTaskNames] = useState(true);
  const containerRef = useRef<HTMLDivElement>(null);
  const outerRef = useRef<HTMLDivElement>(null);
  const [containerHeight, setContainerHeight] = useState(400);
  const [containerWidth, setContainerWidth] = useState(800);
  // v12 (2026-12): 自维护虚拟列表需要记录滚动位置；选中行是否挂载由 pinnedSelection 决定
  const [scrollTop, setScrollTop] = useState(0);
  const [pinnedSelection, setPinnedSelection] = useState<{ start: number; end: number } | null>(null);
  const stickyToBottomRef = useRef(true);
  // 浮动的「滚动到底部」按钮需要参与渲染，因此单独维护状态；ref 仅用于滚动回调里的同步判断
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const prevSelectedTaskIdRef = useRef<string | null | undefined>(undefined);
  /**
   * v2 (2026-12): 渲染前剥离 ANSI 颜色码与控制字符。
   * 放在过滤/搜索之前，保证搜索关键字、级别判断、行高估算与所见文本一致。
   * v14 (2026-12): 合并为单次遍历（复用 analyzeLog 缓存），同时产出任务名与级别统计，
   * 避免旧实现每批日志做 3 次全量 map/filter + 2 次全量正则级别判断。
   */
  const analysis = useMemo(() => {
    const entries: FilteredLogEntry[] = new Array(logs.length);
    const names: string[] = [];
    const seenNames = new Set<string>();
    const stats: Record<LogLevel, number> = { error: 0, warn: 0, info: 0, debug: 0, unknown: 0 };
    for (let i = 0; i < logs.length; i++) {
      const entry = analyzeLog(logs[i]);
      entries[i] = entry;
      stats[entry.level]++;
      if (entry.taskName && !seenNames.has(entry.taskName)) {
        seenNames.add(entry.taskName);
        names.push(entry.taskName);
      }
    }
    return { entries, taskNames: names, levelStats: stats };
  }, [logs]);
  const analyzedLogs = analysis.entries;
  const taskNames = analysis.taskNames;
  const levelStats = analysis.levelStats;

  const effectiveFilter = selectedTaskId ?? taskFilter;

  const phaseFilter = useMemo(() => {
    if (!effectiveFilter || !effectiveFilter.startsWith('__phase__')) return null;
    const parts = effectiveFilter.split('__');
    // v2 (2026-09): 任务树 phase 节点 key 格式为 __phase__<scope>__<name>__<phase>，
    // 名称在 parts[3]；旧实现取 parts[2]（scope）导致点选 phase 节点永远"无匹配日志"。
    if (parts.length >= 4) return `__phase__${parts[3]}`;
    return effectiveFilter;
  }, [effectiveFilter]);

  const filtered = useMemo(() => {
    const hasTaskFilter = !!(phaseFilter || effectiveFilter);
    const hasSearch = !!searchText;
    const hasLevelFilter = levelFilter.length < ALL_LEVELS.length;
    // v14 (2026-12): 无筛选时直接复用分析结果，跳过全量 filter 与数组复制（默认视图最常见）。
    if (!hasTaskFilter && !hasSearch && !hasLevelFilter) return analyzedLogs;

    let result = analyzedLogs;
    if (phaseFilter) {
      result = result.filter((l) => l.taskName === phaseFilter);
    } else if (effectiveFilter) {
      result = result.filter((l) => l.taskName === effectiveFilter);
    }
    if (hasSearch) result = result.filter((l) => l.content.includes(searchText));
    if (hasLevelFilter) {
      result = result.filter((l) => levelFilter.includes(l.level));
    }
    return result;
  }, [analyzedLogs, effectiveFilter, phaseFilter, searchText, levelFilter]);
  // 选区监听与异步滚动回调需要读取最新值，避免把过期闭包写进事件/动画帧
  const filteredLengthRef = useRef(filtered.length);
  filteredLengthRef.current = filtered.length;
  const filteredRef = useRef(filtered);
  filteredRef.current = filtered;

  const taskOptions = useMemo(
    () => taskNames.map((name) => ({ value: name, label: name })),
    [taskNames],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerHeight(entry.contentRect.height);
        setContainerWidth(entry.contentRect.width);
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  /**
   * v2 (2026-12): 逐行高度估算修复（截图中「乱码/方块」的真实成因）。
   *
   * 旧实现用固定 `(容器宽 - 100) / 7.8` 估算每行字符数，未扣除任务名列和 48px 级别列，
   * 也没有把中文按双倍宽度计入；长命令行实际折成 2 行却只分配 1 行高度，
   * react-window 把下一行紧接着画在同一位置，文字相互覆盖，看起来像乱码。
   * 现在按每行真实列宽（任务名宽度、间隙、内边距、滚动条余量）+ 保守列宽估算折行数。
   */
  /**
   * v12 (2026-12): 行高只依赖内容/任务名/容器宽度，按 seq 缓存。
   * 日志流式追加时不再每来一行就重新估算全部换行；宽度或任务名开关变化时换新 Map 整体失效。
   */
  const sizeCache = useMemo(
    () => new Map<number, { content: string; taskName: string; size: number }>(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 依赖用于缓存失效：宽度/任务名变化时重建 Map
    [containerWidth, showTaskNames],
  );

  const getItemSize = useCallback(
    (index: number) => {
      const entry = filtered[index];
      if (!entry) return ROW_HEIGHT + ROW_V_PADDING;
      const cached = sizeCache.get(entry.seq);
      if (cached && cached.content === entry.content && cached.taskName === entry.taskName) {
        return cached.size;
      }
      const nameWidth = showTaskNames ? taskNameCols(entry.taskName) * MONO_CHAR_PX : 0;
      const gaps = showTaskNames ? COL_GAP_PX * 2 : COL_GAP_PX;
      const available =
        containerWidth -
        ROW_H_PADDING -
        ROW_BORDER_PX -
        LEVEL_COL_PX -
        gaps -
        nameWidth -
        WIDTH_SAFETY_PX;
      const cols = Math.max(8, Math.floor(Math.max(available, MONO_CHAR_PX * 8) / MONO_CHAR_PX));
      const lineCount = predictWrappedLines(entry.content || '', cols);
      const size = Math.max(ROW_HEIGHT + ROW_V_PADDING, lineCount * ROW_HEIGHT + ROW_V_PADDING);
      sizeCache.set(entry.seq, { content: entry.content, taskName: entry.taskName, size });
      return size;
    },
    [filtered, containerWidth, showTaskNames, sizeCache],
  );

  const { offsets, totalHeight } = useMemo(
    () => buildOffsets(filtered.length, getItemSize),
    [filtered.length, getItemSize],
  );

  // v12 (2026-12): 底部悬浮按钮出现时压缩列表高度，给按钮留出空间
  const listHeight = Math.max(
    120,
    containerHeight - (showJumpToBottom ? SCROLL_BUTTON_RESERVE_PX : 0),
  );

  const visibleRange = useMemo(() => {
    if (filtered.length === 0) return { start: 0, end: -1 };
    const start = findVisibleStartIndex(offsets, scrollTop, filtered.length);
    const end = Math.max(start, findVisibleEndIndex(offsets, scrollTop + listHeight, filtered.length));
    return { start, end };
  }, [offsets, scrollTop, listHeight, filtered.length]);

  /**
   * v12 (2026-12): 渲染下标 = 可视区 + overscan + 当前选区覆盖的行。
   * 为什么额外保留选区行：react-window 会在滚动时卸载不可见行，浏览器随即清空选区，
   * 导致「选中日志 -> 滚轮滚动 -> Ctrl+C」复制为空/不全。保留这些行后选区 DOM 节点一直存在。
   */
  const renderIndices = useMemo(() => {
    if (filtered.length === 0) return [];
    const start = Math.max(0, visibleRange.start - VIRTUAL_OVERSCAN);
    const end = Math.min(filtered.length - 1, visibleRange.end + VIRTUAL_OVERSCAN);
    const indices = new Set<number>();
    for (let i = start; i <= end; i++) indices.add(i);
    if (pinnedSelection) {
      const pinnedStart = Math.max(0, pinnedSelection.start);
      const pinnedEnd = Math.min(filtered.length - 1, pinnedSelection.end);
      for (let i = pinnedStart; i <= pinnedEnd; i++) indices.add(i);
    }
    return Array.from(indices).sort((a, b) => a - b);
  }, [filtered.length, visibleRange, pinnedSelection]);

  /**
   * v12 (2026-12): 监听浏览器选区，记录选区覆盖的日志行区间。
   * 只记录行区间（不复制文本），滚动时据此保留这些行的 DOM 节点，原生 Ctrl+C 继续可用。
   */
  useEffect(() => {
    const handleSelectionChange = () => {
      const listEl = outerRef.current;
      const selection = window.getSelection();
      let next: { start: number; end: number } | null = null;
      if (listEl && selection && selection.rangeCount > 0 && !selection.isCollapsed) {
        const range = selection.getRangeAt(0);
        if (range.intersectsNode(listEl)) {
          const total = filteredLengthRef.current;
          if (total > 0) {
            const start = findLogRowIndex(range.startContainer, listEl);
            const end = findLogRowIndex(range.endContainer, listEl);
            // 选区端点落在列表外（如从工具栏拖到日志）时，用首/末行补齐覆盖区间
            if (start != null || end != null) {
              next = { start: start ?? 0, end: end ?? total - 1 };
            }
          }
        }
      }
      setPinnedSelection((prev) => {
        if (prev === null && next === null) return prev;
        if (prev && next && prev.start === next.start && prev.end === next.end) return prev;
        return next;
      });
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, []);

  // v12 (2026-12): 过滤/搜索/任务名开关会重排行下标或重建行 DOM，旧选区行区间不再可信
  useEffect(() => {
    setPinnedSelection(null);
  }, [searchText, levelFilter, effectiveFilter, showTaskNames]);

  // Jenkins 式自动跟随：用 onScroll 检测用户滚动位置，
  // 避免 onItemsRendered 在 render 阶段同步触发导致的新日志竞态（旧代码 bug）
  const handleScroll = useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      const el = event.currentTarget;
      setScrollTop(el.scrollTop);
      const { scrollHeight, clientHeight, scrollTop: currentScrollTop } = el;
      // 距离底部 < 50px 视为"在底部"，恢复自动跟随
      const atBottom = scrollHeight - clientHeight - currentScrollTop < 50;
      stickyToBottomRef.current = atBottom;
      // 仅在状态变化时触发重渲染，避免滚动过程中高频 setState
      setShowJumpToBottom((prev) => (prev === !atBottom ? prev : !atBottom));
    },
    [],
  );

  // v12 (2026-12): 所有程序滚动统一走这里，确保 scrollTop 状态与真实滚动位置同步
  const scrollToOffset = useCallback((top: number) => {
    const el = outerRef.current;
    if (!el) return;
    el.scrollTop = top;
    setScrollTop(el.scrollTop);
  }, []);

  /**
   * v12 (2026-12): 按偏移表定位任务行；center 对齐用于从任务树选中任务时
   * 把该行放到视口中间，替代旧版 react-window 的 scrollToItem。
   */
  const scrollToIndex = useCallback(
    (index: number, align: 'start' | 'center' | 'end') => {
      if (index < 0 || index >= filtered.length) return;
      const top = offsets[index];
      const size = offsets[index + 1] - top;
      let target = top;
      if (align === 'end') target = top + size - listHeight;
      else if (align === 'center') target = top - (listHeight - size) / 2;
      const maxTop = Math.max(0, totalHeight - listHeight);
      scrollToOffset(Math.max(0, Math.min(target, maxTop)));
    },
    [filtered.length, offsets, totalHeight, listHeight, scrollToOffset],
  );
  const scrollToIndexRef = useRef(scrollToIndex);
  scrollToIndexRef.current = scrollToIndex;

  // v2 (2026-12): 新日志到来或容器尺寸变化后自动滚动到底部（仅在用户处于底部时），
  // 避免首屏 ResizeObserver 更新行高后停留在顶部却显示「滚动到底部」
  useEffect(() => {
    if (filtered.length === 0 || !stickyToBottomRef.current) return;
    // 延后一帧：等行高偏移重新计算后再贴底，避免首屏停在顶部
    const frame = requestAnimationFrame(() => {
      scrollToOffset(totalHeight);
    });
    return () => cancelAnimationFrame(frame);
  }, [filtered.length, containerHeight, containerWidth, totalHeight, scrollToOffset]);

  // 日志被清空时重置为"在底部"状态
  useEffect(() => {
    if (filtered.length === 0) {
      stickyToBottomRef.current = true;
      setShowJumpToBottom(false);
      setPinnedSelection(null);
      // 列表分支会卸载滚动容器，清空滚动位置避免重连后首帧按旧偏移渲染
      setScrollTop(0);
    }
  }, [filtered.length]);

  useEffect(() => {
    const prev = prevSelectedTaskIdRef.current;
    prevSelectedTaskIdRef.current = selectedTaskId;
    if (prev == null || selectedTaskId != null) return;
    const target = prev;
    requestAnimationFrame(() => {
      const idx = filteredRef.current.findIndex((l) => l.taskName === target);
      if (idx >= 0) {
        scrollToIndexRef.current(idx, 'center');
      }
    });
  }, [selectedTaskId]);

  const handleExport = () => {
    const text = filtered
      .map((l) => {
        const ts = new Date(l.timestamp).toISOString();
        return l.taskName ? `${ts} [${l.taskName}] ${l.content}` : `${ts} ${l.content}`;
      })
      .join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `run-logs-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // v12 (2026-12): 按钮隐藏后列表高度恢复，下一帧再贴底一次，保证末尾行仍完整可见
  const scrollToBottom = useCallback(() => {
    stickyToBottomRef.current = true;
    setShowJumpToBottom(false);
    scrollToOffset(totalHeight);
    // 按钮隐藏后列表高度恢复，下一帧再贴底一次，保证末尾行仍完整可见
    requestAnimationFrame(() => {
      const el = outerRef.current;
      if (el) scrollToOffset(el.scrollHeight);
    });
  }, [scrollToOffset, totalHeight]);

  // v2 (2026-12): 兼容旧调用方（只传 connected）；新调用方传 streamState 区分完成/重连/连接中
  const effectiveStreamState: SSEStreamState =
    streamState ?? (connected ? 'connected' : 'reconnecting');
  // 终态运行即便日志流异常中断，也不展示「连接已断开，重连中…」（与「成功/7/7」矛盾）
  const streamMeta =
    !runActive && effectiveStreamState === 'reconnecting'
      ? FINISHED_STREAM_INTERRUPTED
      : STREAM_STATUS_META[effectiveStreamState];

  /**
   * v12 (2026-12): 行渲染改为普通函数调用（key 稳定为 index），不再作为会随 filtered 变化的组件类型。
   * 旧实现把 LogRow 定义在组件内并作为 react-window 的 children，日志每追加一行组件类型就变化，
   * React 会整行卸载重挂载，同样会清掉文本选区。
   */
  const renderLogRow = useCallback(
    (index: number) => {
      const log = filtered[index];
      const ls = LEVEL_STYLE[log.level];
      const showBg = log.level === 'error' || log.stderr;
      const top = offsets[index];
      const height = offsets[index + 1] - top;
      return (
        <div
          key={index}
          data-log-index={index}
          style={{
            position: 'absolute',
            top,
            height,
            width: '100%',
            display: 'grid',
            // v2 (2026-12): 级别列固定 48px、正文列 minmax(0,1fr)，与高度估算的宽度口径一致
            gridTemplateColumns: showTaskNames
              ? `${LEVEL_COL_PX}px auto minmax(0, 1fr)`
              : `${LEVEL_COL_PX}px minmax(0, 1fr)`,
            columnGap: COL_GAP_PX,
            padding: '1px 12px',
            // v11 (2026-12): 12px Geist Mono + 20px 行高，接近 Prefect 3 logs 的阅读密度
            fontSize: ROW_FONT_SIZE,
            lineHeight: `${ROW_HEIGHT}px`,
            background: showBg ? ls.bg : 'transparent',
            borderLeft: `${ROW_BORDER_PX}px solid ${log.level === 'error' ? ls.border : log.stderr ? LEVEL_STYLE.warn.border : 'transparent'}`,
            // 即使估算出现极端偏差也只裁剪，不让文字叠到下一行
            overflow: 'hidden',
          }}
          className="font-mono"
          data-task-name={log.taskName || ''}
          data-log-level={log.level}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                style={{
                  color: ls.color,
                  fontWeight: 600,
                  width: LEVEL_COL_PX,
                  fontSize: 10.5,
                  letterSpacing: '0.02em',
                }}
                className="cursor-default whitespace-nowrap"
              >
                {log.stderr ? 'ERR ' : ls.label}
              </span>
            </TooltipTrigger>
            <TooltipContent>{log.stderr ? 'STDERR' : ls.label}</TooltipContent>
          </Tooltip>
          {showTaskNames && (
            log.taskName ? (
              <span
                title={log.taskName}
                style={{
                  color: taskColor(log.taskName) || TERMINAL_COLOR.taskFallback,
                  fontWeight: 500,
                  maxWidth: MAX_TASK_NAME_COLS * MONO_CHAR_PX,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                [{log.taskName}]
              </span>
            ) : (
              <span />
            )
          )}
          <span className="whitespace-pre-wrap break-words text-terminal-foreground">
            {renderHighlightedContent(log.content, searchText)}
          </span>
        </div>
      );
    },
    [filtered, offsets, showTaskNames, searchText],
  );

  return (
    // v2 (2026-09, 选区高亮): 挂 log-viewer 类，供 index.css 覆盖深色底上的 ::selection
    <div className="log-viewer flex h-full flex-col bg-terminal text-terminal-foreground">
      {/* v2 (2026-12): 工具栏拆为两行：上行筛选 + 连接状态，下行操作 + 统计；
          控件统一用终端暗色描边，避免页面白底按钮/蓝色 Toggle 在深色面板里突兀发光 */}
      {/* v8 (2026-12): 控件统一换成官方 Button/Badge/ToggleGroup/InputGroup/Combobox，
          颜色覆盖为 --terminal-* 语义变量（terminal-foreground 半透明悬停/选中），
          浅色主题下不再出现白色按钮/蓝色 Toggle 在黑色终端里发光的问题。 */}
      {/* v11 (2026-12，参考 Prefect 3 Flow Run Logs + 本轮规格): 工具栏保持两行（筛选/连接状态 +
          操作/行数），增大内边距与控件间距；所有图标统一 Lucide 1.75 线宽；正文 12px Geist Mono。
          仍保留 --terminal 固定深色锚点，使终端在浅/深主题下都有稳定的日志阅读面。 */}
      {/* v10 (2026-12-18，Apple Terminal × Linear 日志面板):
          用户指出 v9 仍“非常 AI”。工具栏从多组描边 badge/控件收敛为「安静胶囊」：
          - 第一行：任务过滤 + 级别胶囊轨道（保留多选语义与 aria-pressed，不改成单选而丢功能）+ 胶囊搜索；
          - 第二行：安静文字按钮（清空/复制/导出/任务名）+ 状态点文字 + 行数，不再使用描边 Badge；
          - 固定深色 --terminal 锚点在浅/深主题保持一致，语义色只做小点/文字。 */}
      <div className="flex shrink-0 flex-col gap-2.5 border-b border-terminal-border/80 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {selectedTaskId ? (
            <span className="inline-flex h-8 max-w-64 items-center gap-1.5 rounded-full bg-terminal-foreground/[0.07] pr-1 pl-2.5 text-xs text-terminal-foreground">
              <Filter strokeWidth={1.75} className="size-3.5 shrink-0 text-terminal-muted" aria-hidden="true" />
              <span className="max-w-56 truncate font-mono text-[11px]">{formatTaskFilterLabel(selectedTaskId)}</span>
              {onClearTaskFilter && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="清除任务筛选"
                  title="清除任务筛选"
                  onClick={onClearTaskFilter}
                  className="size-6 rounded-full text-terminal-muted hover:bg-terminal-foreground/10 hover:text-terminal-foreground"
                >
                  <X strokeWidth={1.75} className="size-3.5" aria-hidden="true" />
                </Button>
              )}
            </span>
          ) : (
            <Combobox
              options={taskOptions}
              value={taskFilter ?? ''}
              onChange={(value) => setTaskFilter(value || undefined)}
              placeholder="按任务过滤"
              searchPlaceholder="搜索任务名"
              emptyText="无匹配任务"
              aria-label="按任务过滤"
              clearable
              className="h-8 w-40 rounded-full border-transparent bg-terminal-foreground/[0.06] px-3 text-xs font-normal text-terminal-foreground hover:bg-terminal-foreground/10 hover:text-terminal-foreground [&_span.text-muted-foreground]:text-terminal-muted"
            />
          )}

          {/* 多选级别筛选保留 ToggleGroup 语义，视觉上合并为一个胶囊轨道（Apple segmented 语言） */}
          <ToggleGroup
            type="multiple"
            value={levelFilter}
            onValueChange={(values) => setLevelFilter(values as LogLevel[])}
            aria-label="按级别过滤"
            className="flex flex-wrap items-center gap-0.5 rounded-full bg-terminal-foreground/[0.06] p-0.5"
          >
            {ALL_LEVELS.map((lv) => {
              const style = LEVEL_STYLE[lv];
              const count = levelStats[lv];
              return (
                <ToggleGroupItem
                  key={lv}
                  value={lv}
                  variant="outline"
                  size="sm"
                  className="group/toggle h-7 gap-1.5 rounded-full border-0 bg-transparent px-2.5 font-mono text-[11px] font-medium text-terminal-muted shadow-none hover:bg-terminal-foreground/10 hover:text-terminal-foreground data-[state=on]:bg-terminal-foreground/[0.12] data-[state=on]:text-terminal-foreground"
                >
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full group-data-[state=off]/toggle:opacity-40"
                    style={{ backgroundColor: style.color }}
                  />
                  {style.label} ({count})
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>

          {/* v10.1: 共享 Input 的 focus-visible:bg-card / hover:bg-secondary 会把终端搜索框变白，
              这里用 important 覆盖回深色终端面；保留焦点 ring（Apple 蓝）与输入文字对比度 */}
          <InputGroup className="ml-auto h-8 w-48 rounded-full border-transparent bg-terminal-foreground/[0.06] hover:bg-terminal-foreground/10 has-[[data-slot=input-group-control]:focus-visible]:bg-terminal-foreground/[0.1]!">
            <InputGroupAddon className="pl-3 text-terminal-muted [&_svg]:size-3.5">
              <Search strokeWidth={1.75} aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              placeholder="搜索日志内容"
              aria-label="搜索日志内容"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className="text-xs text-terminal-foreground placeholder:text-terminal-muted hover:bg-transparent! focus-visible:bg-transparent! md:text-xs"
            />
            {searchText && (
              <InputGroupAddon align="inline-end" className="pr-1">
                <InputGroupButton
                  type="button"
                  size="icon-xs"
                  aria-label="清空搜索"
                  title="清空搜索"
                  onClick={() => setSearchText('')}
                  className="rounded-full text-terminal-muted hover:bg-terminal-foreground/10 hover:text-terminal-foreground"
                >
                  <X strokeWidth={1.75} className="size-3.5" aria-hidden="true" />
                </InputGroupButton>
              </InputGroupAddon>
            )}
          </InputGroup>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={TERMINAL_CONTROL_CLASS}
            onClick={onClear}
          >
            <Trash2 strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
            清空
          </Button>
          {onCopyLogs && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={TERMINAL_CONTROL_CLASS}
              onClick={onCopyLogs}
              disabled={logs.length === 0}
            >
              <Copy strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
              复制
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={TERMINAL_CONTROL_CLASS}
            onClick={handleExport}
            disabled={filtered.length === 0}
          >
            <Download strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
            导出
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(TERMINAL_CONTROL_CLASS)}
            aria-pressed={showTaskNames}
            aria-label={showTaskNames ? '隐藏任务名' : '显示任务名'}
            title={showTaskNames ? '隐藏任务名' : '显示任务名'}
            onClick={() => setShowTaskNames((v) => !v)}
          >
            任务名
          </Button>

          <div className="min-w-0 flex-1" />

          {/* v2 (2026-12): 连接状态真实生命周期；v10: 安静状态点/文字取代描边 Badge */}
          <span
            role="status"
            aria-live="polite"
            className="inline-flex shrink-0 items-center gap-1.5 px-1 text-[11px] text-terminal-muted"
          >
            {streamMeta.spinning ? (
              <Loader2 strokeWidth={1.75} aria-hidden="true" className="size-3 animate-spin" />
            ) : (
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full"
                style={{ backgroundColor: streamMeta.color }}
              />
            )}
            <span>{streamMeta.label}</span>
          </span>

          {failedCount > 0 && (
            <span
              className="inline-flex shrink-0 items-center gap-1 px-1 font-mono text-[11px] tabular-nums"
              style={{ color: LEVEL_STYLE.error.color }}
            >
              <AlertCircle strokeWidth={1.75} className="size-3" aria-hidden="true" />
              {failedCount} 失败
            </span>
          )}

          <span className="shrink-0 px-1 font-mono text-[11px] tabular-nums text-terminal-muted">
            {filtered.length} / {logs.length} 行
          </span>
        </div>
      </div>

      <div
        ref={containerRef}
        className="relative min-h-[120px] flex-1 overflow-hidden bg-terminal"
      >
        {logs.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState
              compact
              icon={Terminal}
              title="暂无日志输出"
              className="text-terminal-foreground [&_[data-slot=empty-icon]]:bg-terminal-foreground/5 [&_[data-slot=empty-icon]]:text-terminal-muted"
            />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState
              compact
              icon={Search}
              title="无匹配日志"
              className="text-terminal-foreground [&_[data-slot=empty-icon]]:bg-terminal-foreground/5 [&_[data-slot=empty-icon]]:text-terminal-muted"
            />
          </div>
        ) : (
          <>
            <div
              ref={outerRef}
              onScroll={handleScroll}
              style={{
                position: 'relative',
                height: listHeight,
                width: '100%',
                overflow: 'auto',
              }}
            >
              <div style={{ position: 'relative', height: totalHeight, width: '100%' }}>
                {renderIndices.map((index) => renderLogRow(index))}
              </div>
            </div>
            {showJumpToBottom && filtered.length > 0 && (
              <div className="absolute right-3 bottom-2">
                {/* v8 (2026-12): 悬浮按钮用官方 secondary 变体：浅色主题是纸白、深色主题是石墨，
                    在固定深色终端上都与背景有足够对比，不再用 primary（浅色主题是纯黑，会融进终端底） */}
                <Button type="button" variant="secondary" size="sm" className="shadow-md" onClick={scrollToBottom}>
                  <ArrowDownToLine strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
                  滚动到底部
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
