import { memo, useState, useCallback } from 'react';
import { toast } from 'sonner';
import type { AgentWithConfig, PendingCommandItem } from '@/types';
import {
  Server, CloudUpload, Loader2, ExternalLink, Clock, Timer, RefreshCw,
  Pencil, Trash2, MoreHorizontal, Info, Settings2,
} from 'lucide-react';
import { useDeployAgent, useUpdateDeployAgent, usePendingCommands, useAgentStatus } from '@/api/agents';
import type { AgentDeployResult } from '@/api/agents';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

interface ServerCardProps {
  agent: AgentWithConfig;
  detectedSystem?: string;
  detectedArch?: string;
  onShowDetail?: (agent: AgentWithConfig) => void;
  onShowRepl?: (agent: AgentWithConfig) => void;
  /** 查看/编辑客户端设置（shell、env、超时、默认工作目录） */
  onShowExecEnv?: (agent: AgentWithConfig) => void;
  /** 仅管理员可见编辑/删除入口（权限判断在页面层，行组件保持展示型） */
  isAdmin?: boolean;
  onEdit?: (agent: AgentWithConfig) => void;
  onDelete?: (agent: AgentWithConfig) => void;
}

function getSystemLabel(system: string): string {
  const s = (system || '').toLowerCase();
  if (!s) return 'Unknown';
  if (s.includes('debian')) return 'Debian';
  if (s.includes('ubuntu')) return 'Ubuntu';
  if (s.includes('centos')) return 'CentOS';
  if (s.includes('redhat') || s.includes('rhel')) return 'Red Hat';
  if (s.includes('alpine')) return 'Alpine';
  if (s.includes('arch')) return 'Arch';
  if (s.includes('darwin') || s.includes('macos') || s.includes('mac os')) return 'macOS';
  if (s.includes('windows')) return 'Windows';
  if (s.includes('linux')) return 'Linux';
  return system.charAt(0).toUpperCase() + system.slice(1);
}

function getArchLabel(arch: string): string {
  const a = (arch || '').toLowerCase();
  if (!a) return 'Unknown';
  if (a.includes('x86_64') || a.includes('amd64')) return 'x86_64';
  if (a.includes('aarch64') || a.includes('arm64')) return 'ARM64';
  if (a.includes('i386') || a.includes('i686') || a === 'x86') return 'x86';
  if (a.includes('armv7') || a.includes('armv6')) return 'ARM';
  return arch;
}

function getTypeLabel(type: string): string {
  if (!type) return 'Local';
  if (type.startsWith('ssh-')) return 'SSH';
  if (type === 'local') return 'Local';
  if (type === 'execution-agent' || type === 'agent' || type === 'websocket') return 'Agent';
  return type;
}

function fallbackSystem(type: string): string {
  if (!type) return 'Local';
  if (type.startsWith('ssh-')) return 'Linux';
  if (type === 'local') return 'Local';
  return '';
}

function fallbackArch(): string {
  return '';
}

/** 从接口错误中提取可展示原因（axios error 优先取后端 detail），供 toast 使用 */
function describeApiError(err: unknown): string {
  const e = err as { response?: { data?: { detail?: string } }; message?: string } | null;
  return e?.response?.data?.detail ?? e?.message ?? '未知错误';
}

/**
 * 部署/更新部署结果提示（2026-12 迁移新增）
 *
 * 为什么这么写：API 层已移除 AntD message 依赖，只返回结构化结果/抛出错误；
 * 提示文案在这里集中处理，保持与迁移前完全一致的语义（成功/未完成/失败）。
 */
function notifyDeployResult(agentId: string, updating: boolean, result: AgentDeployResult) {
  if (result?.success) {
    toast.success(updating ? `Agent ${agentId} 更新部署成功` : `Agent ${agentId} 部署成功`);
  } else {
    toast.warning(
      `Agent ${agentId} ${updating ? '更新部署' : '部署'}未完成：${result?.message ?? '请检查 agent 端日志'}`,
    );
  }
}

function notifyDeployError(agentId: string, updating: boolean, err: unknown) {
  toast.error(
    `Agent ${agentId} ${updating ? '更新部署' : '部署'}失败：${describeApiError(err)}`,
  );
}

function formatTs(ts: number): string {
  if (!ts) return '—';
  return new Date(ts * 1000).toLocaleTimeString('zh-CN');
}

function formatDateTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatRelativeTime(ts: number, now?: number): string {
  if (!ts) return '';
  const diff = Math.floor(((now ?? Date.now()) / 1000) - ts);
  if (diff < 0) return '刚刚';
  if (diff < 60) return `${diff}秒前`;
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  return `${Math.floor(diff / 86400)}天前`;
}

function osArchLabel(systemLabel: string, archLabel: string): string {
  const parts: string[] = [];
  if (systemLabel && systemLabel !== '—') parts.push(systemLabel);
  if (archLabel && archLabel !== '—') parts.push(archLabel);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

function formatDuration(s: number): string {
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m ${sec}s`;
}

function CommandRow({
  cmd,
  index,
  status,
  onRunClick,
}: {
  cmd: PendingCommandItem;
  index: number;
  status: 'running' | 'queued';
  onRunClick: (runId: string) => void;
}) {
  const isRunning = status === 'running';
  return (
    <div className="border-b border-border/60 px-3 py-2 text-xs last:border-b-0">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          {/* 顺序徽标与任务名保持相邻兄弟关系：队列序号是执行先后顺序的唯一提示 */}
          <span
            title="执行顺序"
            className={cn(
              'inline-flex size-4 shrink-0 items-center justify-center rounded text-[10px] font-semibold tabular-nums',
              isRunning ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            {index + 1}
          </span>
          <span className="truncate font-medium text-foreground">
            {cmd.task_name || <span className="text-muted-foreground">未知任务</span>}
          </span>
        </span>
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1 text-[11px] tabular-nums',
            isRunning ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          {isRunning ? (
            <Loader2 className="size-2.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          ) : (
            <Clock className="size-2.5" aria-hidden="true" />
          )}
          {formatDuration(cmd.duration_s)}
        </span>
      </div>
      <div className="truncate font-mono text-[11px] text-foreground" title={cmd.command}>
        {cmd.command || '—'}
      </div>
      {cmd.run_id && (
        <div className="mt-1">
          <button
            type="button"
            onClick={() => onRunClick(cmd.run_id)}
            className="inline-flex items-center gap-1 rounded-sm text-[11px] text-link hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
          >
            <ExternalLink className="size-2.5" aria-hidden="true" />
            {cmd.run_id.slice(0, 8)}
          </button>
        </div>
      )}
    </div>
  );
}

function PendingCommandsContent({ commands, onRunClick }: { commands?: PendingCommandItem[]; onRunClick: (runId: string) => void }) {
  if (!commands?.length) {
    return <div className="px-3 py-2.5 text-xs text-muted-foreground">暂无运行中或等待中命令</div>;
  }
  const running = commands.filter((c) => c.status === 'running');
  const queued = commands.filter((c) => c.status === 'queued');
  return (
    <div>
      {running.length > 0 && (
        <div className="px-3 pt-2.5 pb-1 text-[11px] font-medium text-muted-foreground">{`运行中 (${running.length})`}</div>
      )}
      {running.map((cmd, index) => (
        <CommandRow key={cmd.command_id} cmd={cmd} index={index} status="running" onRunClick={onRunClick} />
      ))}
      {queued.length > 0 && (
        <div className="px-3 pt-2.5 pb-1 text-[11px] font-medium text-muted-foreground">{`等待中 (${queued.length})`}</div>
      )}
      {queued.map((cmd, index) => (
        <CommandRow key={cmd.command_id} cmd={cmd} index={index} status="queued" onRunClick={onRunClick} />
      ))}
    </div>
  );
}

function LastExecTime({ timestamp }: { timestamp: number }) {
  const [showRelative, setShowRelative] = useState(false);
  const [flipping, setFlipping] = useState(false);

  const handleToggle = useCallback(() => {
    setFlipping(true);
    setTimeout(() => {
      setShowRelative((v) => !v);
      setFlipping(false);
    }, 150);
  }, []);

  if (!timestamp) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] leading-5 text-muted-foreground">
        <Timer className="size-3 shrink-0" aria-hidden="true" />
        <span>暂无执行记录</span>
      </span>
    );
  }

  const displayText = showRelative ? formatRelativeTime(timestamp) : formatDateTime(timestamp);

  return (
    // v11 (2026-12-17): 用真实 button 承载时间切换（Web Interface Guidelines：动作使用原生 button），
    // 保留键盘 Enter/Space、title 提示与相对/绝对时间切换行为
    // v10 (2026-12-18): 视觉降为安静 12px 文本按钮，hover 才提亮；行内不再需要翻转动画噪声，保留 150ms 切换以兼容测试与防闪烁
    <button
      type="button"
      onClick={handleToggle}
      aria-label={`最近执行时间 ${displayText}，点击切换相对/绝对时间`}
      title="点击切换相对/绝对时间"
      className="flex w-fit cursor-pointer items-center gap-1.5 rounded-md text-[12px] leading-5 text-muted-foreground outline-none select-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30"
    >
      <Timer className="size-3 shrink-0" aria-hidden="true" />
      <span
        className="inline-block tabular-nums"
        style={{
          transform: flipping ? 'rotateX(90deg)' : 'rotateX(0deg)',
          opacity: flipping ? 0 : 1,
          transition: 'transform 0.15s ease-in-out, opacity 0.15s ease-in-out',
          transformOrigin: 'center center',
        }}
      >
        {displayText}
      </span>
    </button>
  );
}

/**
 * 服务器行（v10 2026-12-18，Apple × Linear/Vercel 资源列表重做）
 *
 * 演进：
 * - v2/v8/v9（2026-12）是 3 列浓密卡片：彩色图标瓦片、2 列 dl、执行环境子卡、底栏状态行与一排按钮。
 * - v10 为什么改成安静的行：用户指出 v9 仍“非常 AI”，要求参考 Apple / Vercel / Linear；
 *   Apple System Settings / Linear resource list 用单个圆角列表容器 + 安静的行列，不把每条记录再包成卡片。
 *   行内只保留：状态点 + 单色 Server 图标 + 名称/身份、地址/系统、执行环境/队列、最近执行/连接网络、
 *   右侧可访问图标按钮（主机详情/客户端设置）与一个 Web REPL 胶囊；管理动作继续收进更多菜单。
 * - 全部业务逻辑（实时状态回退、队列 Popover、部署/更新/删除二次确认、时间切换、权限）保持不变。
 */
function ServerCard({
  agent, detectedSystem, detectedArch, onShowDetail, onShowRepl, onShowExecEnv, isAdmin, onEdit, onDelete,
}: ServerCardProps) {
  // 每行独立拉取实时状态：谁先回来谁先点亮，不再等整批都好才一起显示
  const liveQuery = useAgentStatus(agent.agent_id);
  const live = liveQuery.data;
  // 仅在"尚无任何实时数据"时显示获取中（呼吸灯变黄）；稳态后台刷新时保持当前
  // 绿/灰状态安静更新，避免每 5s 闪一下黄再变绿造成抖动。
  const hasLive = !!live;
  const syncing = !hasLive && (liveQuery.isLoading || liveQuery.isFetching);
  const deploy = useDeployAgent();
  const updateDeploy = useUpdateDeployAgent();
  const navigate = useNavigate();
  const isDeploying = deploy.isPending && deploy.variables === agent.agent_id;
  const isUpdating = updateDeploy.isPending && updateDeploy.variables === agent.agent_id;
  const isSshAgent = (agent.type || '').startsWith('ssh-');
  const [popoverOpen, setPopoverOpen] = useState(false);
  // 确认弹窗状态：删除 / 部署 / 更新部署共用一个受控 ConfirmDialog，避免 Popconfirm 与 Tooltip 嵌套
  const [confirmAction, setConfirmAction] = useState<'delete' | 'deploy' | 'update' | null>(null);
  // 实时字段优先用每行拉取的结果，未回来前回退到列表快照（老数据）
  const online = hasLive ? live!.connected : agent.connected;
  const hasQueue = (hasLive ? live!.running_commands : agent.running_commands) > 0
    || (hasLive ? live!.queued_commands : agent.queued_commands) > 0;
  const { data: pendingCommands } = usePendingCommands(agent.agent_id, popoverOpen && hasQueue);

  const effectiveSystem = detectedSystem
    || (hasLive && live!.system) || agent.system
    || fallbackSystem(agent.type);
  const effectiveArch = detectedArch
    || (hasLive && live!.arch) || agent.arch
    || fallbackArch();
  const systemLabel = effectiveSystem ? getSystemLabel(effectiveSystem) : '—';
  const archLabel = effectiveArch ? getArchLabel(effectiveArch) : '—';
  const typeLabel = getTypeLabel(agent.type);

  const displayName = agent.name || agent.hostname || agent.agent_id;
  const liveIp = hasLive && live!.ip ? live!.ip : '';
  const displayIp = liveIp || agent.ip || (agent.host ? (agent.port ? `${agent.host}:${agent.port}` : agent.host) : '—');
  const liveVersion = hasLive && live!.agent_version ? live!.agent_version : '';
  const versionDisplay = liveVersion ? `v${liveVersion}` : (agent.agent_version ? `v${agent.agent_version}` : '—');
  const osArchText = osArchLabel(systemLabel, archLabel);
  const maxParallel = (hasLive ? live!.max_parallel : agent.max_parallel) ?? 1;
  // v2 (2026-09): 执行环境展示（未配置时明确显示"默认"，避免误以为是空值）
  const agentShell = (agent.shell || '').trim();
  const agentEnvCount = Object.keys(agent.env ?? {}).length;
  const agentQueueTimeout = agent.queue_timeout ?? null;
  const connectedAt = hasLive && live!.connected_at ? live!.connected_at : agent.connected_at;
  const deployDisabled = !online && agent.net_status === 'unreachable';
  const runningCount = hasLive ? live!.running_commands : agent.running_commands;
  const queuedCount = hasLive ? live!.queued_commands : agent.queued_commands;
  // v8 (2026-12): 编辑/删除/部署/更新部署属于低频管理动作，收进官方 DropdownMenu，
  // 行内只保留高频只读入口与 Web REPL；无任何可用动作时不渲染空菜单触发器。
  const canUpdateDeploy = online && isSshAgent;
  const canDeploy = !online;
  const hasActions = isAdmin || canUpdateDeploy || canDeploy;

  // v10：状态文字/连接文字与颜色分离，保证仅靠状态点颜色不能传达信息（读屏和色弱用户都能读到文字）
  const statusText = syncing ? '获取中…' : online ? '在线' : '离线';
  const connectionText = syncing ? '同步状态中…' : online ? `连接 ${formatTs(connectedAt)}` : '未连接';
  const networkText = agent.net_status === 'reachable' ? '网络可达' : '网络不可达';
  const networkUnreachable = agent.net_status === 'unreachable';

  const handleDeployConfirm = () => {
    const agentId = agent.agent_id;
    deploy.mutate(agentId, {
      onSuccess: (data) => notifyDeployResult(agentId, false, data),
      onError: (err) => notifyDeployError(agentId, false, err),
    });
  };

  const handleUpdateConfirm = () => {
    const agentId = agent.agent_id;
    updateDeploy.mutate(agentId, {
      onSuccess: (data) => notifyDeployResult(agentId, true, data),
      onError: (err) => notifyDeployError(agentId, true, err),
    });
  };

  return (
    <li
      className={cn(
        // v10：行高 72–76px（label 16 + 主值 20 + 次行 16 + 上下 20），桌面 5 列；<md 堆叠不裁切
        'group/server flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-accent/40',
        'md:grid md:min-h-[72px] md:grid-cols-[minmax(0,1.35fr)_minmax(0,0.82fr)_minmax(0,1.42fr)_minmax(0,0.9fr)_auto] md:items-center md:gap-x-4 md:gap-y-0 md:py-2.5',
      )}
    >
      {/* 1) 身份：状态点 + 单色 Server 图标 + 名称/在线文字 + mono 身份；无彩色图标瓦片 */}
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden="true"
          className={cn(
            'size-[7px] shrink-0 rounded-full',
            syncing
              ? 'animate-pulse bg-warning motion-reduce:animate-none'
              : online
                ? 'bg-success'
                : 'bg-muted-foreground/35',
          )}
        />
        <Server className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <div className="flex min-w-0 flex-col">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="truncate text-[14px] leading-5 font-medium tracking-[-0.01em] text-foreground"
              title={displayName}
            >
              {displayName}
            </span>
            <span className="shrink-0 text-[12px] leading-5 text-muted-foreground">{statusText}</span>
          </div>
          <span
            className="truncate font-mono text-[12px] leading-5 text-muted-foreground"
            title={agent.source_file || agent.agent_id}
          >
            {`${agent.agent_id} · ${typeLabel}`}
          </span>
        </div>
      </div>

      {/* 2) 地址：IP mono + 系统/架构/版本安静次行（完整长值 title 可查） */}
      <div className="flex min-w-0 flex-col">
        <span className="text-[12px] leading-4 text-muted-foreground">地址</span>
        <span
          className="truncate font-mono text-[12.5px] leading-5 font-medium tabular-nums text-foreground"
          title={displayIp}
        >
          {displayIp}
        </span>
        <span
          className="truncate text-[12px] leading-4 text-muted-foreground"
          title={[osArchText, versionDisplay].filter((v) => v && v !== '—').join(' · ') || undefined}
        >
          {osArchText}{versionDisplay !== '—' ? ` · ${versionDisplay}` : ''}
        </span>
      </div>

      {/* 3) 执行环境：安静文本按钮进入客户端设置（保留 shell/ENV/排队文案），
          下方队列按钮触发 Popover，保留任务执行顺序与 run 跳转；无子卡/背景块 */}
      <div className="flex min-w-0 flex-col">
        <span className="text-[12px] leading-4 text-muted-foreground">执行环境</span>
        <button
          type="button"
          aria-label="编辑客户端设置"
          title="编辑客户端设置"
          disabled={!onShowExecEnv}
          onClick={() => onShowExecEnv?.(agent)}
          className={cn(
            '-mx-1 flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/30',
            onShowExecEnv ? 'cursor-pointer' : 'cursor-default',
          )}
        >
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 font-mono text-[12px] leading-5">
            {agentShell ? (
              <span className="truncate font-medium text-foreground">{agentShell}</span>
            ) : (
              <span className="text-muted-foreground">默认 shell</span>
            )}
            <span aria-hidden="true" className="text-muted-foreground/35">·</span>
            <span className={agentEnvCount > 0 ? 'text-muted-foreground' : 'text-muted-foreground'}>
              {`ENV ${agentEnvCount}`}
            </span>
            {agentQueueTimeout !== null && (
              <>
                <span aria-hidden="true" className="text-muted-foreground/35">·</span>
                <span
                  className="whitespace-nowrap text-muted-foreground"
                  title={agent.queue_timeout_overridden ? '客户端覆盖值' : '全局默认值'}
                >
                  {`排队 ${formatDuration(agentQueueTimeout)}`}
                </span>
              </>
            )}
          </span>
        </button>
        <Popover
          open={popoverOpen}
          onOpenChange={(open) => setPopoverOpen(open && hasQueue)}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={!hasQueue}
              tabIndex={hasQueue ? 0 : -1}
              className={cn(
                '-mx-1 inline-flex min-h-5 w-fit items-center gap-1.5 rounded-md px-1 text-left text-[11px] leading-4 whitespace-nowrap outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/30',
                hasQueue ? 'text-foreground/80 hover:text-foreground' : 'cursor-default text-muted-foreground',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  hasQueue ? 'bg-success' : 'bg-muted-foreground/35',
                )}
              />
              {`运行中 ${runningCount} / 等待中 ${queuedCount} / 并发 ${maxParallel}`}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" side="top" className="w-auto min-w-80 max-w-[480px] p-0">
            <PopoverTitle className="border-b border-border/60 px-3 py-2 text-[12px] font-semibold text-foreground">
              {`执行队列（运行中 ${agent.running_commands} + 等待中 ${agent.queued_commands} / 最大并发 ${maxParallel}）`}
            </PopoverTitle>
            <PendingCommandsContent
              commands={pendingCommands}
              onRunClick={(runId) => {
                setPopoverOpen(false);
                navigate(`/runs/${runId}`);
              }}
            />
          </PopoverContent>
        </Popover>
      </div>

      {/* 4) 最近执行 + 连接/网络安静状态：保留时间切换与「未连接/网络不可达」的文本语义 */}
      <div className="flex min-w-0 flex-col">
        <span className="text-[12px] leading-4 text-muted-foreground">最近执行</span>
        <LastExecTime timestamp={agent.last_execution_time} />
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] leading-4 text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              aria-hidden="true"
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                syncing ? 'animate-pulse bg-warning motion-reduce:animate-none' : online ? 'bg-success' : 'bg-muted-foreground/40',
              )}
            />
            <span>{connectionText}</span>
          </span>
          {agent.net_status !== 'unknown' && (
            <span
              className={cn(
                'inline-flex items-center gap-1.5 whitespace-nowrap',
                networkUnreachable && 'text-destructive',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  networkUnreachable ? 'bg-destructive' : 'bg-success/70',
                )}
              />
              <span>{networkText}</span>
            </span>
          )}
        </span>
      </div>

      {/* 5) 操作：主机详情/客户端设置圆形 ghost 图标按钮（aria/可访问名保留，e2e 直接定位），
          Web REPL 保留 outline 胶囊与禁用态/说明，低频管理动作收进更多菜单（title 更多操作） */}
      <div className="flex flex-wrap items-center justify-end gap-0.5 md:flex-nowrap">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="主机详情"
          title="主机详情"
          onClick={() => onShowDetail?.(agent)}
          className="text-muted-foreground hover:text-foreground"
        >
          <Info aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="客户端设置"
          title="客户端设置"
          onClick={() => onShowExecEnv?.(agent)}
          className="text-muted-foreground hover:text-foreground"
        >
          <Settings2 aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!online}
          title={online ? 'Web REPL — 执行命令（不占用并发）' : 'Agent 离线，无法执行'}
          onClick={() => onShowRepl?.(agent)}
          className="ml-1"
        >
          Web REPL
        </Button>
        {hasActions && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`服务器操作 ${displayName}`}
                title="更多操作"
                className="ml-0.5 text-muted-foreground hover:text-foreground"
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {isAdmin && (
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    aria-label="编辑服务器配置"
                    onSelect={() => onEdit?.(agent)}
                  >
                    <Pencil aria-hidden="true" />
                    编辑服务器配置
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    aria-label="删除服务器配置"
                    onSelect={() => setConfirmAction('delete')}
                  >
                    <Trash2 aria-hidden="true" />
                    删除服务器配置
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              )}
              {isAdmin && (canUpdateDeploy || canDeploy) && <DropdownMenuSeparator />}
              {(canUpdateDeploy || canDeploy) && (
                <DropdownMenuGroup>
                  {canUpdateDeploy && (
                    <DropdownMenuItem
                      disabled={isUpdating}
                      aria-label={isUpdating ? '更新部署中...' : '更新部署（重新上传二进制并重启）'}
                      onSelect={() => setConfirmAction('update')}
                    >
                      {isUpdating ? (
                        <Loader2 className="animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw aria-hidden="true" />
                      )}
                      {isUpdating ? '更新部署中...' : '更新部署'}
                    </DropdownMenuItem>
                  )}
                  {canDeploy && (
                    <DropdownMenuItem
                      disabled={deployDisabled || isDeploying}
                      aria-label={deployDisabled ? 'TCP 不可达，无法部署' : '部署 agent'}
                      onSelect={() => setConfirmAction('deploy')}
                    >
                      {isDeploying ? (
                        <Loader2 className="animate-spin" aria-hidden="true" />
                      ) : (
                        <CloudUpload aria-hidden="true" />
                      )}
                      {isDeploying ? '部署中...' : '部署 agent'}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {/* 确认弹窗统一受控渲染（不随 online/isAdmin 条件卸载），
          避免确认框打开期间状态变化（如 5s 轮询上下线）造成弹窗意外消失后重新弹出 */}
      <ConfirmDialog
        open={confirmAction === 'delete'}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        title={`删除服务器 "${agent.agent_id}"？`}
        description="将从 agents/ 配置中移除；若仍被流水线引用会被拒绝。"
        confirmLabel="删除"
        cancelLabel="取消"
        destructive
        onConfirm={() => {
          onDelete?.(agent);
        }}
      />

      <ConfirmDialog
        open={confirmAction === 'update'}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        title={`更新部署 Agent "${agent.agent_id}"？`}
        description="将重新上传最新二进制并重启 agent 进程，耗时数分钟。"
        confirmLabel="更新部署"
        cancelLabel="取消"
        onConfirm={handleUpdateConfirm}
      />

      <ConfirmDialog
        open={confirmAction === 'deploy'}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        title={`部署 Agent "${agent.agent_id}"?`}
        description={
          deployDisabled
            ? '主机 TCP 不可达，部署可能失败。是否继续？'
            : '将在该主机部署并启动 agent，耗时数分钟。'
        }
        confirmLabel="部署"
        cancelLabel="取消"
        confirmDisabled={deployDisabled}
        onConfirm={handleDeployConfirm}
      />
    </li>
  );
}

export default memo(ServerCard, (prev, next) => {
  return (
    prev.agent === next.agent &&
    prev.detectedSystem === next.detectedSystem &&
    prev.detectedArch === next.detectedArch &&
    prev.onShowDetail === next.onShowDetail &&
    prev.onShowRepl === next.onShowRepl &&
    prev.onShowExecEnv === next.onShowExecEnv &&
    prev.isAdmin === next.isAdmin &&
    prev.onEdit === next.onEdit &&
    prev.onDelete === next.onDelete
  );
});
