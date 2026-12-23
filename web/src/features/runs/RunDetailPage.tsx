import { useCallback, useMemo, useState, useRef, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  XCircle,
  RefreshCw,
  AlertCircle,
  Loader2,
  Bug,
  Package,
  PanelLeftOpen,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  hasActiveRetryVersions,
  useRun,
  useCancelRun,
  useRunConsole,
  usePipelineSnapshot,
  useRetryVersions,
  useResultPage,
} from '@/api/runs';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/app/status-badge';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { EmptyState } from '@/components/app/empty-state';
import { ErrorState } from '@/components/app/error-state';
import LogViewer from './LogViewer';
import TaskTree from './TaskTree';
import RunStagePanel from './RunStagePanel';
import ResultViewer from './ResultViewer';
import RetryModal from './RetryModal';
import RetryVersionsDrawer from './RetryVersionsDrawer';
import ArtifactsDrawer from './ArtifactsDrawer';
import { useSSELogs } from './hooks/useSSELogs';
import { mergePhaseAndTaskLogs, parsePhaseLogEntries } from './consoleLog';
import { stripTerminalControl } from './logText';
import type { RunResponse, TaskStatus, TaskYAML } from '@/types';
import type { LogEntry } from './hooks/useSSELogs';
import { cn } from '@/lib/utils';

/** 计算任务进度 */
function calcProgress(run: RunResponse | undefined) {
  if (!run?.tasks?.length) return { done: 0, total: 0, failed: 0, running: 0 };
  let done = 0, failed = 0, running = 0;
  for (const t of run.tasks) {
    if (t.status === 'success' || t.status === 'skipped') done++;
    else if (t.status === 'failed' || t.status === 'cancelled') { done++; failed++; }
    else if (t.status === 'running') running++;
  }
  return { done, total: run.tasks.length, failed, running };
}

/** 终态任务状态集合 */
const TERMINAL_TASK_STATUS: Record<string, boolean> = {
  success: true, failed: true, skipped: true, cancelled: true,
};

/**
 * 将 SSE 推送的任务状态合并到 run 数据中。
 * Issue #61: useRun 每 3s refetch 会覆盖 queryClient 缓存中的 SSE 更新，
 * 因此在组件层用 useMemo 重新合并，确保 UI 始终反映最新状态。
 * 防护：服务端已是终态时不回退到非终态的 SSE 状态（SSE 断连重连期间可能过期）。
 */
function mergeTaskStatuses(run: RunResponse | undefined, statusMap: Record<string, TaskStatus>): RunResponse | undefined {
  if (!run || !statusMap || !Object.keys(statusMap).length) return run;
  let changed = false;
  const tasks = run.tasks.map((t) => {
      const newStatus = statusMap[t.task_name];
      if (!newStatus || newStatus === t.status) return t;
      // Issue #99: 服务端已是终态时，不回退到任何 SSE 状态（含过期的终态），
      // 避免手动切换最终版本后，陈旧 SSE 覆盖任务状态。
      if (TERMINAL_TASK_STATUS[t.status]) return t;
      changed = true;
      return { ...t, status: newStatus };
    });
  return changed ? { ...run, tasks } : run;
}

/** 把毫秒格式化为 mm:ss / hh:mm:ss */
function formatDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * 运行时间的本地可读格式（v11 2026-12 新增）
 *
 * 为什么新增：
 * - 页头元信息参考 Prefect/Vercel 明细页展示完整的开始时间（YYYY-MM-DD HH:mm:ss），
 *   让用户不必悬浮 tooltip 也能读出时间；使用本地时区与 24 小时制，补齐前导零。
 */
function formatRunTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 运行详情页面 */
export default function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data: rawRun, isLoading: runLoading } = useRun(id);
  // 历史运行必须用执行时的快照，禁止回退到当前 pipeline 文件
  // （否则更新 pipeline 文件会影响历史数据的结构树展示 — Issue #57）
  const { data: snapshotPipeline, isLoading: snapshotLoading, error: snapshotError } = usePipelineSnapshot(id);
  const pipeline = snapshotPipeline;
  const cancelRun = useCancelRun();
  const queryClient = useQueryClient();

  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [debugVisible, setDebugVisible] = useState(false);
  const [artifactsOpen, setArtifactsOpen] = useState(false);

  // Issue #154: 结果页状态 — pipeline 完成后自动拉取
  const [resultViewVisible, setResultViewVisible] = useState(false);
  const isTerminal = rawRun && rawRun.status !== 'running' && rawRun.status !== 'pending';
  const shouldFetchResult = resultViewVisible || isTerminal;
  const { data: resultPage } = useResultPage(shouldFetchResult ? id : undefined);

  // Issue #72: 右键重试相关状态
  const [retryTaskName, setRetryTaskName] = useState<string | null>(null);
  const [versionsTaskName, setVersionsTaskName] = useState<string | null>(null);

  // Issue #72: 拉取重试版本数据（用于显示重试数徽标 + 版本管理）
  const { data: retryVersions } = useRetryVersions(id);

  // Issue #72: 构建各任务的重试版本数映射（排除 v0 原始版本，只计重试次数）
  const retryCounts = useMemo(() => {
    if (!retryVersions?.task_retries) return {};
    const map: Record<string, number> = {};
    for (const [taskName, retries] of Object.entries(retryVersions.task_retries)) {
      if (retries) {
        const retryCount = retries.filter((r) => r.retry_version > 0).length;
        if (retryCount > 0) map[taskName] = retryCount;
      }
    }
    return map;
  }, [retryVersions]);

  // Issue #72: 从快照中查找任务定义（用于获取原始命令）
  const findTaskDef = useMemo(() => {
    return (taskId: string): TaskYAML | undefined => {
      if (!pipeline) return undefined;
      // taskId 格式为 "subpipeline.task"
      const dotIdx = taskId.indexOf('.');
      if (dotIdx < 0) {
        return pipeline.tasks?.find((t) => t.name === taskId);
      }
      const subName = taskId.slice(0, dotIdx);
      const taskName = taskId.slice(dotIdx + 1);
      const sub = pipeline.pipelines?.find((s) => s.name === subName);
      return sub?.tasks.find((t) => t.name === taskName);
    };
  }, [pipeline]);

  // SSE 日志（始终连接 — running 时实时推送，completed 时一次全推完 done）
  const sseResult = useSSELogs(id);

  // 日志：SSE 直接提供，无 SSE/REST 切换
  const baseLogs = sseResult.logs;

  // Issue #61: 在组件层合并 SSE 状态，避免 useRun 3s refetch 覆盖 SSE 实时更新
  // （原先的 useEffect 写 queryClient 缓存会被下一次 refetch 覆盖，导致状态不更新）
  const run = useMemo(
    () => mergeTaskStatuses(rawRun, sseResult.taskStatusMap ?? {}),
    [rawRun, sseResult.taskStatusMap],
  );

  const isLive = run?.status === 'running' || run?.status === 'pending';

  const wasLiveRef = useRef(false);
  useEffect(() => {
    if (isLive) {
      wasLiveRef.current = true;
    } else if (wasLiveRef.current && run) {
      setResultViewVisible(true);
      wasLiveRef.current = false;
    }
  }, [isLive, run]);

  // Debug 模式：拉取 console.log 并合并 phase 日志
  const { data: consoleData } = useRunConsole(debugVisible ? id : undefined, 500);

  // v2 (2026-09): phase 日志解析与任务日志插入统一由 consoleLog 工具处理，
  // 任务输出不再整体堆在流水线结束之后，而是插回各自任务的 phase 块。
  const logs = useMemo(() => {
    if (!debugVisible || !consoleData?.content) return baseLogs;
    const phaseLogs: LogEntry[] = parsePhaseLogEntries(consoleData.content).map((entry, i) => ({
      // phase 条目用负数 seq，避免与 SSE 的全局自增 seq 冲突
      seq: -(i + 1),
      taskName: `__phase__${entry.phase}`,
      content: entry.content,
      timestamp: entry.timestamp,
    }));
    return mergePhaseAndTaskLogs(phaseLogs, baseLogs);
  }, [baseLogs, debugVisible, consoleData?.content]);

  const connected = sseResult.connected;
  const clearLogs = sseResult.clearLogs;

  // v2 (2026-12-23): 重试完成后自动刷新运行详情。
  // 为什么需要：重试在后台执行，POST /retry 立即返回；旧实现只在触发瞬间失效一次查询，
  // 后台完成时既没有轮询也没有 SSE 推送，失败原因提示、状态徽章、任务树和日志会一直停在旧结果。
  const hasActiveRetry = useMemo(
    () => hasActiveRetryVersions(retryVersions),
    [retryVersions],
  );

  const retryRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRetryRef = useRef(hasActiveRetry);
  activeRetryRef.current = hasActiveRetry;
  const reconnectLogsRef = useRef(sseResult.reconnect);
  reconnectLogsRef.current = sseResult.reconnect;

  const refreshAfterRetry = useCallback(() => {
    if (!id) return;
    queryClient.invalidateQueries({ queryKey: ['run', id] });
    queryClient.invalidateQueries({ queryKey: ['retryVersions', id] });
    queryClient.invalidateQueries({ queryKey: ['runs'] });
    queryClient.invalidateQueries({ queryKey: ['runStats'] });
    // 重试仍在执行时不打断当前日志流；等终态刷新后再重连，才能读到自动选中版本的 task.log
    if (!activeRetryRef.current) reconnectLogsRef.current?.();
  }, [id, queryClient]);

  const scheduleRetryRefresh = useCallback(
    (delay: number) => {
      if (retryRefreshTimerRef.current !== null) clearTimeout(retryRefreshTimerRef.current);
      retryRefreshTimerRef.current = setTimeout(() => {
        retryRefreshTimerRef.current = null;
        refreshAfterRetry();
      }, delay);
    },
    [refreshAfterRetry],
  );

  const wasRetryActiveRef = useRef(false);
  useEffect(() => {
    if (wasRetryActiveRef.current && !hasActiveRetry) {
      // 400ms 窗口：重试记录终态与后端自动选中版本/重算 run 落库之间可能有短暂间隔
      scheduleRetryRefresh(400);
    }
    wasRetryActiveRef.current = hasActiveRetry;
  }, [hasActiveRetry, scheduleRetryRefresh]);

  const handleRetryStarted = useCallback(() => {
    // 快速命令可能在首轮轮询前就结束、观察不到运行中状态，因此安排一次延迟兜底刷新
    scheduleRetryRefresh(1200);
  }, [scheduleRetryRefresh]);

  useEffect(
    () => () => {
      if (retryRefreshTimerRef.current !== null) {
        clearTimeout(retryRefreshTimerRef.current);
        retryRefreshTimerRef.current = null;
      }
    },
    [],
  );

  // 进度与耗时（使用服务端计算的 duration_ms，避免客户端时钟偏差）
  const progress = useMemo(() => calcProgress(run), [run]);
  const durationMs = run?.duration_ms ?? null;

  const handleCancel = async () => {
    if (!id) return;
    try {
      await cancelRun.mutateAsync(id);
      toast.success('已取消运行');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '取消失败';
      toast.error(msg);
    }
  };

  const handleRefresh = () => {
    queryClient.invalidateQueries({ queryKey: ['run', id] });
  };

  const handleCopyLogs = async () => {
    if (logs.length === 0) {
      toast.warning('暂无日志可复制');
      return;
    }
    // v2 (2026-12): 复制内容与终端所见一致（剥离 ANSI / 控制字符），避免把乱码带给用户
    const text = logs
      .map((l) => {
        const content = stripTerminalControl(l.content);
        return l.taskName ? `[${l.taskName}] ${content}` : content;
      })
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`已复制 ${logs.length} 行日志`);
    } catch {
      toast.error('复制失败，请检查浏览器权限');
    }
  };

  if (runLoading) {
    // v8 (2026-12): 首屏加载改用官方 Skeleton 拼出页头 + 双面板骨形，避免居中转圈造成布局跳动
    return (
      <div className="flex h-full flex-col gap-6 bg-background p-8" aria-busy="true">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-8 w-64" />
        </div>
        <div className="flex min-h-0 flex-1 gap-3">
          <Skeleton className="hidden h-full w-60 shrink-0 rounded-2xl sm:block" />
          <Skeleton className="h-full min-h-0 flex-1 rounded-2xl" />
        </div>
        <span className="sr-only">加载运行详情…</span>
      </div>
    );
  }
  if (!run) return <div className="p-8 text-sm text-muted-foreground">运行不存在</div>;

  const canCancel = run.status === 'running' || run.status === 'pending';

  // v8 (2026-12): 日志/结果面板在两个布局分支（树收起/展开）复用同一份 JSX，避免重复传参与样式漂移
  const logPanel =
    resultViewVisible && resultPage ? (
      <ResultViewer data={resultPage} />
    ) : (
      <LogViewer
        logs={logs}
        connected={connected}
        streamState={sseResult.streamState}
        runActive={isLive}
        onClear={clearLogs}
        selectedTaskId={selectedTaskId}
        onClearTaskFilter={() => setSelectedTaskId(null)}
        failedCount={progress.failed}
        onCopyLogs={handleCopyLogs}
      />
    );

  return (
    <div className="flex h-full flex-col bg-background">
      {/* v13 (2026-12-23): 页头保持 32px 页边距；下方工作区横向铺满，
          让任务树成为贴靠内容区左缘的全高侧边栏，而不是浮在页内边距里的圆角卡片。 */}
      <div className="flex shrink-0 flex-col gap-6 px-8 pt-8 pb-6">
      {/* v3 (2026-12): 页头去掉大卡片边框，改为平直页头（面包屑 + mono 运行名 + 状态/进度/耗时 + 右侧操作） */}
      {/* v8 (2026-12): 标题/间距对齐 PageHeader 刻度（text-2xl/600 + tracking-tight）；标题行需同时容纳
          状态、进度与耗时徽标，因此保留自定义标题行结构，动作纽与 PageHeader 一致右置。 */}
      <div className="shrink-0">
        <Breadcrumb className="mb-3">
          <BreadcrumbList className="text-[13px] text-muted-foreground">
            <BreadcrumbItem>
              <BreadcrumbLink asChild className="text-muted-foreground transition-colors hover:text-foreground">
                <Link to="/runs">运行历史</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            {/* v2 (2026-09): 面包屑展示所属流水线，运行名留给 h1，避免两个名字都无标签地并排 */}
            <BreadcrumbItem>
              <Tooltip>
                <TooltipTrigger asChild>
                  <BreadcrumbPage className="cursor-default text-muted-foreground">
                    {run.pipeline_name}
                  </BreadcrumbPage>
                </TooltipTrigger>
                <TooltipContent>{run.id}</TooltipContent>
              </Tooltip>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        {/* Issue #113: 常用操作收拢到标题左侧图标区 */}
        {/* v2 (2026-09): 头部重排 — 标题优先（左），操作区右置；切换按钮固定文案+aria-pressed，消除宽度抖动 */}
        {/* v3 (2026-09): 任务树开关移入树面板头部（控制项靠近被控对象）；Debug 保留在此，因其同时影响树与日志两个面板 */}
        {/* v11 (2026-12，参考 Prefect Flow Run 详情 + Vercel/Linear 明细页):
            为什么重排：
            - 第一行只保留 mono 运行名 + 状态徽标（26px / tracking -0.02em），让运行标识成为唯一主标题；
            - 第二行用 12px 元信息承载进度、耗时、开始时间、任务数（图标 1.75 Lucide 线性），
              对应 Prefect 头部「状态 + 时间 + 任务数」的信息顺序，减轻徽标墙；
            - 右侧动作仍保持刷新 icon / Debug / Artifacts / 运行中取消，DOM 顺序仍在标题之后，
              保留全部 aria、工具提示与测试契约。 */}
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <h1
                className="truncate font-mono text-[28px] leading-none font-semibold tracking-[-0.025em] text-foreground"
                title={run.id}
              >
                {run.display_name || run.id.slice(0, 8)}
              </h1>
              <StatusBadge status={run.status} />
              {/* v14 (2026-12-23): 用户反馈失败原因整行 Alert 直接挤占工作区高度。
                  改为标题行内的按需 Popover：默认只保留紧凑的“失败原因”入口，点击后再展示完整原文；
                  仅 failed/partial 展示，历史 success + 旧 error 不会出现误导入口。 */}
              {run.error && (run.status === 'failed' || run.status === 'partial') && (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="gap-1 rounded-full px-2 text-[12px] font-normal text-destructive hover:bg-destructive/10 hover:text-destructive aria-expanded:bg-destructive/10"
                    >
                      <AlertCircle data-icon="inline-start" strokeWidth={1.75} aria-hidden="true" />
                      失败原因
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="min-w-64 w-auto max-w-sm">
                    <PopoverHeader className="gap-0.5">
                      <PopoverTitle className="text-[13px] font-medium text-foreground">
                        失败原因
                      </PopoverTitle>
                    </PopoverHeader>
                    {/* v14: 完整保留服务端返回原文（可能含换行/长路径），限高滚动避免撑破浮层 */}
                    <p className="max-h-60 overflow-y-auto break-words whitespace-pre-wrap text-[13px] leading-relaxed text-muted-foreground">
                      {run.error}
                    </p>
                  </PopoverContent>
                </Popover>
              )}
            </div>
            {/* v10 (2026-12-18，Apple × Vercel/Linear): 元信息收敛为 12.5px muted 文本，不再放图标/彩色胶囊；
                进度条改为细线 + 数字，耗时/开始时间/任务数用间隔点对齐；保留全部工具提示与可访问名称。 */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] leading-5 text-muted-foreground">
              <ProgressBadge
                done={progress.done}
                total={progress.total}
                failed={progress.failed}
                running={progress.running}
                // v3 (2026-09): Issue #113 的 stage 执行图改为进度徽标悬浮内容，头部不再常驻占位
                detail={pipeline ? <RunStagePanel pipeline={pipeline} taskRuns={run.tasks} /> : undefined}
              />
              {durationMs != null && run.started_at && (
                <>
                  <span aria-hidden="true" className="text-muted-foreground/35">·</span>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        tabIndex={0}
                        className="inline-flex items-center gap-1.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                      >
                        <span>耗时</span>
                        <span className="font-mono tabular-nums text-foreground/80">
                          {formatDuration(durationMs)}
                        </span>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {`开始: ${new Date(run.started_at).toLocaleString('zh-CN')}${run.finished_at ? `\n结束: ${new Date(run.finished_at).toLocaleString('zh-CN')}` : ''}`}
                    </TooltipContent>
                  </Tooltip>
                </>
              )}
              {run.started_at && (
                <>
                  <span aria-hidden="true" className="text-muted-foreground/35">·</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span>开始于</span>
                    <span
                      className="font-mono tabular-nums text-foreground/80"
                      title={new Date(run.started_at).toLocaleString('zh-CN')}
                    >
                      {formatRunTime(run.started_at)}
                    </span>
                  </span>
                </>
              )}
              {progress.total > 0 && (
                <>
                  <span aria-hidden="true" className="text-muted-foreground/35">·</span>
                  <span>{progress.total} 个任务</span>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleRefresh}
                  aria-label="刷新"
                  className="rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <RefreshCw aria-hidden="true" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>手动刷新运行状态</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant={debugVisible ? 'default' : 'outline'}
                  aria-pressed={debugVisible}
                  onClick={() => setDebugVisible((v) => !v)}
                >
                  <Bug data-icon="inline-start" aria-hidden="true" strokeWidth={1.75} />
                  Debug
                </Button>
              </TooltipTrigger>
              <TooltipContent>{debugVisible ? '关闭 Debug' : 'Debug'}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setArtifactsOpen(true)}
                >
                  <Package data-icon="inline-start" aria-hidden="true" strokeWidth={1.75} />
                  Artifacts
                </Button>
              </TooltipTrigger>
              <TooltipContent>Artifacts 下载</TooltipContent>
            </Tooltip>
            {canCancel && (
              <ConfirmDialog
                title="确认取消运行？"
                description="取消后本次运行会停止执行，且无法恢复。"
                confirmLabel="确认取消"
                cancelLabel="取消"
                destructive
                trigger={
                  <Button type="button" variant="destructive">
                    {cancelRun.isPending && (
                      <Spinner
                        data-icon="inline-start"
                        role="presentation"
                        aria-label={undefined}
                        aria-hidden="true"
                      />
                    )}
                    <XCircle data-icon="inline-start" aria-hidden="true" strokeWidth={1.75} />
                    取消运行
                  </Button>
                }
                onConfirm={handleCancel}
              />
            )}
          </div>
        </div>
        {/* Issue #113: 右侧新增执行节点顺序面板 */}
        {/* v2 (2026-09): 执行节点面板移到标题下方整行，给 stage 图更宽的展示空间 */}
        {/* v3 (2026-09): 节点面板改为进度徽标悬浮内容（见 ProgressBadge detail），头部恢复紧凑 */}
      </div>

      </div>

      {/* 主内容区：树 + 日志/结果页（可拖拽调整） */}
      <div className="flex min-h-0 flex-1">
        {/* v13 (2026-12-23): 用户反馈收起态竖排文字 rail 仍不像正儿八经的侧边栏。
            改为与全局 Sidebar 收起态一致的 56px 图标轨：全高 sidebar 表面 + hairline 右边线，
            仅顶部 52px 头部区放一个 32px 展开按钮，去掉竖排标签和「整条 rail 都可点」的伪装按钮。 */}
        {treeCollapsed && (
          <aside
            data-testid="task-tree-rail"
            aria-label="任务树侧栏（已收起）"
            className="flex w-14 shrink-0 flex-col items-center border-r border-sidebar-border/70 bg-sidebar/60"
          >
            <div className="flex h-[52px] w-full shrink-0 items-center justify-center border-b border-sidebar-border/60">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="显示任务树"
                    onClick={() => setTreeCollapsed(false)}
                    className="rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <PanelLeftOpen aria-hidden="true" strokeWidth={1.75} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right">显示任务树</TooltipContent>
              </Tooltip>
            </div>
          </aside>
        )}
        {treeCollapsed ? (
          // 树隐藏时，日志占满右侧；保留 16px 侧栏间距与 32px 右/底页边距
          <div className="min-h-0 min-w-0 flex-1 pr-8 pb-8 pl-4">
            <Card className="flex h-full min-h-0 flex-col gap-0 overflow-hidden py-0">
              <CardContent className="min-h-0 flex-1 overflow-hidden p-0">{logPanel}</CardContent>
            </Card>
          </div>
        ) : (
          // v2 (2026-12): AntD Splitter → shadcn Resizable（react-resizable-panels）
          // v4 (2026-12): 按参考收敛回 240px 平直任务树面板（任务名 13px + 状态点 + 耗时并排）
          // v13 (2026-12-23): 任务树不再包 Card，直接作为停靠侧栏铺满左侧；hairline 由 ResizableHandle 承担，
          // 右侧终端 Card 保留，工作区左缘与侧栏贴合、右/底保留 32px 页边距。
          <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
            <ResizablePanel defaultSize={248} minSize={208} maxSize={420}>
              {pipeline ? (
                <TaskTree
                  pipeline={pipeline}
                  taskRuns={run?.tasks}
                  selectedTaskId={selectedTaskId ?? undefined}
                  onSelect={(taskId) => {
                    setResultViewVisible(false);
                    setSelectedTaskId(taskId);
                  }}
                  debugVisible={debugVisible}
                  runId={id}
                  isLive={isLive}
                  taskStatusMap={sseResult.taskStatusMap}
                  onRetry={setRetryTaskName}
                  onShowVersions={setVersionsTaskName}
                  retryCounts={retryCounts}
                  onSelectResult={() => {
                    setResultViewVisible(true);
                    setSelectedTaskId(null);
                  }}
                  resultSelected={resultViewVisible}
                  onCollapse={() => setTreeCollapsed(true)}
                />
              ) : (
                // v13: 快照未就绪时用同款侧栏骨架占位（加载 Skeleton、失败 Alert、空快照 Empty），
                // 避免加载完成后从左卡片跳成停靠侧栏。
                <aside
                  aria-label="任务树侧栏"
                  data-testid="task-tree-sidebar"
                  className="flex h-full min-h-0 flex-col bg-sidebar/60"
                >
                  <header className="flex h-[52px] shrink-0 items-center border-b border-sidebar-border/60 px-3.5">
                    <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground">
                      {run.pipeline_name || '任务树'}
                    </span>
                  </header>
                  <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3">
                    {snapshotLoading ? (
                      <>
                        <span className="text-sm text-muted-foreground">加载历史快照中…</span>
                        <Skeleton className="h-5 w-3/4" />
                        <Skeleton className="h-5 w-2/3" />
                        <Skeleton className="h-5 w-4/5" />
                        <Skeleton className="h-5 w-1/2" />
                      </>
                    ) : snapshotError ? (
                      <ErrorState
                        title="历史快照加载失败"
                        description={
                          snapshotError instanceof Error ? snapshotError.message : '请稍后重试'
                        }
                      />
                    ) : (
                      <EmptyState compact title="暂无快照" description="该运行没有可用的流水线快照。" />
                    )}
                  </div>
                </aside>
              )}
            </ResizablePanel>
            <ResizableHandle className="w-px bg-sidebar-border/70" />
            <ResizablePanel className="min-w-0">
              <div className="h-full min-h-0 pr-8 pb-8 pl-4">
                <Card className="flex h-full min-h-0 flex-col gap-0 overflow-hidden py-0">
                  <CardContent className="min-h-0 flex-1 overflow-hidden p-0">{logPanel}</CardContent>
                </Card>
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        )}
      </div>

      {/* Issue #72: 重试弹窗 */}
      {retryTaskName && id && (
        <RetryModal
          open={retryTaskName !== null}
          runId={id}
          taskName={retryTaskName}
          taskStatus={run.tasks.find((t) => t.task_name === retryTaskName)?.status}
          taskCommand={
            findTaskDef(retryTaskName)?.command ??
            findTaskDef(retryTaskName)?.commands?.join('\n') ??
            findTaskDef(retryTaskName)?.steps?.map(
              (s) => `${s.cd ? `cd ${s.cd} && ` : ''}${s.run}`,
            ).join('\n') ??
            undefined
          }
          taskCwd={findTaskDef(retryTaskName)?.cwd ?? undefined}
          onClose={() => setRetryTaskName(null)}
          onRetryStarted={handleRetryStarted}
        />
      )}

      {/* Issue #72: 重试版本管理抽屉 */}
      {versionsTaskName && id && (
        <RetryVersionsDrawer
          open={versionsTaskName !== null}
          runId={id}
          taskName={versionsTaskName}
          onClose={() => setVersionsTaskName(null)}
          // Issue #99: 切换最终版本后重连 SSE，刷新日志到选中的版本
          onVersionsChanged={sseResult.reconnect}
        />
      )}

      {/* Issue #134: Artifacts 下载抽屉 */}
      {id && (
        <ArtifactsDrawer
          runId={id}
          open={artifactsOpen}
          onClose={() => setArtifactsOpen(false)}
        />
      )}
    </div>
  );
}

/**
 * v10 (2026-12-18): 进度条不再套彩色描边胶囊；细线用前景/语义色，只保留一个安静的 meta 读数。
 * 失败=destructive、完成=foreground、运行中=info、空闲=muted-foreground，均来自语义 token。
 */
/** 任务进度徽标：mini Progress + 文字 + 状态图标
 * v3 (2026-09): 支持 detail 悬浮内容 — 有流水线快照时用 Popover 展示 stage 执行图，
 *   把"进度数字"和"卡在哪一步"就近关联；trigger 含 focus 以保证键盘可达。
 * v4 (2026-12): AntD Progress/Tooltip/Popover 替换为 shadcn Progress/Tooltip/Popover；
 *   有 detail 时使用 Popover（浅底语义 token 表面适合承载 stage 面板），无 detail 时用轻量 Tooltip。
 */
function ProgressBadge({ done, total, failed, running, detail }: { done: number; total: number; failed: number; running: number; detail?: React.ReactNode }) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const safeTotal = Math.max(total, 1);
  const percent = Math.min(100, Math.round((done / safeTotal) * 100));
  const isFailed = failed > 0;
  const isDone = total > 0 && done === total;

  const barClass = isFailed
    ? '[&_[data-slot=progress-indicator]]:bg-destructive'
    : isDone
      ? '[&_[data-slot=progress-indicator]]:bg-foreground'
      : running > 0
        ? '[&_[data-slot=progress-indicator]]:bg-info'
        : '[&_[data-slot=progress-indicator]]:bg-muted-foreground/60';

  // 失败优先显示失败数，否则显示完成比例
  const label = isFailed ? `${failed} 失败` : `${done}/${total}`;

  // 提示文字
  // v2 (2026-09): 运行中数量并入 tooltip，避免头部再挂一个与进度徽标重复的 Tag
  const tooltipText = isFailed
    ? `失败 ${failed} / 总数 ${total}（已处理 ${done}）`
    : isDone
      ? `已完成 ${done} / ${total}`
      : `进行中：已处理 ${done} / ${total}（${percent}%）${running > 0 ? `，运行中 ${running}` : ''}`;

  // v10 (2026-12-18): Apple/Linear 式安静进度读数——1px 细线 + 数字，不用边框/浅底/彩色胶囊；
  // 失败时数字用 destructive 文字，运行中加微型 spinner，其余保持 muted。
  const badge = (
    <span className="inline-flex items-center gap-2 text-[12.5px] text-muted-foreground">
      <Progress
        value={isDone ? 100 : percent}
        aria-label={`运行进度 ${percent}%`}
        className={cn('h-1 w-14 bg-muted', barClass)}
      />
      <span
        className={cn(
          'font-medium tabular-nums',
          isFailed ? 'text-destructive' : isDone ? 'text-foreground/80' : 'text-muted-foreground',
        )}
      >
        {label}
      </span>
      {running > 0 ? (
        <Loader2 strokeWidth={1.75} aria-hidden="true" className="size-3 animate-spin" />
      ) : isFailed ? (
        <AlertCircle strokeWidth={1.75} aria-hidden="true" className="size-3 text-destructive" />
      ) : null}
    </span>
  );

  const trigger = (
    <div
      data-testid="progress-badge"
      role="img"
      tabIndex={0}
      aria-label={`运行进度 ${label}`}
      className="inline-flex cursor-default rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      {badge}
    </div>
  );

  // 无悬浮详情时退化为纯文字提示
  if (!detail) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{trigger}</TooltipTrigger>
        <TooltipContent>{tooltipText}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
      <PopoverTrigger asChild>
        <div
          data-testid="progress-badge"
          role="img"
          tabIndex={0}
          aria-label={`运行进度 ${label}`}
          onPointerEnter={() => setPopoverOpen(true)}
          onPointerLeave={() => setPopoverOpen(false)}
          onFocus={() => setPopoverOpen(true)}
          onBlur={() => setPopoverOpen(false)}
          className="inline-flex cursor-default rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          {badge}
        </div>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        className="w-auto max-w-[560px]"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <div className="text-xs font-medium text-muted-foreground">{tooltipText}</div>
        {detail}
      </PopoverContent>
    </Popover>
  );
}
