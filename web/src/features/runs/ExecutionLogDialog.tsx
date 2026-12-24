import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/app/empty-state';
import { StatusBadge } from '@/components/app/status-badge';
import { Terminal } from 'lucide-react';
import LogViewer from './LogViewer';
import type { LogEntry, SSEStreamState } from './hooks/useSSELogs';
import type { RunResponse } from '@/types';
import { formatRunDurationMs } from './runTime';

interface ExecutionLogDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  run: RunResponse | undefined;
  logs: LogEntry[];
  connected: boolean;
  streamState: SSEStreamState;
  runActive: boolean;
  /** 从节点小条进入时筛选到该 task；null 表示全部任务 */
  selectedTaskId: string | null;
  onSelectedTaskIdChange: (taskName: string | null) => void;
  onClearLogs: () => void;
}

/**
 * 居中大弹窗查看运行日志（2026-12，用户明确不要侧边抽屉）。
 *
 * 为什么用 Dialog 而不是 Sheet/Drawer：
 * - 日志是横向很长的文本，居中弹窗能提供约 1120px 宽的可读区域；
 * - 关闭后画布状态与滚动位置完全保留；
 * - Radix Dialog 自带焦点陷阱、Esc 关闭与标题关联，避免自造弹窗的可访问性缺口。
 * 日志内容继续复用 LogViewer（虚拟列表 / 任务筛选 / 搜索 / 导出），不另写第二套日志组件。
 */
export default function ExecutionLogDialog({
  open,
  onOpenChange,
  run,
  logs,
  connected,
  streamState,
  runActive,
  selectedTaskId,
  onSelectedTaskIdChange,
  onClearLogs,
}: ExecutionLogDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="execution-log-dialog"
        className="flex h-[min(82vh,760px)] w-[min(1120px,calc(100vw-3rem))] max-w-none flex-col gap-0 overflow-hidden rounded-3xl p-0 sm:max-w-none"
      >
        <DialogHeader className="shrink-0 border-b border-border/70 px-6 py-4 pr-12">
          <DialogTitle>运行日志</DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            {run ? (
              <>
                <span className="font-medium text-foreground/85">{run.pipeline_name}</span>
                <span className="font-mono text-[12px]">{run.display_name || run.id}</span>
                <StatusBadge status={run.status} error={run.error} />
                {typeof run.duration_ms === 'number' ? (
                  <span className="font-mono text-[12px] tabular-nums">
                    耗时 {formatRunDurationMs(run.duration_ms)}
                  </span>
                ) : null}
              </>
            ) : (
              '最近一次执行'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overscroll-contain">
          {run ? (
            <LogViewer
              logs={logs}
              connected={connected}
              streamState={streamState}
              runActive={runActive}
              onClear={onClearLogs}
              selectedTaskId={selectedTaskId}
              onClearTaskFilter={() => onSelectedTaskIdChange(null)}
            />
          ) : (
            <div className="flex h-full items-center justify-center">
              <EmptyState
                compact
                icon={Terminal}
                title="暂无执行日志"
                description="该流水线尚未执行，或运行记录已被清理。"
              />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
