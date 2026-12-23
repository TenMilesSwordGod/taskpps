import { useCallback, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Skeleton } from '@/components/ui/skeleton';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/api/client';
import { useProject } from '@/api/projects';
import BreadcrumbSwitcher from '@/components/BreadcrumbSwitcher';
import type { BreadcrumbSwitchItem, BreadcrumbSwitchOption } from '@/components/BreadcrumbSwitcher';
import {
  DEFAULT_PROJECT_SLUG,
  folderUrl,
  pipelineUrl,
  projectUrl,
} from '@/features/pipelines/pipelinePaths';
import type { ProjectResponse, PipelineSummary } from '@/types';

interface PipelineBreadcrumbProps {
  projectId: string;
  projectName?: string;
  definitionId?: string;
  pipelineName?: string;
  isFileMode: boolean;
  filePath?: string;
  /** v13 (2026-12，多级路由): 流水线所在文件夹路径，用于在面包屑中提供逐级返回入口 */
  folderPath?: string;
}

/**
 * 流水线详情页专用面包屑。
 * 显示: 流水线 > {project_name} > {pipeline_name}
 * 项目名和流水线名支持悬浮浮窗切换。
 *
 * 数据加载策略：
 * - 项目名称：页面加载时通过 GET /api/projects/{projectId} 获取
 * - 浮窗项目列表 / 浮窗流水线列表：首次悬浮时按需加载，后续不再重复请求
 */
export default function PipelineBreadcrumb({
  projectId,
  projectName: propProjectName,
  definitionId,
  pipelineName: propPipelineName,
  isFileMode,
  filePath,
  folderPath,
}: PipelineBreadcrumbProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const isDefaultProject = projectId === DEFAULT_PROJECT_SLUG;
  const routeProjectId = isDefaultProject ? null : projectId;
  // 点击面包屑负责跳转；hover（或键盘 ArrowDown/Enter）才展开快速切换浮窗。
  // 与当前页面路径相同时不重复 push，避免在当前面包屑上点击产生多余历史记录。
  const goTo = (target: string) => {
    if (target !== location.pathname) navigate(target);
  };

  // 页面加载时获取项目名称（优先使用 props 传入的名称）
  // 为什么把缺省项目传 undefined：/api/projects/_default 不存在，跳过请求并直接显示占位名。
  const { data: project, isLoading: projectLoading } = useProject(
    isDefaultProject ? undefined : projectId,
  );
  const projectName =
    propProjectName || (isDefaultProject ? '默认项目' : project?.name);

  // 悬浮浮窗数据 — 项目列表（首次 hover 时按需加载）
  const projectsLoadedRef = useRef(false);
  const {
    data: projectsData,
    refetch: refetchProjects,
    isFetching: projectsFetching,
  } = useQuery<ProjectResponse[]>({
    queryKey: ['projects', 'popover'],
    queryFn: async () => {
      const res = await apiClient.get('/api/projects/');
      return res.data;
    },
    enabled: false,
  });

  // 悬浮浮窗数据 — 当前项目流水线列表（首次 hover 时按需加载）
  const pipelinesLoadedRef = useRef(false);
  const {
    data: pipelinesData,
    refetch: refetchPipelines,
    isFetching: pipelinesFetching,
  } = useQuery<PipelineSummary[]>({
    queryKey: ['pipelines', 'popover', projectId],
    queryFn: async () => {
      // 缺省项目没有独立 project_id 查询参数，全量拉取后再筛出 project_id 为空的项；
      // 普通项目仍按 project_id 精确查询，避免无谓拉取全部数据。
      const res = await apiClient.get(
        '/api/pipelines/',
        isDefaultProject ? undefined : { params: { project_id: projectId } },
      );
      const items = (res.data as { items: PipelineSummary[] }).items ?? res.data;
      return isDefaultProject
        ? items.filter((item) => (item.project_id ?? null) === null)
        : items;
    },
    enabled: false,
  });

  /** 项目浮窗打开时按需加载项目列表 */
  const handleProjectPopoverOpen = useCallback(() => {
    if (!projectsLoadedRef.current) {
      projectsLoadedRef.current = true;
      void refetchProjects();
    }
  }, [refetchProjects]);

  // 项目切换中标记，防止重复点击
  // v2 (2026-07): 用 ref 而非 state，避免 handleProjectSwitch 依赖项变化导致 useCallback 重建
  const switchingRef = useRef(false);
  const switchingCountRef = useRef(0);
  // state 仅用于 UI 显示 loading 态（少量触发，性能可接受）
  const [, setSwitchingRender] = useState(0);

  /**
   * 切换项目回调。
   * 先请求目标项目的流水线列表，导航到第一个有效流水线；
   * 若无流水线，则导航到目标项目列表页。
   * v2 (2026-07): 修复 #198 切换项目跳转路由不存在问题，
   * 改为跳到 `/pipelines/{projectId}/{firstDefinitionId}`。
   */
  const handleProjectSwitch = useCallback(
    async (key: string) => {
      if (switchingRef.current || key === projectId) return;
      switchingRef.current = true;
      switchingCountRef.current += 1;
      setSwitchingRender(switchingCountRef.current);
      try {
        const res = await apiClient.get('/api/pipelines/', {
          params: { project_id: key },
        });
        const pipelines: PipelineSummary[] = (res.data as { items: PipelineSummary[] }).items ?? res.data;
        if (pipelines.length > 0) {
          navigate(
            pipelineUrl(key, {
              id: pipelines[0].id,
              file: pipelines[0].file,
              valid: pipelines[0].valid,
            }),
          );
        } else {
          // v13 (2026-12): /pipelines/:projectId 现在是真实存在的项目目录路由
          navigate(projectUrl(key));
        }
      } catch {
        navigate(projectUrl(key));
      } finally {
        switchingRef.current = false;
        switchingCountRef.current += 1;
        setSwitchingRender(switchingCountRef.current);
      }
    },
    [navigate, projectId],
  );

  /** 流水线浮窗打开时按需加载流水线列表 */
  const handlePipelinePopoverOpen = useCallback(() => {
    if (!pipelinesLoadedRef.current) {
      pipelinesLoadedRef.current = true;
      void refetchPipelines();
    }
  }, [refetchPipelines]);

  // 构造项目切换选项
  const projectOptions: BreadcrumbSwitchOption[] = (projectsData ?? []).map((p) => ({
    key: p.id,
    label: p.name,
  }));

  // 构造流水线切换选项（folder 作为前缀显示）
  const pipelineOptions: BreadcrumbSwitchOption[] = (pipelinesData ?? []).map((p) => ({
    key: p.id,
    label: p.folder ? `${p.folder}/${p.name}` : p.name,
    tooltip: p.folder ? `${p.folder}/${p.name}` : p.name,
  }));

  // 面包屑项构建
  const projectTarget = projectUrl(routeProjectId);
  const items: BreadcrumbSwitchItem[] = [
    {
      label: '流水线',
      href: '/pipelines',
      onClick: () => goTo('/pipelines'),
    },
    {
      label: projectName || projectId,
      href: projectTarget,
      onClick: () => goTo(projectTarget),
      options: projectOptions,
      currentKey: isDefaultProject ? DEFAULT_PROJECT_SLUG : projectId,
      onSwitch: handleProjectSwitch,
      loading: projectsFetching || switchingRef.current,
      popoverTitle: '切换项目',
      onPopoverOpen: handleProjectPopoverOpen,
    },
  ];

  // v13 (2026-12，多级路由): 项目名后插入所在文件夹链，每一级都能点击回到对应目录。
  // 用真实 href 而不是纯按钮：便于复制链接/新标签页打开，同时普通点击仍走 SPA 导航。
  const folderSegments = (folderPath ?? '').split('/').filter(Boolean);
  folderSegments.forEach((segment, index) => {
    const prefix = folderSegments.slice(0, index + 1).join('/');
    const target = folderUrl(routeProjectId, prefix);
    items.push({
      label: segment,
      href: target,
      onClick: () => goTo(target),
    });
  });

  // 最后一个面包屑项
  if (isFileMode) {
    // v2 (2026-07): 文件模式下不提供流水线切换，仅显示文件路径
    items.push({ label: filePath || '--' });
  } else if (definitionId) {
    const pipelineTarget = pipelineUrl(routeProjectId, {
      id: definitionId,
      file: '',
      valid: true,
    });
    items.push({
      label: propPipelineName || definitionId,
      href: pipelineTarget,
      onClick: () => goTo(pipelineTarget),
      options: pipelineOptions,
      currentKey: definitionId,
      onSwitch: (key: string) =>
        navigate(pipelineUrl(routeProjectId, { id: key, file: '', valid: true })),
      loading: pipelinesFetching,
      popoverTitle: `当前项目: ${projectName || projectId}`,
      onPopoverOpen: handlePipelinePopoverOpen,
    });
  }

  // 项目名加载中展示骨架
  if (projectLoading && !projectName) {
    return (
      <div className="flex items-center gap-2 py-1 text-sm" data-testid="breadcrumb-loading">
        <span className="text-muted-foreground">流水线</span>
        <span className="text-border">/</span>
        <Skeleton className="h-5 w-20" />
      </div>
    );
  }

  return <BreadcrumbSwitcher items={items} />;
}
