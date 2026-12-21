import { useState } from 'react';
import {
  Cpu, MemoryStick, HardDrive, AlertCircle, RefreshCw,
  MonitorSmartphone, ChevronDown, ChevronRight,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';
import { EmptyState } from '@/components/app/empty-state';
import { ErrorState } from '@/components/app/error-state';
import { PageLoader } from '@/components/app/page-loader';
import { DetailList } from '@/components/app/detail-list';
import { cn } from '@/lib/utils';
import type { AgentWithConfig, DiskInfo } from '@/types';
import { useAgentHostInfo } from '@/api/agents';

interface Props {
  open: boolean;
  agent: AgentWithConfig | null;
  onClose: () => void;
}

/** 磁盘折叠阈值：超过则默认折叠，点击展开 */
const DISK_COLLAPSE_THRESHOLD = 6;
const DISK_COLLAPSE_SHOW = 5;

function getOsShortLabel(osRelease: string, system: string): string {
  if (osRelease) {
    const match = osRelease.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
    if (match) return match[1];
  }
  if (system) return system;
  return '—';
}

/**
 * 使用率语义色（2026-12 迁移：原来返回 hex，现返回 Tailwind 语义 token class）
 *
 * 为什么这么写：使用率属于状态语义，阈值映射保持与旧版一致（<60 正常 / <85 警告 / 其余危险），
 * 但颜色全部交给 --success / --warning / --destructive token，暗色模式自动适配。
 */
function percentTextClass(p: number): string {
  if (p < 0) return 'text-muted-foreground';
  if (p < 60) return 'text-success';
  if (p < 85) return 'text-warning';
  return 'text-destructive';
}

function percentBgClass(p: number): string {
  if (p < 60) return 'bg-success';
  if (p < 85) return 'bg-warning';
  return 'bg-destructive';
}

/** 分区标题：小标签 + 右侧可选附加，下方 hairline 分隔 */
function SectionHeader({
  icon, label, extra,
}: { icon: React.ReactNode; label: string; extra?: React.ReactNode }) {
  return (
    <div className="mt-4 flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <span className="inline-flex text-muted-foreground">{icon}</span>
        <span className="text-xs font-semibold tracking-wide text-foreground">{label}</span>
        {extra && <span className="ml-auto">{extra}</span>}
      </div>
      <Separator />
    </div>
  );
}

/** 紧凑磁盘行：挂载点 | 使用率细条 | 已用/总量 */
function DiskRow({ disk }: { disk: DiskInfo }) {
  const pct = disk.percent < 0 ? 0 : disk.percent;
  return (
    <div className="flex items-center gap-2.5 py-1.5">
      <span
        title={disk.mount}
        className="w-[120px] shrink-0 truncate font-mono text-xs text-foreground"
      >
        {disk.mount}
      </span>
      {/* 使用率细条 */}
      <div
        role="progressbar"
        aria-label={`${disk.mount} 使用率`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn('h-full rounded-full transition-[width] duration-200', percentBgClass(pct))}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="shrink-0 text-right font-mono text-[11px] text-muted-foreground">
        {`${disk.used} / ${disk.size}`}
      </span>
      <span className={cn('w-9 shrink-0 text-right text-[11px]', percentTextClass(pct))}>
        {disk.percent >= 0 ? `${pct}%` : '—'}
      </span>
    </div>
  );
}

export default function HostInfoModal({ open, agent, onClose }: Props) {
  const { data, isLoading, isError, refetch, isRefetching } = useAgentHostInfo(
    open ? agent?.agent_id ?? undefined : undefined,
  );
  const [diskExpanded, setDiskExpanded] = useState(false);

  const sourceLabel = data?.source === 'ssh' ? 'SSH 探测' : data?.source === 'agent' ? 'Agent 上报' : '本地';

  // 磁盘折叠逻辑
  const allDisks = data?.disks ?? [];
  const hasManyDisks = allDisks.length > DISK_COLLAPSE_THRESHOLD;
  const visibleDisks = hasManyDisks && !diskExpanded
    ? allDisks.slice(0, DISK_COLLAPSE_SHOW)
    : allDisks;
  const hiddenCount = allDisks.length - DISK_COLLAPSE_SHOW;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader className="gap-2">
          {/* v10 (2026-12-18): 去图标 + 去彩色 Badge；标题 20px/600，在线/来源以状态点+安静文字呈现 */}
          <DialogTitle className="text-[20px] leading-[1.2] font-semibold tracking-[-0.02em] text-foreground">
            主机详情
          </DialogTitle>
          <DialogDescription className="sr-only">
            查看主机的系统、CPU、内存与磁盘探测信息。
          </DialogDescription>
          {agent && (
            <div
              className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] leading-4 text-muted-foreground"
              aria-label="主机状态"
            >
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 rounded-full',
                    agent.connected ? 'bg-success' : 'bg-muted-foreground/40',
                  )}
                />
                {agent.connected ? '在线' : '离线'}
              </span>
              <span aria-hidden="true" className="text-border">·</span>
              <span>{sourceLabel}</span>
            </div>
          )}
        </DialogHeader>

        <div className="flex max-h-[65vh] min-h-0 flex-col gap-1 overflow-y-auto pr-1">
          {isLoading && <PageLoader label="探测中…" className="py-12" />}

          {isError && (
            <ErrorState
              title="主机信息暂不可用"
              description="后端探测失败，请稍后重试或联系管理员。"
              onRetry={() => refetch()}
            />
          )}

          {data && !isLoading && (
            <>
              {data.error && (
                <Alert className="mb-3">
                  <AlertCircle aria-hidden="true" />
                  <AlertTitle>部分信息不可用</AlertTitle>
                  <AlertDescription>{data.error}</AlertDescription>
                </Alert>
              )}

              {/* 系统信息 — 双列紧凑布局 */}
              <SectionHeader icon={<MonitorSmartphone className="size-3.5" />} label="系统" />
              <DetailList
                columns={2}
                items={[
                  {
                    label: '发行版',
                    value: (
                      <span className="font-mono text-xs">
                        {getOsShortLabel(data.os_release, data.kernel.split(' ')[0] || '')}
                      </span>
                    ),
                  },
                  {
                    label: '内核',
                    value: <span className="font-mono text-xs">{data.kernel || '—'}</span>,
                  },
                  {
                    label: '运行时间',
                    value: <span className="font-mono text-xs">{data.uptime || '—'}</span>,
                  },
                  {
                    label: '主机名',
                    value: <span className="font-mono text-xs">{data.hostname || '—'}</span>,
                  },
                  {
                    label: 'Agent ID',
                    value: <span className="font-mono text-xs">{data.agent_id}</span>,
                  },
                  ...(agent
                    ? [
                        {
                          label: '连接地址',
                          value: (
                            <span className="font-mono text-xs">{`${agent.host}:${agent.port}`}</span>
                          ),
                        },
                      ]
                    : []),
                ]}
              />

              {/* CPU */}
              <SectionHeader
                icon={<Cpu className="size-3.5" />}
                label="CPU"
                extra={data.cpu.threads > 0 ? (
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {`${data.cpu.cores > 0 ? `${data.cpu.cores} 核 / ` : ''}${data.cpu.threads} 线程`}
                  </span>
                ) : null}
              />
              <div className="min-w-0 py-1 font-mono text-xs break-words text-foreground">
                {data.cpu.model || '—'}
              </div>

              {/* 内存 */}
              <SectionHeader
                icon={<MemoryStick className="size-3.5" />}
                label="内存"
                extra={data.memory.percent >= 0 ? (
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {`${data.memory.percent}% 已用`}
                  </span>
                ) : null}
              />
              {data.memory.percent >= 0 ? (
                <div className="flex flex-col gap-1 py-1">
                  <div
                    role="progressbar"
                    aria-label="内存使用率"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={data.memory.percent}
                    className="h-1.5 overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className={cn('h-full rounded-full', percentBgClass(data.memory.percent))}
                      style={{ width: `${data.memory.percent}%` }}
                    />
                  </div>
                  <div className="flex justify-between font-mono text-[11px] text-muted-foreground">
                    <span>已用 {data.memory.used || '—'}</span>
                    <span>可用 {data.memory.free || '—'}</span>
                    <span>总计 {data.memory.total || '—'}</span>
                  </div>
                </div>
              ) : (
                <div className="my-1 h-1.5 rounded-full bg-muted" />
              )}

              {/* 磁盘 */}
              <SectionHeader
                icon={<HardDrive className="size-3.5" />}
                label="磁盘"
                extra={
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {`${allDisks.length} 个挂载点`}
                  </span>
                }
              />
              {allDisks.length === 0 ? (
                <EmptyState compact icon={HardDrive} title="无磁盘信息" />
              ) : (
                <>
                  {visibleDisks.map((d, i) => <DiskRow key={i} disk={d} />)}
                  {hasManyDisks && !diskExpanded && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="mt-1 w-fit px-0"
                      onClick={() => setDiskExpanded(true)}
                    >
                      <ChevronRight data-icon="inline-start" />
                      {`展开剩余 ${hiddenCount} 个挂载点`}
                    </Button>
                  )}
                  {hasManyDisks && diskExpanded && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="mt-1 w-fit px-0"
                      onClick={() => setDiskExpanded(false)}
                    >
                      <ChevronDown data-icon="inline-start" />
                      收起
                    </Button>
                  )}
                </>
              )}
            </>
          )}
        </div>

        {data && !isLoading && (
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              disabled={isRefetching}
            >
              <RefreshCw data-icon="inline-start" className={cn(isRefetching && 'animate-spin')} />
              重新探测
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
