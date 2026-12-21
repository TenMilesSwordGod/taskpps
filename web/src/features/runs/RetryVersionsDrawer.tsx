import { useState, useMemo } from 'react';
import { History, Clock, Eye, Star, FileText, XCircle, Folder } from 'lucide-react';
import dayjs from 'dayjs';
import { toast } from 'sonner';
import { useRetryVersions, useSelectRetryReport, useRetryLogs, useCancelRetryRun } from '@/api/runs';
import { useRetrySSELogs } from './hooks/useRetrySSELogs';
import type { RetryLogEntry } from './hooks/useRetrySSELogs';
import { StatusBadge } from '@/components/app/status-badge';
import { EmptyState } from '@/components/app/empty-state';
import { PageLoader } from '@/components/app/page-loader';
import LogViewer from './LogViewer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
import type { LogEntry } from './hooks/useSSELogs';

interface RetryVersionsDrawerProps {
  open: boolean;
  runId: string;
  taskName: string;
  onClose: () => void;
  /** Issue #99: 版本选择变更后回调（用于触发日志重连等刷新） */
  onVersionsChanged?: () => void;
}

function fmtDur(start: string | null, end: string | null): string {
  if (!start || !end) return '-';
  const ms = dayjs(end).diff(dayjs(start));
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m${s % 60}s`;
}

/**
 * Issue #72: 重试版本管理抽屉
 * - 展示任务的原始执行 (v0) 和所有重试版本
 * - 可选择某个版本作为"最终报告"
 * - 可查看每个版本的日志
 *
 * v2 (2026-12) 迁移决策：
 * - AntD Drawer → shadcn Sheet；日志 Modal → shadcn Dialog，均补齐 Title/Description；
 * - App.useApp().message → sonner toast；Tag/Spin/Empty/Tooltip/Button 全部替换为 shadcn 原语；
 * - 所有固定色（blue/red/emerald/gray/purple）改为语义 token（primary/success/destructive/muted）；
 * - 日志 pre 使用终端语义色（bg-terminal/text-terminal-foreground），与 LogViewer 保持一致。
 */
export default function RetryVersionsDrawer({ open, runId, taskName, onClose, onVersionsChanged }: RetryVersionsDrawerProps) {
  const [logRetryId, setLogRetryId] = useState<string | null>(null);
  const [logRetryStatus, setLogRetryStatus] = useState<string | null>(null);

  const { data: versionsData, isLoading } = useRetryVersions(open ? runId : undefined);
  const selectReport = useSelectRetryReport();
  const cancelRetryRun = useCancelRetryRun();

  const retryList = versionsData?.task_retries?.[taskName] ?? [];
  const selectedRetryId = versionsData?.selected?.[taskName] ?? null;

  // 判断当前查看的重试是否正在运行
  const isLogActive = logRetryStatus === 'running' || logRetryStatus === 'pending';

  // 运行中的重试：使用 SSE 流式日志
  const sseResult = useRetrySSELogs(isLogActive ? runId : undefined, isLogActive ? logRetryId : undefined);
  // 已完成的重试：使用 REST 一次性加载
  const { data: logData, isLoading: logLoading } = useRetryLogs(
    !isLogActive && logRetryId ? runId : undefined,
    !isLogActive && logRetryId ? logRetryId : undefined,
  );

  // SSE 日志转换为 LogEntry 格式（供 LogViewer 使用）
  const sseLogs: LogEntry[] = useMemo(
    () => sseResult.logs.map((entry: RetryLogEntry) => ({
      seq: entry.seq,
      taskName: '',
      content: entry.content,
      timestamp: entry.timestamp,
    })),
    [sseResult.logs],
  );

  const handleViewLog = (retryId: string, status: string) => {
    setLogRetryId(retryId);
    setLogRetryStatus(status);
  };

  const handleCloseLog = () => {
    setLogRetryId(null);
    setLogRetryStatus(null);
  };

  const handleSelect = async (retryId: string | null) => {
    try {
      await selectReport.mutateAsync({
        runId,
        retryId: retryId ?? '__original__',
        taskName,
        selectedRetryId: retryId,
      });
      toast.success('已设为最终版本');
      // Issue #99: 通知父组件刷新日志等依赖版本状态的资源
      onVersionsChanged?.();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '设置失败';
      toast.error(msg);
    }
  };

  const handleCancelRetry = async () => {
    try {
      await cancelRetryRun.mutateAsync(runId);
      toast.success('已取消重试');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '取消重试失败';
      toast.error(msg);
    }
  };

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <SheetContent side="right" className="w-full gap-0 sm:max-w-[480px]">
          <SheetHeader>
            <SheetTitle className="flex min-w-0 items-center gap-2">
              <History strokeWidth={1.75} aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span>版本历史</span>
              <span className="max-w-[200px] truncate font-mono text-xs font-normal text-muted-foreground">
                {taskName}
              </span>
            </SheetTitle>
            <SheetDescription className="sr-only">
              查看任务 {taskName} 的原始执行与重试版本，并可将某个版本设为最终报告。
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
            {isLoading ? (
              <PageLoader label="加载版本历史…" className="py-12" />
            ) : retryList.length === 0 ? (
              <EmptyState compact title="暂无版本数据" />
            ) : (
              <div className="flex flex-col gap-3">
                {retryList
                  .slice()
                  .sort((a, b) => b.retry_version - a.retry_version)
                  .map((retry) => {
                    const isOriginal = retry.retry_version === 0;
                    // v0 原始版本：selectedRetryId 为 null 时选中；重试版本：id 匹配时选中
                    const isSelected = isOriginal
                      ? selectedRetryId === null
                      : selectedRetryId === retry.id;
                    const isRunning = retry.status === 'running';
                    const isActive = isRunning || retry.status === 'pending';

                    // v8 (2026-12): 版本条目按官方 Card 语言改回 ring-1 ring-foreground/10 的轻描边，
                    // 选中/失败只叠加语义 ring 与淡底，不再用 2px 实线边框形成「彩色描边块」
                    return (
                      <div
                        key={retry.id}
                        className={cn(
                          // v10 (2026-12-18): 版本卡片不再用红/蓝底色；失败只由状态点+文字表达，
                          // 当前版本用中性 accent 淡底 + 发丝边，和 Apple/Linear 的安静列表一致。
                          'rounded-2xl border bg-card px-4 py-3.5 transition-colors',
                          isSelected
                            ? 'border-border bg-accent/60'
                            : 'border-border/70 hover:border-border',
                        )}
                      >
                        {/* 版本头 */}
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {isOriginal ? '原始版本' : `v${retry.retry_version}`}
                            </span>
                            <StatusBadge status={retry.status} error={retry.error} />
                            {isSelected && (
                              <Badge variant="secondary" className="gap-1 font-normal">
                                <Star strokeWidth={1.75} aria-hidden="true" /> 当前版本
                              </Badge>
                            )}
                            {isOriginal && (
                              <Badge variant="secondary" className="font-normal text-muted-foreground">
                                首次执行
                              </Badge>
                            )}
                          </div>
                          {isActive && (
                            <div className="flex shrink-0 items-center gap-2">
                              <Spinner
                                role="presentation"
                                aria-label={undefined}
                                aria-hidden="true"
                                className="size-4 text-muted-foreground"
                              />
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                onClick={handleCancelRetry}
                                disabled={cancelRetryRun.isPending}
                              >
                                {cancelRetryRun.isPending ? (
                                  <Spinner
                                    data-icon="inline-start"
                                    role="presentation"
                                    aria-label={undefined}
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <XCircle strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
                                )}
                                取消重试
                              </Button>
                            </div>
                          )}
                        </div>

                        {/* 时间 + 耗时 */}
                        <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          {retry.started_at && (
                            <span className="flex items-center gap-1">
                              <Clock strokeWidth={1.75} aria-hidden="true" className="size-3" />
                              {dayjs(retry.started_at).format('MM-DD HH:mm:ss')}
                            </span>
                          )}
                          <span>{fmtDur(retry.started_at, retry.finished_at)}</span>
                          {retry.exit_code != null && (
                            <span
                              className={retry.exit_code === 0 ? 'text-success' : 'text-destructive'}
                            >
                              Exit {retry.exit_code}
                            </span>
                          )}
                        </div>

                        {/* 命令（完整展示，便于核对每次重跑实际执行内容；长命令可滚动） */}
                        {retry.command && (
                          <pre className="mb-2 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/50 px-2 py-1 font-mono text-xs text-muted-foreground">
                            {retry.command}
                          </pre>
                        )}

                        {/* 工作目录（空串表示由执行器决定默认目录，不展示） */}
                        {retry.cwd && (
                          <div className="mb-2 flex items-center gap-1 text-xs text-muted-foreground">
                            <Folder strokeWidth={1.75} aria-hidden="true" className="size-3 shrink-0" />
                            <span className="break-all font-mono" title={retry.cwd}>
                              {retry.cwd}
                            </span>
                          </div>
                        )}

                        {/* 错误信息 */}
                        {retry.error && (
                          <div className="mb-2 truncate text-xs text-destructive" title={retry.error}>
                            {retry.error}
                          </div>
                        )}

                        {/* 操作按钮 */}
                        <div className="flex items-center gap-2">
                          {!isSelected && retry.status !== 'running' && retry.status !== 'pending' && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleSelect(isOriginal ? null : retry.id)}
                                  disabled={selectReport.isPending}
                                >
                                  {selectReport.isPending ? (
                                    <Spinner
                                      data-icon="inline-start"
                                      role="presentation"
                                      aria-label={undefined}
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <Star strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
                                  )}
                                  设为最终版本
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>
                                {isOriginal ? '切回原始版本作为最终报告' : '将此版本设为最终报告'}
                              </TooltipContent>
                            </Tooltip>
                          )}
                          {/* 重试版本查看日志：运行中用 SSE 流式，已完成用 REST */}
                          {!isOriginal && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => handleViewLog(retry.id, retry.status)}
                            >
                              <Eye strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
                              查看日志
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* 日志查看 Modal（v2 2026-12: Modal → Dialog） */}
      <Dialog
        open={logRetryId !== null}
        onOpenChange={(next) => {
          if (!next) handleCloseLog();
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex min-w-0 items-center gap-2">
              <FileText strokeWidth={1.75} aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span>重试日志</span>
              {logRetryId && (
                <span className="truncate font-mono text-xs font-normal text-muted-foreground">
                  {retryList.find((r) => r.id === logRetryId)?.task_name}
                </span>
              )}
              {isLogActive && sseResult.connected && (
                <Badge variant="secondary" className="font-normal text-muted-foreground">
                  实时
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription className="sr-only">
              查看所选重试版本的执行日志；运行中的版本会实时流式刷新。
            </DialogDescription>
          </DialogHeader>
          {isLogActive ? (
            // 运行中：SSE 流式日志 + LogViewer
            <div className="h-[60vh] overflow-hidden rounded-lg border border-border">
              <LogViewer
                logs={sseLogs}
                connected={sseResult.connected}
                onClear={sseResult.clearLogs}
                failedCount={0}
              />
            </div>
          ) : logLoading ? (
            <PageLoader label="加载日志…" className="py-8" />
          ) : logData?.exists ? (
            <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-terminal p-4 font-mono text-xs text-terminal-foreground">
              {logData.content || '(空日志)'}
            </pre>
          ) : (
            <EmptyState compact title="日志文件不存在" />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
