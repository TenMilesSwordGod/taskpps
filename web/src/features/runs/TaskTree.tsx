import { useCallback, useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent, MouseEventHandler, ReactNode } from 'react';
import {
  AlertCircle,
  Layers,
  ChevronRight,
  FileCheck2,
  History,
  PanelLeftClose,
  RotateCcw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

import { useRunConsole } from '@/api/runs';
// v2 (2026-09): phase 解析与 RunDetailPage 共用同一套 console.log 解析器，避免两处逻辑漂移
import { tokenizeConsoleLog } from './consoleLog';
import { taskColor } from './taskColors';
import type { PipelineDetail, TaskStatus, SubPipeline, TaskYAML } from '@/types';

interface TaskRunInfo {
  task_name: string;
  status: TaskStatus;
  exit_code: number | null;
  error?: string | null;
  started_at: string | null;
  finished_at: string | null;
  /** 服务端计算的耗时（毫秒） */
  duration_ms: number | null;
}

interface TaskTreeProps {
  pipeline: PipelineDetail;
  taskRuns?: TaskRunInfo[];
  selectedTaskId?: string;
  onSelect: (taskId: string | null) => void;
  /** 是否展示 system debug log */
  debugVisible?: boolean;
  /** run ID（用于拉取 console.log） */
  runId?: string;
  /** 是否为运行中状态（启用实时计时器） */
  isLive?: boolean;
  /** SSE 推送的任务状态映射（task_name -> latest status） */
  taskStatusMap?: Record<string, TaskStatus>;
  /** Issue #72: 右键重试回调 */
  onRetry?: (taskName: string) => void;
  /** Issue #72: 查看重试版本回调 */
  onShowVersions?: (taskName: string) => void;
  /** Issue #72: 各任务的重试版本数映射 */
  retryCounts?: Record<string, number>;
  /** Issue #154: 选择结果页回调 */
  onSelectResult?: () => void;
  /** Issue #154: 是否选中结果页 */
  resultSelected?: boolean;
  /** v3 (2026-09): 收起任务树回调 — 开关放进树自己的头部，控制项靠近被控对象 */
  onCollapse?: () => void;
}

/** 推断任务类型 */
function inferTaskType(task: TaskYAML): 'command' | 'invoke' | 'steps' | 'git' | 'nexus' {
  if (task.invoke) return 'invoke';
  if (task.steps) return 'steps';
  if (task.git) return 'git';
  if (task.nexus) return 'nexus';
  return 'command';
}

const TYPE_LABEL: Record<string, string> = {
  command: 'CMD', invoke: 'INV', steps: 'STP', git: 'GIT', nexus: 'NEX',
};

/**
 * v2 (2026-12): 迁移到 shadcn/Tailwind v4 后移除所有内联 hex。
 * v3 (2026-12): 类型徽章收敛为中性灰（类型是分类不是状态）；状态改由任务名前彩色小圆点表达。
 * v10 (2026-12-18，Apple × Vercel/Linear 去 AI 感): 参考 Linear 改造“减少彩色图标/胶囊”，
 * 类型不再做小徽章（Badge + 边框 + 浅底），改为一行安静等宽字（CMD/INV/…）；状态点与任务调色保留，
 * 并配合 Tooltip 保留原有“类型/退出码/运行中”说明，不牺牲可读性。
 */
const TASK_STATUS_DOT_CLASS: Record<string, string> = {
  running: 'bg-info animate-pulse',
  success: 'bg-success',
  failed: 'bg-destructive',
  skipped: 'bg-muted-foreground/50',
  cancelled: 'bg-muted-foreground/60',
  pending: 'bg-muted-foreground/40',
} as const;

function fmtDur(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}h${m % 60}min${s % 60}s`;
  if (m > 0) return `${m}min${s % 60}s`;
  return `${s}s`;
}

type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'unknown';

function detectLevel(line: string): LogLevel {
  if (/\[ERROR\]|\[FATAL\]|Traceback|Error:/i.test(line)) return 'error';
  if (/\[WARN\]/i.test(line)) return 'warn';
  if (/\[DEBUG\]/i.test(line)) return 'debug';
  if (/\[INFO\]/i.test(line)) return 'info';
  return 'unknown';
}

/** v2 (2026-12): 日志级别颜色由固定 hex 改为语义 token class */
const LEVEL_TEXT_CLASS: Record<LogLevel, string> = {
  error: 'text-destructive',
  warn: 'text-warning',
  info: 'text-info',
  debug: 'text-muted-foreground',
  unknown: 'text-muted-foreground',
};

const LEVEL_SHORT: Record<LogLevel, string> = {
  error: 'ERR',
  warn: 'WRN',
  info: 'INF',
  debug: 'DBG',
  unknown: 'LOG',
};

interface PhaseGroup {
  scope: 'pipeline' | 'sub' | 'task';
  name: string;
  phase: 'setup' | 'teardown';
  lines: string[];
}

function parsePhaseGroups(content: string): PhaseGroup[] {
  const groups: PhaseGroup[] = [];
  // v2 (2026-09): 同一 (scope, name, phase) 可能被后端重复声明
  // （任务结束后会补发 SUB:SETUP 作用域标签），按首次出现位置合并，
  // 避免树中出现多个同名 SETUP 分组。
  const byKey = new Map<string, PhaseGroup>();
  let currentGroup: PhaseGroup | null = null;

  for (const token of tokenizeConsoleLog(content)) {
    if (token.kind === 'tag') {
      const { scope, name, phase } = token.tag;
      const key = `${scope}:${name}:${phase}`;
      let group = byKey.get(key);
      if (!group) {
        group = { scope, name, phase, lines: [] };
        byKey.set(key, group);
        groups.push(group);
      }
      currentGroup = group;
    } else if (currentGroup) {
      currentGroup.lines.push(token.content);
    }
  }

  return groups;
}

const PHASE_BADGE_LABEL: Record<'setup' | 'teardown', string> = {
  setup: 'SETUP',
  teardown: 'TEAR',
};

/** 紧凑层级任务树 + 可选 system debug log */
const RESULT_PAGE_KEY = '__result_page__';

/**
 * v2 (2026-12): 自建语义树数据模型（替代 AntD Tree DataNode）
 *
 * 为什么不用 AntD Tree：AntD 依赖已整体移除，且它把展开/选中/右键都封装在内部 DOM，
 * 自定义语义与键盘模型困难。这里用最小数据结构描述节点，由本文件渲染 role=tree/treeitem，
 * 行为（展开、选中、右键重试、结果页入口）与原 treeData 一一对应。
 */
interface TreeRow {
  key: string;
  content: ReactNode;
  children?: TreeRow[];
  /** 可选中行（任务/结果页）才设置 aria-selected；sub/phase 仅负责展开折叠 */
  selectable?: boolean;
  selected?: boolean;
  /** 行点击或 Enter/Space 触发；可展开容器默认由外层切换展开态 */
  onActivate?: () => void;
  onContextMenu?: MouseEventHandler<HTMLDivElement>;
  dataTaskId?: string;
  dataStatus?: TaskStatus;
}

interface ContextMenuState {
  x: number;
  y: number;
  taskId: string;
  canRetry: boolean;
  retryCount: number;
}

export default function TaskTree({ pipeline, taskRuns, selectedTaskId, onSelect, debugVisible, runId, isLive, taskStatusMap, onRetry, onShowVersions, retryCounts, onSelectResult, resultSelected, onCollapse }: TaskTreeProps) {
  // SSE 状态更新：合并到 taskRuns 中
  // Issue #61: 防止陈旧的 SSE 状态覆盖服务端更新的终态状态
  // （SSE 断连重连期间 taskStatusMap 可能停留在旧的 running，而服务端已 failed）
  const liveTaskRuns = useMemo(() => {
    if (!taskStatusMap || !Object.keys(taskStatusMap).length || !taskRuns) return taskRuns;
    return taskRuns.map((r) => {
      const newStatus = taskStatusMap[r.task_name];
      if (!newStatus || newStatus === r.status) return r;
      // Issue #99: 服务端已是终态时，不回退到任何 SSE 状态（含过期的终态），
      // 避免手动切换最终版本后，陈旧 SSE 仍覆盖任务树状态。
      const terminal: Record<string, boolean> = { success: true, failed: true, skipped: true, cancelled: true };
      if (terminal[r.status]) return r;
      return { ...r, status: newStatus };
    });
  }, [taskRuns, taskStatusMap]);

  const runMap = useMemo(() => {
    const runs = liveTaskRuns ?? taskRuns;
    if (!runs) return new Map<string, TaskRunInfo>();
    const m = new Map<string, TaskRunInfo>();
    for (const r of runs) m.set(r.task_name, r);
    return m;
  }, [liveTaskRuns, taskRuns]);

  // 拉取 console.log（仅 debugVisible 且 runId 存在时）
  const { data: consoleData } = useRunConsole(
    debugVisible && runId ? runId : undefined,
    500,
  );

  // 解析 phase groups
  const phaseGroups = useMemo(() => {
    if (!debugVisible || !consoleData?.content) return [];
    return parsePhaseGroups(consoleData.content);
  }, [debugVisible, consoleData?.content]);

  // 受控展开状态：初始/切换流水线时默认展开所有子流水线（与旧 AntD Tree expandedKeys 行为一致）
  const [expandedKeys, setExpandedKeys] = useState<string[]>(() =>
    (pipeline.pipelines || []).map((sub) => `sub-${sub.name}`),
  );

  useEffect(() => {
    setExpandedKeys((pipeline.pipelines || []).map((sub) => `sub-${sub.name}`));
  }, [pipeline]);

  const toggleExpand = useCallback((key: string) => {
    setExpandedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }, []);

  // 右键菜单（Issue #72）：记录锚点坐标与目标任务，菜单渲染在树容器外层的 DropdownMenu 中
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const rows = useMemo<TreeRow[]>(() => {
    const subpipelines: SubPipeline[] = pipeline.pipelines || [];

    // Helper: 为 phase group 生成日志行节点
    const buildLogLineRows = (group: PhaseGroup): TreeRow[] =>
      group.lines.map((line, i) => {
        const level = detectLevel(line);
        return {
          key: `__phase__${group.scope}__${group.name}__${group.phase}__${i}`,
          content: (
            <>
              <span className={cn('w-7 shrink-0 font-mono text-[11px] font-semibold', LEVEL_TEXT_CLASS[level])}>
                {LEVEL_SHORT[level]}
              </span>
              <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">{line}</span>
            </>
          ),
        };
      });

    // Helper: 生成 SETUP/TEARDOWN phase 节点（默认折叠，与原 AntD Tree 一致）
    const buildPhaseRow = (group: PhaseGroup): TreeRow => {
      const scopeLabel = group.scope === 'pipeline' ? 'pipeline' : group.name;
      return {
        key: `__phase__${group.scope}__${group.name}__${group.phase}`,
        content: (
          <>
            {/* v10: 系统 SETUP/TEAR 阶段不再用彩色描边 Badge，只是等宽小字 + muted 标签 */}
            <span className="w-9 shrink-0 font-mono text-[11px] font-medium tracking-[0.02em] text-muted-foreground">
              {PHASE_BADGE_LABEL[group.phase]}
            </span>
            <span className="truncate text-xs text-muted-foreground">{scopeLabel} {group.phase}</span>
          </>
        ),
        children: group.lines.length > 0 ? buildLogLineRows(group) : undefined,
      };
    };

    // Lookup helpers for phase groups
    const pipelinePhases = phaseGroups.filter((g) => g.scope === 'pipeline');
    const subPhaseMap = new Map<string, PhaseGroup[]>();
    const taskPhaseMap = new Map<string, PhaseGroup[]>();
    for (const g of phaseGroups) {
      if (g.scope === 'sub') {
        const arr = subPhaseMap.get(g.name) || [];
        arr.push(g);
        subPhaseMap.set(g.name, arr);
      } else if (g.scope === 'task') {
        const arr = taskPhaseMap.get(g.name) || [];
        arr.push(g);
        taskPhaseMap.set(g.name, arr);
      }
    }

    const subRows: TreeRow[] = subpipelines.map((sub) => {
      const subKey = `sub-${sub.name}`;
      const subSetup = subPhaseMap.get(sub.name)?.filter((g) => g.phase === 'setup') || [];
      const subTeardown = subPhaseMap.get(sub.name)?.filter((g) => g.phase === 'teardown') || [];

      const taskRows: TreeRow[] = sub.tasks.map((task) => {
        const taskId = `${sub.name}.${task.name}`;
        const run = runMap.get(taskId);
        const type = inferTaskType(task);
        const isRunning = run?.status === 'running';

        let durStr: string | null = null;
        if (run?.duration_ms != null && run.duration_ms >= 0) {
          durStr = fmtDur(run.duration_ms);
        } else if (run?.started_at && !run?.finished_at) {
          durStr = '…';
        }

        const isSelected = selectedTaskId === taskId;
        const exitCode = run?.exit_code;
        const hasExit = exitCode != null;
        const exitOk = exitCode === 0;
        const exitBad = hasExit && exitCode !== 0;
        const isSkipped = run?.status === 'skipped';

        // v2 (2026-12): nodeTokens 的固定 hex 不再引用，改由语义 token class 表达状态
        // v3 (2026-12): 类型徽章保持中性；状态由独立圆点 + 任务名颜色表达
        const status = run?.status ?? 'pending';
        const statusDotClass = TASK_STATUS_DOT_CLASS[status] ?? TASK_STATUS_DOT_CLASS.pending;

        // Task-level phase groups
        const taskSetup = taskPhaseMap.get(taskId)?.filter((g) => g.phase === 'setup') || [];
        const taskTeardown = taskPhaseMap.get(taskId)?.filter((g) => g.phase === 'teardown') || [];
        const taskPhaseChildren = [...taskSetup.map(buildPhaseRow), ...taskTeardown.map(buildPhaseRow)];

        // Issue #72: 右键重试 — 终态任务均可重试（含 skipped：策略失败导致未运行的任务也需要重试）
        const canRetry = !isLive && !!run;
        const retryCount = retryCounts?.[taskId] ?? 0;

        const typeTooltip = isRunning
          ? '运行中'
          : isSkipped
            ? '已跳过'
            : hasExit
              ? `Exit ${exitCode} — ${exitOk ? '成功' : '失败'}`
              : type;

        const handleContextMenu: MouseEventHandler<HTMLDivElement> | undefined =
          canRetry || retryCount > 0
            ? (e) => {
                e.preventDefault();
                setContextMenu({ x: e.clientX, y: e.clientY, taskId, canRetry, retryCount });
              }
            : undefined;

        return {
          key: taskId,
          selectable: true,
          selected: isSelected,
          dataTaskId: taskId,
          dataStatus: run?.status ?? 'pending',
          // 保留旧 AntD Tree 的「再次点击已选中节点取消筛选」行为
          onActivate: () => onSelect(isSelected ? null : taskId),
          onContextMenu: handleContextMenu,
          children: taskPhaseChildren.length > 0 ? taskPhaseChildren : undefined,
          content: (
            <>
              {/* v3 (2026-12): 与终端任务名同色的细条，帮助在树里快速对应日志任务 */}
              {/* v10: 任务调色细条保留用于与日志任务名对齐，但缩到 2px 宽并降低存在感 */}
              <span
                aria-hidden="true"
                className="h-3 w-0.5 shrink-0 rounded-full opacity-80"
                style={{ backgroundColor: taskColor(taskId) }}
              />
              <span
                aria-hidden="true"
                title={typeTooltip}
                className={cn('size-1.5 shrink-0 rounded-full', statusDotClass)}
              />
              {/* v10 (2026-12-18): 任务类型从灰底描边小胶囊改成安静等宽文本，保留 Tooltip 说明 */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    tabIndex={0}
                    className="w-7 shrink-0 rounded font-mono text-[11px] tracking-[0.04em] text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                  >
                    {TYPE_LABEL[type]}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{typeTooltip}</TooltipContent>
              </Tooltip>
              <span
                className={cn(
                  'min-w-0 truncate text-[13px]',
                  isRunning
                    ? 'font-medium text-foreground'
                    : isSelected
                      ? 'font-medium text-foreground'
                      : exitBad
                        ? 'text-destructive'
                        : isSkipped
                          ? 'text-muted-foreground'
                          : 'text-foreground',
                )}
              >
                {task.name}
              </span>
              {retryCount > 0 && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      tabIndex={0}
                      aria-label={`${retryCount} 个重试版本`}
                      className="shrink-0 rounded font-mono text-[11px] tabular-nums text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                    >
                      {retryCount}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{`${retryCount} 个重试版本`}</TooltipContent>
                </Tooltip>
              )}
              {run?.error && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      tabIndex={0}
                      aria-label={`错误：${run.error}`}
                      className="inline-flex shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                    >
                      <AlertCircle aria-hidden="true" className="size-3 text-destructive" strokeWidth={1.75} />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs whitespace-normal break-words">
                    {run.error}
                  </TooltipContent>
                </Tooltip>
              )}
              <span aria-hidden="true" className="min-w-1 flex-1" />
              {durStr && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      tabIndex={0}
                      className={cn(
                        'shrink-0 rounded font-mono text-[11px] tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
                        isRunning ? 'text-foreground/75' : 'text-muted-foreground',
                      )}
                    >
                      {durStr}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {run?.started_at ? `开始: ${new Date(run.started_at).toLocaleString('zh-CN')}` : ''}
                  </TooltipContent>
                </Tooltip>
              )}
            </>
          ),
        };
      });

      // Sub-level children: SETUP nodes + task nodes + TEARDOWN nodes
      const children: TreeRow[] = [
        ...subSetup.map(buildPhaseRow),
        ...taskRows,
        ...subTeardown.map(buildPhaseRow),
      ];

      return {
        key: subKey,
        content: (
          <>
            {/* v10: 阶段行是安静的分组标题——单色 16px Layers 图标 + 13px muted 名称 + 等宽任务数（无胶囊） */}
            <Layers aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            <span className="min-w-0 truncate text-[13px] font-medium text-muted-foreground">{sub.name}</span>
            <span aria-hidden="true" className="min-w-1 flex-1" />
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
              {sub.tasks.length}
            </span>
          </>
        ),
        children,
      };
    });

    // Pipeline-level SETUP/TEARDOWN as first/last root nodes
    const pipelineSetup = pipelinePhases.filter((g) => g.phase === 'setup').map(buildPhaseRow);
    const pipelineTeardown = pipelinePhases.filter((g) => g.phase === 'teardown').map(buildPhaseRow);

    // Issue #154: 结果页节点（与 SubPipeline 同级）
    const resultRow: TreeRow = {
      key: RESULT_PAGE_KEY,
      selectable: true,
      selected: Boolean(resultSelected),
      content: (
        <>
          <FileCheck2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          <span
            className={cn(
              'truncate text-[13px]',
              resultSelected ? 'font-medium text-foreground' : 'text-foreground',
            )}
          >
            结果页
          </span>
        </>
      ),
      onActivate: () => onSelectResult?.(),
    };

    return [...pipelineSetup, ...subRows, resultRow, ...pipelineTeardown];
  }, [
    pipeline,
    runMap,
    selectedTaskId,
    phaseGroups,
    isLive,
    onSelect,
    retryCounts,
    resultSelected,
    onSelectResult,
  ]);

  /**
   * 树键盘交互（v2 2026-12）
   *
   * 为什么不依赖第三方 tree 组件：AntD 移除后需要自己实现 WAI-ARIA TreeView 的核心键位，
   * 这里把导航收敛在容器 onKeyDown 中，节点只需声明 aria-expanded/aria-level 与 data-key；
   * - ↑/↓/Home/End 在可见节点间移动焦点（折叠子节点不渲染，天然跳过）；
   * - →/← 展开/折叠或进入子节点/回到父节点；
   * - Enter/Space 等同于点击当前行（仅当焦点在 treeitem 本身，避免抢占内部按钮键盘行为）。
   */
  const handleTreeKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const target = e.target as HTMLElement;
    const item = target.closest<HTMLElement>('[role="treeitem"]');
    if (!item) return;
    const tree = e.currentTarget;
    const items = Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]'));
    const index = items.indexOf(item);
    const focusAt = (i: number) => {
      const next = items[i];
      if (next) next.focus();
    };
    const itemKey = item.dataset.key;
    const level = Number(item.getAttribute('aria-level'));

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focusAt(index + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusAt(index - 1);
        break;
      case 'Home':
        e.preventDefault();
        focusAt(0);
        break;
      case 'End':
        e.preventDefault();
        focusAt(items.length - 1);
        break;
      case 'ArrowRight': {
        e.preventDefault();
        const expanded = item.getAttribute('aria-expanded');
        if (expanded === 'false' && itemKey) {
          toggleExpand(itemKey);
        } else if (expanded === 'true') {
          const next = items[index + 1];
          if (next && Number(next.getAttribute('aria-level')) > level) next.focus();
        }
        break;
      }
      case 'ArrowLeft': {
        e.preventDefault();
        const expanded = item.getAttribute('aria-expanded');
        if (expanded === 'true' && itemKey) {
          toggleExpand(itemKey);
        } else {
          const parent = item.parentElement?.closest<HTMLElement>('[role="treeitem"]');
          if (parent) parent.focus();
        }
        break;
      }
      case 'Enter':
      case ' ': {
        // 焦点在内部可交互元素（按钮/复选框等）时交给它们自己处理
        if (target !== item) break;
        e.preventDefault();
        item.querySelector<HTMLElement>('[data-tree-row]')?.click();
        break;
      }
      default:
        break;
    }
  };

  /**
   * 递归渲染节点（v2 2026-12）
   * 说明：用普通渲染函数而非内部组件，避免每次重渲染生成新的组件类型导致整棵子树卸载重挂。
   */
  const renderRows = (list: TreeRow[], level: number): ReactNode =>
    list.map((node) => {
      const hasChildren = Boolean(node.children?.length);
      const isExpanded = expandedKeys.includes(node.key);
      return (
        <li
          key={node.key}
          role="treeitem"
          aria-level={level}
          aria-selected={node.selectable ? Boolean(node.selected) : undefined}
          aria-expanded={hasChildren ? isExpanded : undefined}
          data-key={node.key}
          data-task-id={node.dataTaskId}
          data-status={node.dataStatus}
          tabIndex={0}
          className={cn(
            'rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset',
          )}
        >
          <div
            data-tree-row
            onClick={() => {
              // 容器行（subpipeline/phase）点击切换展开；任务/结果页行触发选中
              if (hasChildren && !node.selectable) toggleExpand(node.key);
              else node.onActivate?.();
            }}
            onContextMenu={node.onContextMenu}
            className={cn(
              // v8 (2026-12): 选中态改用官方 Sidebar 菜单的 accent 变量（bg-sidebar-accent），
              // 与左侧导航的当前项同一种表达，不再自创「浅底 + 左侧墨条」；
              // hover 用官方 accent，和表格/菜单的 hover 语义一致。
              // v10 (2026-12-18，Apple 列表选中态 + Linear 侧栏): 选中只是中性淡底 + 左侧 2px Apple 蓝（ring），
              // 不再整行染成钴蓝；hover 继续用 accent，避免任务树抢走右侧日志的注意力。
              'relative flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-accent/70',
              node.selected &&
                'bg-accent text-accent-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-ring',
            )}
          >
            {hasChildren ? (
              <button
                type="button"
                tabIndex={-1}
                aria-label={isExpanded ? `折叠 ${node.key}` : `展开 ${node.key}`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleExpand(node.key);
                }}
                className="-ml-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <ChevronRight
                  aria-hidden="true"
                  className={cn('size-3.5 transition-transform', isExpanded && 'rotate-90')}
                  strokeWidth={1.75}
                />
              </button>
            ) : (
              <span aria-hidden="true" className="inline-flex size-4 shrink-0" />
            )}
            <div className="flex min-w-0 flex-1 items-center gap-1.5">{node.content}</div>
          </div>
          {hasChildren && isExpanded && (
            <ul role="group" className="mt-0.5 ml-[11px] border-l border-border/70 pl-1.5">
              {renderRows(node.children!, level + 1)}
            </ul>
          )}
        </li>
      );
    });

  // v11 (2026-12): CardHeader 的阶段/任务汇总；仅按当前 pipeline 定义计算，空流水线显示 0
  const stageCount = pipeline.pipelines?.length ?? 0;
  const taskCount = (pipeline.pipelines ?? []).reduce(
    (total, sub) => total + (sub.tasks?.length ?? 0),
    0,
  );

  return (
    // v8 (2026-12): 任务树改为官方 Card 组织（CardHeader 标题 + Separator + CardContent 内的 ScrollArea），
    // 外框阴影/圆角/描边全部交给 Card，和右侧终端 Card 形成统一的双面板工作区。
    <Card className="flex h-full min-h-0 flex-col gap-0 overflow-hidden py-0">
      {/* v10 (2026-12-18，Apple × Vercel/Linear): 面板头只留「流水线名 + 收起按钮」与 12px 阶段统计，
          去掉 v9 的装饰性 Workflow 图标和分隔线，让结构靠留白与字重被感知（Structure felt not seen）。 */}
      <CardHeader className="flex shrink-0 flex-col gap-1 px-4 py-3.5">
        <div className="flex items-center gap-2">
          <span className="truncate text-[14px] font-semibold tracking-[-0.01em] text-foreground">
            {pipeline.name}
          </span>
          <span aria-hidden="true" className="flex-1" />
          {/* v3 (2026-09): 收起按钮放在树面板头部右侧，紧邻被收起的对象 */}
          {onCollapse && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="隐藏任务树"
                  onClick={onCollapse}
                  className="rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <PanelLeftClose aria-hidden="true" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>隐藏任务树</TooltipContent>
            </Tooltip>
          )}
        </div>
        {/* 阶段/任务汇总全部由当前 pipeline 的真实结构计算（不取自运行状态，避免把进度与规模混淆） */}
        <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <span>{stageCount} 个阶段</span>
          <span aria-hidden="true">·</span>
          <span>{taskCount} 个任务</span>
        </div>
      </CardHeader>
      <CardContent className="min-h-0 flex-1 overflow-hidden p-0">
        <ScrollArea className="h-full">
          <div className="px-2 py-2">
            <ul
              role="tree"
              aria-label="任务树"
              data-testid="task-tree"
              onKeyDown={handleTreeKeyDown}
              className="flex flex-col gap-0.5"
            >
              {renderRows(rows, 1)}
            </ul>
          </div>
        </ScrollArea>
      </CardContent>

      {/* Issue #72 / v2 (2026-12): 右键菜单改用 shadcn DropdownMenu（Radix）并受控打开，
          以固定坐标隐形锚点定位，保留菜单语义 role=menu 与键盘可达性 */}
      {contextMenu && (
        <DropdownMenu
          key={`${contextMenu.taskId}-${contextMenu.x}-${contextMenu.y}`}
          open
          modal={false}
          onOpenChange={(next) => {
            if (!next) setContextMenu(null);
          }}
        >
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-hidden="true"
              tabIndex={-1}
              data-testid="task-context-menu-anchor"
              className="pointer-events-none fixed size-px opacity-0"
              style={{ left: contextMenu.x, top: contextMenu.y }}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            side="bottom"
            sideOffset={0}
            className="w-auto min-w-40"
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <DropdownMenuGroup>
              {contextMenu.canRetry && (
                <DropdownMenuItem
                  onSelect={() => {
                    onRetry?.(contextMenu.taskId);
                    setContextMenu(null);
                  }}
                >
                  <RotateCcw strokeWidth={1.75} aria-hidden="true" />
                  重试此任务
                </DropdownMenuItem>
              )}
              {contextMenu.retryCount > 0 && contextMenu.canRetry && <DropdownMenuSeparator />}
              {contextMenu.retryCount > 0 && (
                <DropdownMenuItem
                  onSelect={() => {
                    onShowVersions?.(contextMenu.taskId);
                    setContextMenu(null);
                  }}
                >
                  <History strokeWidth={1.75} aria-hidden="true" />
                  {`重试版本 (${contextMenu.retryCount})`}
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </Card>
  );
}
