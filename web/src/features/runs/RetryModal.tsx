import { useEffect, useMemo, useState } from 'react';
import { RotateCcw, ArrowDown, GitBranch, Terminal, Folder } from 'lucide-react';
import { toast } from 'sonner';
import { useDependencyTree, useRetryRun } from '@/api/runs';
import { StatusBadge } from '@/components/app/status-badge';
import { EmptyState } from '@/components/app/empty-state';
import { PageLoader } from '@/components/app/page-loader';
import { SubmitButton } from '@/components/app/submit-button';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import type { TaskStatus, RetryExecutionStrategy } from '@/types';

interface RetryModalProps {
  open: boolean;
  runId: string;
  taskName: string;
  taskStatus?: TaskStatus;
  taskCommand?: string;
  taskCwd?: string;
  onClose: () => void;
  /** v2 (2026-12-23): 重试请求已成功入队后回调，供页面安排后台完成后的刷新 */
  onRetryStarted?: () => void;
}

/**
 * Issue #72: 重试任务弹窗
 * - 展示原始命令与工作目录（可编辑，仅修改过的值作为 override 提交）
 * - 展示依赖树，可选择是否包含上游依赖
 * - 确认后调用 useRetryRun 触发重试
 *
 * v2 (2026-12) 迁移决策：
 * - AntD Modal → shadcn Dialog（补 Title/Description）；
 * - App.useApp().message → sonner toast；
 * - Input/TextArea/Radio/Switch/Tag/Empty/Spin 全部替换为 shadcn 原语；
 * - 命令/工作目录用 Field + 原生 label 关联（保持 getByLabelText 语义），
 *   执行策略是 2 选 1 → 使用 ToggleGroup（forms 规则：2–7 选项用 ToggleGroup）。
 */
export default function RetryModal({
  open,
  runId,
  taskName,
  taskStatus,
  taskCommand,
  taskCwd,
  onClose,
  onRetryStarted,
}: RetryModalProps) {
  const [includeUpstream, setIncludeUpstream] = useState(false);
  const [executionStrategy, setExecutionStrategy] = useState<RetryExecutionStrategy>('parallel');
  // 命令/cwd 预填原始值，用户可修改；与原值不同才作为 override 提交，未修改则保持后端默认解析
  const [command, setCommand] = useState(taskCommand ?? '');
  const [cwd, setCwd] = useState(taskCwd ?? '');

  // 每次打开弹窗（或切换目标任务）时重置为原始命令/目录，避免沿用上次编辑
  useEffect(() => {
    if (open) {
      setCommand(taskCommand ?? '');
      setCwd(taskCwd ?? '');
    }
  }, [open, taskCommand, taskCwd]);

  const { data: depTree, isLoading: depLoading } = useDependencyTree(
    open ? runId : undefined,
    open ? taskName : undefined,
  );

  const retryRun = useRetryRun();

  const upstreamTasks = useMemo(() => {
    if (!depTree?.tree) return [];
    return depTree.tree.filter((n) => n.upstream_of_target && n.name !== taskName);
  }, [depTree, taskName]);

  const tasksToRerun = useMemo(() => {
    const tasks = [taskName];
    if (includeUpstream) {
      tasks.push(...upstreamTasks.map((t) => t.name));
    }
    return tasks;
  }, [taskName, includeUpstream, upstreamTasks]);

  const handleConfirm = async () => {
    // 仅提交用户修改过的值：未修改时不发 override，避免覆盖后端对模板/默认目录的解析
    const commandOverrides = taskCommand !== undefined && command !== taskCommand ? { [taskName]: command } : undefined;
    const cwdOverrides = cwd !== (taskCwd ?? '') ? { [taskName]: cwd } : undefined;
    try {
      await retryRun.mutateAsync({
        runId,
        tasks: tasksToRerun,
        include_upstream: includeUpstream,
        command_overrides: commandOverrides,
        cwd_overrides: cwdOverrides,
        retry_execution_strategy: executionStrategy,
      });
      toast.success(`已触发重试（${tasksToRerun.length} 个任务）`);
      onRetryStarted?.();
      onClose();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '重试触发失败';
      toast.error(msg);
    }
  };

  const handleClose = () => {
    setIncludeUpstream(false);
    setExecutionStrategy('parallel');
    setCommand(taskCommand ?? '');
    setCwd(taskCwd ?? '');
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
    >
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RotateCcw strokeWidth={1.75} aria-hidden="true" className="size-4 text-primary" />
            <span>重试任务</span>
          </DialogTitle>
          <DialogDescription className="sr-only">
            查看任务依赖关系并确认重试；可修改命令与工作目录。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {/* 任务信息 */}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">任务</span>
            <span className="font-mono font-medium text-foreground">{taskName}</span>
            {taskStatus && <StatusBadge status={taskStatus} />}
          </div>

          {/* 命令（可编辑，仅提交修改过的值） */}
          {taskCommand !== undefined && (
            <Field>
              <FieldLabel htmlFor="retry-command" className="gap-1.5">
                <Terminal strokeWidth={1.75} aria-hidden="true" className="size-3 text-muted-foreground" />
                命令
              </FieldLabel>
              <Textarea
                id="retry-command"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                rows={2}
                className="min-h-16 font-mono text-xs"
              />
              <FieldDescription className="text-xs">可修改，按修改后的命令重跑</FieldDescription>
            </Field>
          )}

          {/* 工作目录（可编辑，仅提交修改过的值） */}
          {taskCommand !== undefined && (
            <Field>
              <FieldLabel htmlFor="retry-cwd" className="gap-1.5">
                <Folder strokeWidth={1.75} aria-hidden="true" className="size-3 text-muted-foreground" />
                工作目录
              </FieldLabel>
              <Input
                id="retry-cwd"
                value={cwd}
                onChange={(e) => setCwd(e.target.value)}
                placeholder="默认工作目录"
                className="font-mono text-xs"
              />
              <FieldDescription className="text-xs">留空表示按任务默认目录</FieldDescription>
            </Field>
          )}

          {/* 依赖树 */}
          {depLoading ? (
            <PageLoader label="加载依赖关系…" className="py-6" />
          ) : depTree && depTree.tree.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <GitBranch strokeWidth={1.75} aria-hidden="true" className="size-3" />
                <span>依赖关系</span>
              </div>
              <div className="overflow-hidden rounded-lg border border-border">
                {depTree.tree.map((node) => {
                  const isTarget = node.name === taskName;
                  const isUpstream = node.upstream_of_target && !isTarget;
                  return (
                    <div
                      key={node.name}
                      className={cn(
                        'flex items-center gap-2 border-b border-border px-3 py-1.5 text-xs last:border-b-0',
                        isTarget && 'bg-primary/5',
                        isUpstream && includeUpstream && 'bg-success/5',
                      )}
                      style={{ paddingLeft: `${12 + node.level * 16}px` }}
                    >
                      {isTarget ? (
                        <Badge
                          variant="outline"
                          className="border-primary/25 bg-primary/10 text-primary"
                        >
                          目标
                        </Badge>
                      ) : isUpstream ? (
                        <Badge
                          variant="outline"
                          className={cn(
                            includeUpstream
                              ? 'border-success/25 bg-success/10 text-success'
                              : 'border-border bg-muted text-muted-foreground',
                          )}
                        >
                          上游
                        </Badge>
                      ) : (
                        <span aria-hidden="true" className="inline-block w-8" />
                      )}
                      <span
                        className={cn(
                          'font-mono',
                          isTarget ? 'font-semibold text-foreground' : 'text-muted-foreground',
                        )}
                      >
                        {node.name}
                      </span>
                      {isUpstream && includeUpstream && (
                        <ArrowDown strokeWidth={1.75}
                          aria-hidden="true"
                          className="size-2.5 -rotate-90 text-success"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <EmptyState compact title="无依赖关系" />
          )}

          {/* 包含上游依赖开关 */}
          {upstreamTasks.length > 0 && (
            <Field
              orientation="horizontal"
              className="rounded-lg border border-border bg-muted/30 px-3 py-2"
            >
              <FieldContent>
                <FieldLabel
                  htmlFor="retry-include-upstream"
                  className="text-sm font-medium text-foreground"
                >
                  包含上游依赖
                </FieldLabel>
                <FieldDescription className="text-xs">
                  将同时重跑 {upstreamTasks.length} 个上游任务
                </FieldDescription>
              </FieldContent>
              <Switch
                id="retry-include-upstream"
                checked={includeUpstream}
                onCheckedChange={setIncludeUpstream}
                aria-label="包含上游依赖"
              />
            </Field>
          )}

          {/* 执行策略选择 */}
          {tasksToRerun.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2">
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground">执行策略</span>
                <span className="text-xs text-muted-foreground">
                  多个任务时按依赖关系并行或顺序执行
                </span>
              </div>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                spacing={2}
                value={executionStrategy}
                onValueChange={(value) => {
                  // Radix ToggleGroup 取消选中时返回空串，这里忽略以避免策略变为非法值
                  if (value) setExecutionStrategy(value as RetryExecutionStrategy);
                }}
                aria-label="执行策略"
              >
                <ToggleGroupItem value="parallel">并行</ToggleGroupItem>
                <ToggleGroupItem value="sequential">顺序</ToggleGroupItem>
              </ToggleGroup>
            </div>
          )}

          {/* 将重跑的任务列表 */}
          <div className="flex flex-col gap-1.5">
            <div className="text-xs text-muted-foreground">将重跑以下任务：</div>
            <div className="flex flex-wrap gap-1.5">
              {tasksToRerun.map((t) => (
                <Badge
                  key={t}
                  variant="outline"
                  className={cn(
                    'font-mono text-[11px]',
                    t === taskName
                      ? 'border-primary/25 bg-primary/10 text-primary'
                      : 'border-success/25 bg-success/10 text-success',
                  )}
                >
                  {t}
                </Badge>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            disabled={retryRun.isPending}
          >
            取消
          </Button>
          <SubmitButton
            type="button"
            pending={retryRun.isPending}
            onClick={handleConfirm}
          >
            {!retryRun.isPending && (
              <RotateCcw strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
            )}
            确认重试
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
