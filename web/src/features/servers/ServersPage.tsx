import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { toast } from 'sonner';
import {
  RefreshCw, Radar, Plus, KeyRound, ChevronRight, Server,
} from 'lucide-react';
import { useAgentsWithConfig, useDeleteAgent } from '@/api/agents';
import { useProjects } from '@/api/projects';
import { useIsAdmin } from '@/hooks/useIsAdmin';
import ServerCard from './ServerCard';
import HostInfoModal from './HostInfoModal';
import ReplModal from './ReplModal';
import AgentFormModal from './AgentFormModal';
import ExecEnvModal from './ExecEnvModal';
import CredentialsModal from './CredentialsModal';
import apiClient from '@/api/client';
import { RelativeTime } from '@/components/RelativeTime';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { PageHeader } from '@/components/app/page-header';
import { EmptyState } from '@/components/app/empty-state';
import { ErrorState } from '@/components/app/error-state';
import { SearchField } from '@/components/app/search-field';
import { SegmentedControl } from '@/components/app/segmented-control';
import { cn } from '@/lib/utils';
import type { AgentCheckResult, AgentWithConfig, ProjectResponse } from '@/types';

type StatusFilter = 'all' | 'online' | 'offline';

/** 项目分组 */
interface ProjectGroup {
  projectId: string;
  projectName: string;
  items: AgentWithConfig[];
}

/** 默认项目 ID（project_id 为空时归入此组） */
const DEFAULT_PROJECT_ID = '__default__';

/** 状态过滤选项 */
const STATUS_OPTIONS: { label: string; value: StatusFilter }[] = [
  { label: '全部', value: 'all' },
  { label: '在线', value: 'online' },
  { label: '离线', value: 'offline' },
];

/**
 * 卡片网格列宽（v2 2026-12）：380 → 340px，1440 宽内容区可排 3 列，
 * 让 4 台种子服务器（3 + 1）首屏完整呈现，避免单卡项目右侧留下半屏空白。
 * v8 (2026-12): 卡片回到官方 Card 尺寸，间距同步放大到 gap-4 与官方 dashboard 卡片网格一致。
 */
/**
 * v11 (2026-12-17): 卡片网格改为显式三档列数（sm 1 / md 2 / xl 3），
 * 对齐 Prefect Work Pools 的整齐三列卡片栅格；不再用 auto-fill 340px 造成 1280 下只有 2 列、
 * 1440 下又按余数留空。1440 内容区约 1128px → 每列 ~365px，1280 三列 ~312px 仍需保证卡内文本不溢出。
 */
/**
 * v10 (2026-12-18，Apple × Vercel/Linear 去 AI 感)：服务器从 3 列浓密卡片矩阵改为项目分组的安静行列表。
 * 为什么删除网格常量：Apple System Settings / Linear resource list 用一个圆角容器承载连续行（divide-y），
 * 兼顾扫读与呼吸感；卡片矩阵的彩色图标瓦片/子卡/多排按钮是 v9 被否定的“AI 后台”来源。
 */

/** Servers 列表页（v2 2026-12：AntD → shadcn + Tailwind v4 语义 token） */
export default function ServersPage() {
  const { data: agents, isLoading, refetch, isFetching, error, dataUpdatedAt } = useAgentsWithConfig();
  // 仅管理员可见写入口（后端对所有写接口同样做 admin 校验，前端隐藏只是减少误操作）
  const isAdmin = useIsAdmin();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  // 折叠的项目 ID 集合（默认全部展开，点击折叠后加入集合）
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(new Set());
  // 探测结果（agent_id → { system, arch }），用于按需覆盖 yaml 兜底
  const [detected, setDetected] = useState<Record<string, { system: string; arch: string }>>({});
  const [probing, setProbing] = useState(false);
  // 服务器新增/编辑弹窗状态（editingAgent 为 null 表示新增）
  const [agentFormOpen, setAgentFormOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<AgentWithConfig | null>(null);
  // 凭据管理弹窗；从空态/工具栏打开
  const [credentialsOpen, setCredentialsOpen] = useState(false);
  const [credentialsProjectId, setCredentialsProjectId] = useState<string | undefined>(undefined);
  const deleteAgent = useDeleteAgent();

  const runProbe = async () => {
    if (!agents || agents.length === 0) return;
    setProbing(true);
    try {
      // 调一次 check，遍历 results 收集 system/arch
      const res = await apiClient.post<{ results: AgentCheckResult[] }>('/api/agents/check', {
        timeout: 5,
      });
      const map: Record<string, { system: string; arch: string }> = {};
      for (const r of res.data?.results ?? []) {
        if (r.system || r.arch) {
          map[r.agent_id] = { system: r.system, arch: r.arch };
        }
      }
      setDetected(map);
    } catch (e) {
      // 静默失败，UI 仍展示 type 兜底
      console.warn('probe failed', e);
    } finally {
      setProbing(false);
    }
  };

  // 自动探测：首次拿到 agents 后异步触发，填充 system/arch 真实值
  // trackedIds 记录已触发的 agent 集合，避免重复探测同一批
  const trackedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!agents || agents.length === 0) return;
    // 找出需要探测且未触发过的 agent
    const needsProbe = agents.filter((a) => (!a.system || !a.arch) && !trackedIdsRef.current.has(a.agent_id));
    if (needsProbe.length === 0) return;
    // 标记已触发，避免重复
    for (const a of needsProbe) {
      trackedIdsRef.current.add(a.agent_id);
    }
    // 延迟执行，确保页面渲染完成后再发起探测请求
    const timer = setTimeout(() => { void runProbe(); }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents]);

  // 搜索 + 状态过滤
  const filtered = useMemo(() => {
    const list = agents ?? [];
    let result = list;
    if (statusFilter !== 'all') {
      result = result.filter((a) => (statusFilter === 'online' ? a.connected : !a.connected));
    }
    if (!search) return result;
    const s = search.toLowerCase();
    return result.filter(
      (a) =>
        (a.agent_id ?? '').toLowerCase().includes(s) ||
        (a.hostname ?? '').toLowerCase().includes(s) ||
        (a.name ?? '').toLowerCase().includes(s) ||
        (a.ip ?? '').toLowerCase().includes(s) ||
        (a.host ?? '').toLowerCase().includes(s) ||
        (a.system ?? '').toLowerCase().includes(s) ||
        (a.arch ?? '').toLowerCase().includes(s) ||
        (a.type ?? '').toLowerCase().includes(s) ||
        (a.project_id ?? '').toLowerCase().includes(s) ||
        (a.project_name ?? '').toLowerCase().includes(s),
    );
  }, [agents, search, statusFilter]);

  const onlineCount = (agents ?? []).filter((a) => a.connected).length;
  const totalCount = (agents ?? []).length;
  const offlineCount = totalCount - onlineCount;

  // 空配置引导：仅当接口正常且无任何 agent 时，拉取项目列表以展示确切的 agents/ 目录。
  // 设计决策（为什么这么写）：区分"接口正常但确实没配"与"请求失败"两种空态，
  // 避免页面正常返回空数组时展示猜测性故障原因；有数据时不发这次请求。
  // 管理员还需要项目列表来填充"新增服务器"弹窗，因此 admin 始终加载。
  const showConfigGuide = !isLoading && !error && totalCount === 0;
  const { data: projects, isLoading: projectsLoading, isError: projectsError } = useProjects(showConfigGuide || isAdmin);

  // 按项目分组（保持 yaml 内定义顺序）
  const grouped = useMemo<ProjectGroup[]>(() => {
    const groups: ProjectGroup[] = [];
    const indexMap = new Map<string, number>();
    for (const a of filtered) {
      const pid = a.project_id || DEFAULT_PROJECT_ID;
      const pname = a.project_id ? (a.project_name || a.project_id) : '默认项目';
      let idx = indexMap.get(pid);
      if (idx === undefined) {
        idx = groups.length;
        indexMap.set(pid, idx);
        groups.push({ projectId: pid, projectName: pname, items: [] });
      }
      groups[idx].items.push(a);
    }
    return groups;
  }, [filtered]);

  const toggleProject = useCallback((pid: string) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });
  }, []);

  // host 详情 modal 状态
  const [detailAgent, setDetailAgent] = useState<AgentWithConfig | null>(null);
  const handleShowDetail = useCallback((agent: AgentWithConfig) => {
    setDetailAgent(agent);
  }, []);
  const handleCloseDetail = useCallback(() => setDetailAgent(null), []);

  // REPL modal 状态
  const [replAgent, setReplAgent] = useState<AgentWithConfig | null>(null);
  const handleShowRepl = useCallback((agent: AgentWithConfig) => {
    setReplAgent(agent);
  }, []);
  const handleCloseRepl = useCallback(() => setReplAgent(null), []);

  // 客户端设置（shell/env/超时/工作目录）modal 状态。
  // v2 (2026-09): 只存 agent_id，渲染时从最新列表派生 —— 保存后 5s 轮询/失效刷新
  // 的窗口内重新打开弹窗，也能拿到最新环境而不是旧快照（避免误把旧值回写）。
  const [execEnvAgentId, setExecEnvAgentId] = useState<string | null>(null);
  const handleShowExecEnv = useCallback((agent: AgentWithConfig) => {
    setExecEnvAgentId(agent.agent_id);
  }, []);
  const handleCloseExecEnv = useCallback(() => setExecEnvAgentId(null), []);
  const execEnvAgent = useMemo(
    () => (execEnvAgentId ? (agents ?? []).find((a) => a.agent_id === execEnvAgentId) ?? null : null),
    [agents, execEnvAgentId],
  );

  // 新增服务器（可带入默认项目，例如从空态引导直接进入）
  const [defaultProjectId, setDefaultProjectId] = useState<string | undefined>(undefined);
  const handleCreateAgent = useCallback((presetProjectId?: string) => {
    setEditingAgent(null);
    setDefaultProjectId(presetProjectId);
    setAgentFormOpen(true);
  }, []);
  const handleEditAgent = useCallback((agent: AgentWithConfig) => {
    setEditingAgent(agent);
    setDefaultProjectId(undefined);
    setAgentFormOpen(true);
  }, []);
  const handleDeleteAgent = useCallback(
    (agent: AgentWithConfig) => {
      if (!agent.project_id) return;
      deleteAgent.mutate(
        { projectId: agent.project_id, agentId: agent.agent_id },
        {
          // v2 (2026-12): AntD message → sonner toast；提示文案与迁移前保持一致
          onSuccess: () => toast.success(`服务器 ${agent.agent_id} 已删除`),
          // 被流水线引用时后端返回 409，直接把原因展示出来（含引用文件清单）
          onError: (e: unknown) => toast.error(e instanceof Error ? e.message : '删除服务器失败'),
        },
      );
    },
    [deleteAgent],
  );
  const handleManageCredentials = useCallback((projectId?: string) => {
    setCredentialsProjectId(projectId);
    setCredentialsOpen(true);
  }, []);

  const projectsEmpty = (projects ?? []).length === 0;
  const addButton = (
    <Button
      type="button"
      size="default"
      disabled={projectsEmpty}
      onClick={() => handleCreateAgent()}
    >
      <Plus data-icon="inline-start" />
      新增服务器
    </Button>
  );

  return (
    <div className="flex min-h-full flex-col gap-6 bg-background p-6 lg:p-8">
      <div className="flex flex-col gap-5">
        {/* v10 (2026-12-18)：页头保留大标题/安静描述；在线/离线/总计/更新只在描述第二行出现一次，
            去掉 v11 的彩色胶囊、脉冲点阵与独立统计面板 */}
        <PageHeader
          title="服务器列表"
          description={
            <span className="flex flex-col gap-1.5">
              <span>已接入的 Agent 节点与执行环境。</span>
              <span
                aria-label="服务器状态统计"
                className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] leading-5 text-muted-foreground"
              >
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                  在线 <span className="font-medium text-foreground">{onlineCount}</span>
                </span>
                <span aria-hidden="true" className="text-border">·</span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-muted-foreground/40" />
                  离线 <span className="font-medium text-foreground">{offlineCount}</span>
                </span>
                <span aria-hidden="true" className="text-border">·</span>
                <span className="tabular-nums">
                  总计 <span className="font-medium text-foreground">{totalCount}</span>
                </span>
                {dataUpdatedAt > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-muted-foreground/30" />
                    <RelativeTime tsMs={dataUpdatedAt} prefix="更新于" />
                  </span>
                )}
              </span>
            </span>
          }
          actions={
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="刷新"
                    onClick={() => refetch()}
                    disabled={isFetching}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <RefreshCw strokeWidth={1.75} aria-hidden="true" className={cn(isFetching && 'animate-spin motion-reduce:animate-none')} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>手动刷新</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={runProbe}
                    disabled={probing}
                    aria-busy={probing || undefined}
                    aria-label={probing ? '探测中…' : '探测 system/arch'}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <Radar strokeWidth={1.75} aria-hidden="true" className={cn(probing && 'animate-spin motion-reduce:animate-none')} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {probing
                    ? `正在探测 ${totalCount} 台主机的 system / arch…`
                    : '主动探测所有 agent 的 system / arch（通过 SSH uname）'}
                </TooltipContent>
              </Tooltip>
              {isAdmin && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="default"
                      onClick={() => handleManageCredentials(undefined)}
                    >
                      <KeyRound data-icon="inline-start" strokeWidth={1.75} aria-hidden="true" />
                      凭据管理
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>管理服务器登录凭据（密码加密存储，保存后不可查看明文）</TooltipContent>
                </Tooltip>
              )}
              {isAdmin &&
                // 无项目时禁用并提供原因，避免打开空表单无法提交的挫败感
                (projectsEmpty ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span tabIndex={0} className="inline-flex">
                        {addButton}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      请先注册项目目录，服务器配置需要写入项目的 agents/ 目录
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  addButton
                ))}
            </>
          }
        />
        {/* v10 (2026-12-18)：工具条 = Apple 分段胶囊 + 共享 SearchField（placeholder/清除可访问名保留）
            + 右侧安静计数；不再手写 ToggleGroup/InputGroup */}
        <div className="flex flex-wrap items-center gap-2.5">
          <SegmentedControl
            options={STATUS_OPTIONS}
            value={statusFilter}
            onValueChange={(value) => {
              // Radix 再次点击已选项会传空串；过滤必须始终有值，忽略空串
              if (value) setStatusFilter(value as StatusFilter);
            }}
            aria-label="状态过滤"
          />
          <SearchField
            className="w-full sm:w-80"
            value={search}
            onValueChange={setSearch}
            placeholder="搜索 ID / 名称 / IP / 系统 / 架构 / 类型"
            aria-label="搜索服务器"
            clearLabel="清除搜索"
          />
          <span
            className="ml-auto hidden text-[12px] tabular-nums text-muted-foreground sm:inline"
            aria-live="polite"
          >
            {`显示 ${filtered.length} / ${totalCount} 台`}
          </span>
        </div>
      </div>

      {/* v10：项目分组 + 单个圆角列表容器；页面自然滚动（<main> 负责滚动） */}
      <div className="flex flex-col gap-6">
        {isLoading ? (
          <ServersListSkeleton />
        ) : error && totalCount === 0 ? (
          /* 请求失败：展示真实错误与重试入口，不做原因猜测 */
          <div className="flex min-h-[320px] items-center justify-center">
            <ErrorState
              title="无法获取服务器列表"
              description={
                <div className="flex flex-col gap-1 text-[12px]">
                  <div>API: <code>GET /api/agents/all</code></div>
                  <div>错误：{error instanceof Error ? error.message : String(error)}</div>
                </div>
              }
              onRetry={() => refetch()}
            />
          </div>
        ) : filtered.length === 0 ? (
          totalCount === 0 ? (
            <EmptyAgentsGuide
              projects={projects}
              projectsLoading={projectsLoading}
              projectsError={projectsError}
              refreshing={isFetching}
              onRefresh={() => refetch()}
              isAdmin={isAdmin}
              onAddServer={() => handleCreateAgent(projects?.[0]?.id)}
            />
          ) : (
            <div className="flex min-h-[320px] items-center justify-center">
              <EmptyState
                icon={Server}
                title="无匹配的服务器"
                description="调整搜索关键词或状态筛选后再试。"
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSearch('');
                      setStatusFilter('all');
                    }}
                  >
                    清除筛选
                  </Button>
                }
              />
            </div>
          )
        ) : (
          <div className="flex flex-col gap-6">
            {grouped.map((group) => {
              const onlineInGroup = group.items.filter((a) => a.connected).length;
              const offlineInGroup = group.items.length - onlineInGroup;
              const isCollapsed = collapsedProjects.has(group.projectId);
              return (
                <section key={group.projectId} className="flex flex-col gap-2">
                  {/* v10 (2026-12-18)：项目分组头 = 折叠 chevron + 项目名 + 安静计数；
                      去掉 Badge 胶囊与分隔线，结构通过间距/字重体现 */}
                  <div className="flex min-w-0 items-center gap-2 px-1">
                    <button
                      type="button"
                      onClick={() => toggleProject(group.projectId)}
                      aria-expanded={!isCollapsed}
                      className="group flex min-w-0 items-center gap-1.5 rounded-full py-1 pr-1 text-left outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30"
                    >
                      <ChevronRight
                        className={cn(
                          'size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
                          !isCollapsed && 'rotate-90',
                        )}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span className="truncate text-[14px] leading-5 font-semibold tracking-[-0.01em] text-foreground">
                        {group.projectName}
                      </span>
                    </button>
                    <span className="text-[12px] leading-4 tabular-nums text-muted-foreground">{`${group.items.length} 台`}</span>
                    {onlineInGroup > 0 && (
                      <span className="inline-flex items-center gap-1.5 text-[12px] leading-4 tabular-nums text-muted-foreground">
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                        {`${onlineInGroup} 在线`}
                      </span>
                    )}
                    {offlineInGroup > 0 && (
                      <span className="inline-flex items-center gap-1.5 text-[12px] leading-4 tabular-nums text-muted-foreground">
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-muted-foreground/40" />
                        {`${offlineInGroup} 离线`}
                      </span>
                    )}
                  </div>
                  {!isCollapsed && (
                    <Card className="gap-0 overflow-hidden py-0">
                      <ul role="list" className="m-0 list-none divide-y divide-border/60 p-0">
                        {group.items.map((a) => {
                          const det = detected[a.agent_id];
                          return (
                            <ServerCard
                              key={a.agent_id}
                              agent={a}
                              detectedSystem={det?.system}
                              detectedArch={det?.arch}
                              onShowDetail={handleShowDetail}
                              onShowRepl={handleShowRepl}
                              onShowExecEnv={handleShowExecEnv}
                              isAdmin={isAdmin}
                              onEdit={handleEditAgent}
                              onDelete={handleDeleteAgent}
                            />
                          );
                        })}
                      </ul>
                    </Card>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Host 详情 modal */}
      <HostInfoModal open={!!detailAgent} agent={detailAgent} onClose={handleCloseDetail} />

      {/* Web REPL modal */}
      <ReplModal open={!!replAgent} agent={replAgent} onClose={handleCloseRepl} />

      {/* 客户端设置：路由层已要求登录，所有登录用户都可编辑；写接口按字段校验权限 */}
      <ExecEnvModal open={!!execEnvAgent} agent={execEnvAgent} canEdit onClose={handleCloseExecEnv} />

      {/* 新增/编辑服务器（仅管理员入口可达，后端同样校验） */}
      <AgentFormModal
        open={agentFormOpen}
        agent={editingAgent}
        projects={projects ?? []}
        defaultProjectId={defaultProjectId}
        onClose={() => setAgentFormOpen(false)}
      />

      {/* 凭据管理（仅管理员入口可达） */}
      <CredentialsModal
        open={credentialsOpen}
        initialProjectId={credentialsProjectId}
        onClose={() => setCredentialsOpen(false)}
      />
    </div>
  );
}

/**
 * 无 agent 配置时的引导面板。
 *
 * 设计决策（为什么这么写）：
 * - 仅在后端成功返回空数组时展示，用确定性信息说明"配置放哪里"，
 *   取代原先罗列"可能原因"（404/目录错误等）的诊断面板——那属于无依据猜测。
 * - 已注册项目时直接列出各项目 workdir 下的 agents/ 目录，运维可直接照路径创建；
 *   未注册项目时说明后端会回退读取默认工作目录的 agents/ 目录，不编造具体路径。
 * - 项目列表自身获取失败时明确提示失败，不谎称"未注册任何项目"。
 */
function EmptyAgentsGuide({
  projects,
  projectsLoading,
  projectsError,
  refreshing,
  onRefresh,
  isAdmin,
  onAddServer,
}: {
  projects?: ProjectResponse[];
  projectsLoading: boolean;
  projectsError: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  isAdmin: boolean;
  onAddServer: () => void;
}) {
  const projectList = projects ?? [];
  return (
    <div className="mx-auto mt-8 max-w-xl">
      <EmptyState
        icon={Server}
        title="暂无 agent 配置"
        description={
          projectsLoading ? (
            <span>正在检查已注册项目的 agent 配置…</span>
          ) : projectsError ? (
            <span>
              后端会从项目工作目录的 <code>agents/*.yaml</code> 读取配置；
              项目列表获取失败，请确认配置文件路径后点击刷新。
            </span>
          ) : projectList.length > 0 ? (
            <div className="flex flex-col gap-2 text-left">
              <div>
                后端会从各项目的 <code>agents/*.yaml</code> 读取配置，以下项目下暂未找到 agent 配置：
              </div>
              <ul className="flex list-disc flex-col gap-1 pl-5">
                {projectList.map((p) => (
                  <li key={p.id}>
                    <span className="text-foreground">{p.name || p.id}</span>
                    <span>：</span>
                    <code>{p.workdir}/agents</code>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <span>
              后端会从项目工作目录的 <code>agents/*.yaml</code> 读取配置。当前未注册项目，
              请先在服务端默认工作目录的 <code>agents/</code> 目录下创建配置文件。
            </span>
          )
        }
        action={
          <div className="flex flex-wrap items-center justify-center gap-2">
            {isAdmin && (
              <Button
                type="button"
                size="sm"
                onClick={onAddServer}
                disabled={projectsLoading || projectList.length === 0}
              >
                <Plus data-icon="inline-start" />
                新增服务器
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRefresh}
              disabled={refreshing}
            >
              <RefreshCw data-icon="inline-start" className={cn(refreshing && 'animate-spin')} />
              刷新
            </Button>
          </div>
        }
      />
    </div>
  );
}

/**
 * 列表骨架屏（v10 2026-12-18）：从 3 列卡片骨架改为与项目分组行列表一致的结构，
 * 避免加载完成瞬间页面从卡片矩阵跳成行列表；只影响加载态，不伪造数据。
 */
function ServersListSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      {[0, 1].map((group) => (
        <div key={group} className="flex flex-col gap-2">
          <div className="flex items-center gap-2 px-1">
            <Skeleton className="size-3.5 rounded-full" />
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-8" />
          </div>
          <Card className="gap-0 overflow-hidden py-0">
            {[0, 1, 2].map((row) => (
              <div
                key={row}
                className="grid min-h-[72px] grid-cols-[minmax(0,1.35fr)_minmax(0,0.82fr)_minmax(0,1.42fr)_minmax(0,0.9fr)_auto] items-center gap-x-4 border-b border-border/60 px-5 py-2.5 last:border-b-0"
              >
                <div className="flex items-center gap-2.5">
                  <Skeleton className="size-1.5 rounded-full" />
                  <Skeleton className="size-4 rounded" />
                  <div className="flex flex-col gap-1">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="h-3 w-20" />
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <Skeleton className="h-3 w-8" />
                  <Skeleton className="h-4 w-20" />
                </div>
                <div className="flex flex-col gap-1">
                  <Skeleton className="h-3 w-10" />
                  <Skeleton className="h-4 w-28" />
                </div>
                <div className="flex flex-col gap-1">
                  <Skeleton className="h-3 w-10" />
                  <Skeleton className="h-4 w-20" />
                </div>
                <div className="flex items-center gap-1.5">
                  <Skeleton className="size-8 rounded-full" />
                  <Skeleton className="size-8 rounded-full" />
                  <Skeleton className="h-8 w-20 rounded-full" />
                </div>
              </div>
            ))}
          </Card>
        </div>
      ))}
    </div>
  );
}
