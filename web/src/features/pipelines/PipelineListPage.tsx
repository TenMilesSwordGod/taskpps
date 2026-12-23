import { Fragment, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FilePlus,
  Folder,
  FolderInput,
  FolderKanban,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Workflow,
} from 'lucide-react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import dayjs from 'dayjs'
import { toast } from 'sonner'
import { usePipelines, useDeletePipeline, useDeleteFolder } from '@/api/pipelines'
import { useProjects } from '@/api/projects'
import { PageHeader } from '@/components/app/page-header'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { SearchField } from '@/components/app/search-field'
import { StatusBadge } from '@/components/app/status-badge'
import { ConfirmDialog } from '@/components/app/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardFooter } from '@/components/ui/card'
import BreadcrumbSwitcher from '@/components/BreadcrumbSwitcher'
import type {
  BreadcrumbSwitchItem,
  BreadcrumbSwitchOption,
} from '@/components/BreadcrumbSwitcher'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import TriggerRunModal from '@/components/TriggerRunModal'
import CreatePipelineModal from './components/CreatePipelineModal'
import CreateFolderModal from './components/CreateFolderModal'
import RegisterProjectModal from './components/RegisterProjectModal'
import RenameModal from './components/RenameModal'
import type { RunStatus, ValidationError } from '@/types'
import { cn } from '@/lib/utils'
import {
  buildDirectoryView,
  buildProjectRows,
  type DirectoryLatestRun,
  type DirectoryRow,
  type FolderDirectoryRow,
  type PipelineDirectoryRow,
} from './pipelineDirectory'
import {
  DEFAULT_PROJECT_SLUG,
  folderUrl,
  normalizeProjectId,
  parseFolderSplat,
  pipelineUrl,
  projectUrl,
} from './pipelinePaths'

const PAGE_SIZE = 50

/** 可删除的行类型：项目行不可在此页删除 */
type DeleteTarget = FolderDirectoryRow | PipelineDirectoryRow | null

/** 重命名/移动弹窗的目标 */
interface RenameTarget {
  kind: 'pipeline' | 'folder'
  projectId: string | null
  /** 当前文件路径或文件夹路径（相对 pipelines/） */
  current: string
}

/** 顶部摘要统计项；warning 项用一致的小圆点 + 文字（沿用 v12 的克制样式） */
interface OverviewStat {
  key: string
  value: number
  unit: string
  warning?: boolean
}

/**
 * 流水线多级路由页面（v13 2026-12，用户要求「换成多级路由，可以点进去」）。
 *
 * 为什么一个组件服务三条路由：
 * - /pipelines、/pipelines/:projectId、/pipelines/:projectId/folder/* 的表格壳层、
 *   搜索/刷新/新建/弹窗与行操作完全一致，拆成多个页面会复制大量交互与可访问性契约；
 * - 层级差异只体现在数据选择（项目 vs 目录直接子项）、标题、面包屑与空态，
 *   因此按 useParams 判断模式，每次只展示当前目录一层，不再在单页内展开整棵树。
 *
 * 历史（按 AGENTS.md 保留演进）：
 * - v12 列表为项目→文件夹展开树，默认展开并用分页压平所有可见行；
 * - v13 移除展开/折叠状态与树形行，新增项目/文件夹路由，根页改为项目列表；
 *   文件夹单页只展示直接子文件夹与流水线，导航由面包屑与真实 URL 承担。
 */
export default function PipelineListPage() {
  const { projectId: projectIdParam } = useParams<{ projectId: string }>()
  const splat = useParams<{ '*': string }>()['*']
  const location = useLocation()
  const navigate = useNavigate()

  const isProjectsMode = projectIdParam === undefined
  // v13：_default 归一为 null，与流水线数据里的缺省项目对齐
  const projectId = normalizeProjectId(projectIdParam)
  const parsedFolderSegments = useMemo(
    () => parseFolderSplat(isProjectsMode ? undefined : splat),
    [isProjectsMode, splat],
  )
  const folderSegments = useMemo(() => parsedFolderSegments ?? [], [parsedFolderSegments])
  const currentFolder = folderSegments.join('/')
  const invalidFolderPath = parsedFolderSegments === null

  const {
    data: pipelineData,
    isLoading: pipelinesLoading,
    isFetching: pipelinesFetching,
    error: pipelinesError,
    refetch: refetchPipelines,
  } = usePipelines()
  const {
    data: projectsData,
    isLoading: projectsLoading,
    isFetching: projectsFetching,
    error: projectsError,
    refetch: refetchProjects,
  } = useProjects()

  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [triggerOpen, setTriggerOpen] = useState(false)
  const [triggerDefinitionId, setTriggerDefinitionId] = useState<string | undefined>()
  const [triggerProjectId, setTriggerProjectId] = useState<string | null>(null)
  const [createPipelineOpen, setCreatePipelineOpen] = useState(false)
  const [createFolderOpen, setCreateFolderOpen] = useState(false)
  const [registerProjectOpen, setRegisterProjectOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>(null)
  const deletePipeline = useDeletePipeline()
  const deleteFolder = useDeleteFolder()
  const { mutateAsync: deletePipelineAsync } = deletePipeline
  const { mutateAsync: deleteFolderAsync } = deleteFolder

  // 路由切换时清空搜索并回到第一页；为什么：搜索只作用于当前目录，
  // 带着父目录关键词进入子目录会让人误以为内容丢失。
  useEffect(() => {
    setKeyword('')
    setPage(1)
  }, [location.pathname])
  useEffect(() => {
    setPage(1)
  }, [keyword])

  // v13 (2026-12): 用 useMemo 稳定空数组兜底，避免下游 useMemo 依赖每次渲染都变化。
  const projects = useMemo(() => projectsData ?? [], [projectsData])
  const pipelineItems = useMemo(() => pipelineData?.items ?? [], [pipelineData])
  const pipelineFolders = useMemo(() => pipelineData?.folders ?? [], [pipelineData])

  const projectRows = useMemo(
    () => buildProjectRows(projectsData ?? [], pipelineData?.items ?? [], pipelineData?.folders ?? []),
    [projectsData, pipelineData],
  )

  // 目录视图：项目是否存在、文件夹是否存在、当前层直接子项都由真实数据推导。
  // 为什么同时依赖 projects/pipelines 两个查询：已注册但暂无流水线的项目仍需可进入，
  // 未注册但流水线数据里出现的项目也不至于被误判为不存在。
  const directoryState = useMemo(() => {
    if (isProjectsMode) return null
    const items = pipelineData?.items ?? []
    const folders = pipelineData?.folders ?? []
    const projectExists =
      projectId === null
        ? items.some((item) => (item.project_id ?? null) === null) ||
          folders.some((folder) => (folder.project_id ?? null) === null)
        : projects.some((project) => project.id === projectId) ||
          items.some((item) => item.project_id === projectId) ||
          folders.some((folder) => folder.project_id === projectId)
    if (!projectExists) {
      return { projectExists: false, view: null }
    }
    return {
      projectExists: true,
      view: invalidFolderPath
        ? { folderExists: false, rows: [], directFolderCount: 0, directPipelineCount: 0, invalidPipelineCount: 0 }
        : buildDirectoryView(projectId, currentFolder, items, folders),
    }
  }, [isProjectsMode, projectId, projects, pipelineData, currentFolder, invalidFolderPath])

  const projectExists = directoryState?.projectExists ?? false
  const directoryView = directoryState?.view ?? null
  const folderExists = directoryView?.folderExists ?? false

  const directoryRows = directoryView?.rows ?? []
  const rows: DirectoryRow[] = isProjectsMode ? projectRows : directoryRows

  // 项目名优先取注册信息；直接打开深链接时列表数据里的 project_name 也能兜底。
  const projectName = useMemo(() => {
    if (isProjectsMode) return ''
    const registered = projects.find((project) => project.id === projectId)
    if (registered?.name) return registered.name
    if (projectId === null) return '默认项目'
    const fromItem = pipelineItems.find((item) => item.project_id === projectId)
    if (fromItem?.project_name) return fromItem.project_name
    const fromFolder = pipelineFolders.find((folder) => folder.project_id === projectId)
    if (fromFolder?.project_name) return fromFolder.project_name
    return projectId
  }, [isProjectsMode, projects, projectId, pipelineItems, pipelineFolders])

  // v13 (2026-12，用户要求「点击面包屑下拉快速切换」):
  // 项目层级列出全部项目（进入对应项目目录）；每一级文件夹列出其父目录下的同级文件夹；
  // 根“流水线”仍直接返回项目列表。目录页数据已全部在前端，沿用现有 BreadcrumbSwitcher 搜索浮窗。
  const breadcrumbItems = useMemo<BreadcrumbSwitchItem[]>(() => {
    if (isProjectsMode || !projectExists) return []
    const goTo = (target: string) => {
      // 当前页路径与目标相同（例如点击当前项目/文件夹面包屑）时不重复 push 历史记录
      if (target !== location.pathname) navigate(target)
    }
    const items: BreadcrumbSwitchItem[] = [
      {
        label: '流水线',
        href: '/pipelines',
        onClick: () => goTo('/pipelines'),
      },
    ]
    const projectOptions: BreadcrumbSwitchOption[] = projectRows.map((row) => ({
      key: row.projectId ?? DEFAULT_PROJECT_SLUG,
      label: row.name,
      tooltip: row.name,
    }))
    if (projectOptions.length > 0) {
      const projectTarget = projectUrl(projectId)
      items.push({
        label: projectName,
        href: projectTarget,
        onClick: () => goTo(projectTarget),
        options: projectOptions,
        currentKey: projectId ?? DEFAULT_PROJECT_SLUG,
        onSwitch: (key) => goTo(projectUrl(normalizeProjectId(key))),
        popoverTitle: '切换项目',
      })
    } else {
      items.push({ label: projectName })
    }
    folderSegments.forEach((segment, index) => {
      const prefix = folderSegments.slice(0, index + 1).join('/')
      const parentPath = folderSegments.slice(0, index).join('/')
      // 同级文件夹通过父目录层的真实目录数据计算；父目录不存在时没有可切换项。
      const parentView = buildDirectoryView(
        projectId,
        parentPath,
        pipelineItems,
        pipelineFolders,
      )
      const options: BreadcrumbSwitchOption[] = parentView.folderExists
        ? parentView.rows
            .filter((row): row is FolderDirectoryRow => row.kind === 'folder')
            .map((row) => ({ key: row.path, label: `${row.name}/`, tooltip: row.path }))
        : []
      const folderTarget = folderUrl(projectId, prefix)
      if (options.length === 0) {
        items.push({ label: segment, href: folderTarget, onClick: () => goTo(folderTarget) })
        return
      }
      items.push({
        label: segment,
        href: folderTarget,
        onClick: () => goTo(folderTarget),
        options,
        currentKey: prefix,
        onSwitch: (key) => goTo(folderUrl(projectId, key)),
        popoverTitle: parentPath ? `切换文件夹：${parentPath}/` : '切换文件夹',
      })
    })
    return items
  }, [
    isProjectsMode,
    projectExists,
    projectId,
    projectName,
    projectRows,
    folderSegments,
    pipelineItems,
    pipelineFolders,
    location.pathname,
    navigate,
  ])

  const keywordValue = keyword.trim().toLowerCase()
  const filteredRows = useMemo(() => {
    if (!keywordValue) return rows
    return rows.filter((row) => {
      if (row.kind === 'project') {
        return (
          row.name.toLowerCase().includes(keywordValue) ||
          (row.projectId ?? '').toLowerCase().includes(keywordValue)
        )
      }
      if (row.kind === 'folder') {
        return (
          row.name.toLowerCase().includes(keywordValue) ||
          row.path.toLowerCase().includes(keywordValue)
        )
      }
      return (
        row.pipeline.name.toLowerCase().includes(keywordValue) ||
        row.pipeline.file.toLowerCase().includes(keywordValue)
      )
    })
  }, [rows, keywordValue])

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pagedRows = filteredRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const isLoading = pipelinesLoading || projectsLoading
  const isFetching = pipelinesFetching || projectsFetching
  // 根页必须等项目列表与流水线统计都就绪；目录页流水线是主数据，项目查询失败仍可用列表里的 project_name 兜底
  const fatalError = isProjectsMode
    ? (!pipelineData || !projectsData ? (projectsError ?? pipelinesError) : null)
    : !pipelineData
      ? pipelinesError
      : null
  const errorForRetry = isProjectsMode
    ? (projectsError ?? pipelinesError)
    : pipelinesError

  const tableLabel = isProjectsMode ? '项目列表' : '流水线目录'

  // 摘要统计：根页看全局项目/流水线与待修复数量；目录页只看当前层直接子项。
  const stats: OverviewStat[] = isProjectsMode
    ? [
        { key: 'projects', value: projectRows.length, unit: '个项目' },
        { key: 'pipelines', value: pipelineItems.length, unit: '条流水线' },
        ...(pipelineItems.some((item) => item.valid === false)
          ? [
              {
                key: 'invalid',
                value: pipelineItems.filter((item) => item.valid === false).length,
                unit: 'YAML 待修复',
                warning: true,
              },
            ]
          : []),
      ]
    : directoryView && projectExists && folderExists
      ? [
          { key: 'folders', value: directoryView.directFolderCount, unit: '个文件夹' },
          { key: 'pipelines', value: directoryView.directPipelineCount, unit: '条流水线' },
          ...(directoryView.invalidPipelineCount > 0
            ? [
                {
                  key: 'invalid',
                  value: directoryView.invalidPipelineCount,
                  unit: 'YAML 待修复',
                  warning: true,
                },
              ]
            : []),
        ]
      : []
  const showStats =
    isProjectsMode
      ? projectRows.length > 0
      : projectExists && folderExists && directoryView !== null
        ? directoryView.directFolderCount + directoryView.directPipelineCount > 0
        : false

  const handleOpenTrigger = (definitionId?: string, targetProjectId?: string | null) => {
    setTriggerDefinitionId(definitionId)
    setTriggerProjectId(targetProjectId ?? null)
    setTriggerOpen(true)
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    const targetProjectId = deleteTarget.projectId
    if (!targetProjectId) return
    try {
      if (deleteTarget.kind === 'pipeline') {
        await deletePipelineAsync({ projectId: targetProjectId, file: deleteTarget.pipeline.file })
        toast.success('流水线已删除')
      } else {
        // 非空文件夹必须显式 recursive=true；只含子文件夹没有流水线时也必须按非空处理，
        // 因此判断依据是“是否有任何后代条目”，不再沿用旧的 descendantPipelineCount > 0。
        const recursive =
          deleteTarget.descendantPipelineCount > 0 || deleteTarget.descendantFolderCount > 0
        await deleteFolderAsync({
          projectId: targetProjectId,
          folder: deleteTarget.path,
          recursive,
        })
        toast.success('文件夹已删除')
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : '删除失败')
      // 抛出给 ConfirmDialog：失败时保持弹窗打开便于重试
      throw err
    }
  }

  const deleteDescription = useMemo(() => {
    if (!deleteTarget) return ''
    if (deleteTarget.kind === 'folder') {
      const parts: string[] = []
      if (deleteTarget.descendantFolderCount > 0) {
        parts.push(`${deleteTarget.descendantFolderCount} 个子文件夹`)
      }
      if (deleteTarget.descendantPipelineCount > 0) {
        parts.push(`${deleteTarget.descendantPipelineCount} 条流水线`)
      }
      if (parts.length === 0) return `确定删除空文件夹「${deleteTarget.path}」？`
      return `文件夹「${deleteTarget.path}」包含 ${parts.join('、')}，确定递归删除？此操作不可恢复（运行历史保留）。`
    }
    return `确定删除「${deleteTarget.pipeline.name}」(${deleteTarget.pipeline.file})？删除后运行历史仍会保留。`
  }, [deleteTarget])

  const handleRefresh = () => {
    void Promise.all([refetchPipelines(), refetchProjects()])
  }

  const pageTitle = isProjectsMode
    ? '流水线'
    : folderSegments.length > 0
      ? folderSegments[folderSegments.length - 1]
      : projectExists
        ? projectName
        : (projectId ?? '默认项目')
  const pageDescription = isProjectsMode
    ? '选择项目，进入对应的流水线目录。'
    : !projectExists || !folderExists
      ? undefined
      : folderSegments.length > 0
        ? '浏览当前文件夹下的子文件夹与流水线。'
        : '浏览该项目下的文件夹与流水线。'

  // 新建流水线/文件夹时把当前项目与当前文件夹作为默认值，减少在深层目录里重复输入路径。
  // 根页不传；默认项目（_default）没有真实 project_id，也不能用于新建。
  const defaultProjectId = !isProjectsMode && projectExists && projectId ? projectId : undefined
  const defaultFolder = !isProjectsMode && projectExists && folderExists ? currentFolder : undefined

  const headerActions = (
    <div className="flex items-center gap-2.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={isFetching}
            aria-label="刷新"
            title="刷新"
            onClick={handleRefresh}
            className="text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RefreshCw aria-hidden="true" className={cn(isFetching && 'animate-spin')} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>刷新列表</TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" aria-label="新建" className="gap-1.5 pl-4 pr-3">
            <Plus data-icon="inline-start" aria-hidden="true" />
            新建
            <ChevronDown data-icon="inline-end" aria-hidden="true" className="opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48 [&_svg.lucide]:stroke-[1.75]">
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => setCreatePipelineOpen(true)}>
              <FilePlus aria-hidden="true" />
              新建流水线
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setCreateFolderOpen(true)}>
              <FolderPlus aria-hidden="true" />
              新建文件夹
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => setRegisterProjectOpen(true)}>
              <FolderInput aria-hidden="true" />
              注册项目目录
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )

  const searchPlaceholder = isProjectsMode ? '搜索项目名称' : '搜索文件夹或流水线'

  const commandBar = (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <SearchField
        value={keyword}
        onValueChange={setKeyword}
        placeholder={searchPlaceholder}
        aria-label={searchPlaceholder}
        clearLabel="清空搜索"
        className="w-full sm:w-72"
        inputProps={{ type: 'search' }}
        inputClassName="[&::-webkit-search-cancel-button]:appearance-none"
      />
      {showStats && <OverviewStats stats={stats} />}
    </div>
  )

  const tableHeader = (
    <TableHeader>
      <TableRow className="border-b border-border/60 hover:bg-transparent">
        {LIST_COLUMNS.map((column) => (
          <TableHead
            key={column.id}
            className={cn('h-10 text-[12px] font-medium text-muted-foreground', column.headClassName)}
          >
            {column.id === 'name' && isProjectsMode ? '项目' : column.header}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  )

  const renderTableBody = () => {
    if (isLoading) {
      return (
        <div className="min-h-0 flex-1 overflow-auto" aria-busy="true">
          <Table className="w-full table-fixed" aria-label={`${tableLabel}加载中`}>
            {tableHeader}
            <TableBody>
              {Array.from({ length: 8 }).map((_, rowIndex) => (
                <TableRow key={rowIndex} className="h-12 hover:bg-transparent">
                  {LIST_COLUMNS.map((column) => (
                    <TableCell key={column.id} className={cn('py-0', column.cellClassName)}>
                      <Skeleton className={cn('h-4', column.skeletonWidth)} />
                      {column.id === 'name' && <Skeleton className="mt-2 h-3 w-32" />}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )
    }

    if (fatalError) {
      return (
        <div className="flex min-h-0 flex-1 items-start justify-center p-6">
          <ErrorState
            title={isProjectsMode ? '项目列表加载失败' : '流水线目录加载失败'}
            description={errorForRetry instanceof Error ? errorForRetry.message : '请稍后重试'}
            onRetry={handleRefresh}
            className="max-w-xl"
          />
        </div>
      )
    }

    // 项目/文件夹不存在与搜索无结果是两种不同状态：不存在优先给出返回入口，
    // 不应被“无匹配”文案掩盖（例如直接打开过期收藏的 URL）。
    if (!isProjectsMode && (!projectExists || !folderExists)) {
      const notFoundProject = !projectExists
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6" data-testid="empty-state">
          <EmptyState
            title={notFoundProject ? '项目不存在' : '文件夹不存在'}
            description={
              notFoundProject
                ? '未找到该项目，可能已被移除或尚未注册。'
                : '未找到该文件夹，可能已被移动或删除。'
            }
            icon={notFoundProject ? FolderKanban : Folder}
            action={
              notFoundProject ? (
                <Button type="button" variant="outline" size="sm" asChild>
                  <Link to="/pipelines">返回项目列表</Link>
                </Button>
              ) : (
                <Button type="button" variant="outline" size="sm" asChild>
                  <Link to={projectUrl(projectId)}>返回项目根目录</Link>
                </Button>
              )
            }
          />
        </div>
      )
    }

    if (filteredRows.length === 0) {
      if (keywordValue) {
        return (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6" data-testid="empty-state">
            <EmptyState
              title={isProjectsMode ? '无匹配的项目' : '无匹配的文件夹或流水线'}
              description={
                isProjectsMode
                  ? `没有名称或 ID 匹配「${keyword.trim()}」的项目。`
                  : `当前目录没有名称或文件匹配「${keyword.trim()}」的文件夹或流水线。`
              }
              action={
                <Button type="button" variant="outline" size="sm" onClick={() => setKeyword('')}>
                  清除搜索
                </Button>
              }
            />
          </div>
        )
      }
      if (isProjectsMode) {
        return (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6" data-testid="empty-state">
            <EmptyState
              title="还没有项目"
              description="注册一个项目目录，开始管理该目录下的流水线。"
              icon={FolderKanban}
              action={
                <Button type="button" size="sm" onClick={() => setRegisterProjectOpen(true)}>
                  注册项目目录
                </Button>
              }
            />
          </div>
        )
      }
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6" data-testid="empty-state">
          <EmptyState
            title={folderSegments.length > 0 ? '文件夹是空的' : '这个项目还没有流水线'}
            description="这个目录里还没有流水线或子文件夹，可以新建一条流水线或先创建子文件夹。"
            icon={Folder}
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button type="button" size="sm" onClick={() => setCreatePipelineOpen(true)}>
                  <Plus data-icon="inline-start" aria-hidden="true" />
                  新建流水线
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setCreateFolderOpen(true)}
                >
                  新建文件夹
                </Button>
              </div>
            }
          />
        </div>
      )
    }

    return (
      <>
        <div className="min-h-0 flex-1 overflow-auto">
          <Table className="w-full table-fixed" aria-label={tableLabel}>
            {tableHeader}
            <TableBody>
              {pagedRows.map((row) => (
                <PipelineDirectoryTableRow
                  key={row.key}
                  row={row}
                  onOpenTrigger={handleOpenTrigger}
                  onRename={setRenameTarget}
                  onDelete={setDeleteTarget}
                />
              ))}
            </TableBody>
          </Table>
        </div>
        <CardFooter className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 bg-transparent px-5 py-1.5 text-[12px] leading-4 text-muted-foreground">
          <span>
            {keywordValue
              ? `搜索「${keyword.trim()}」：${filteredRows.length} 项`
              : isProjectsMode
                ? `共 ${filteredRows.length} 个项目`
                : `共 ${filteredRows.length} 项`}
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={safePage <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                上一页
              </Button>
              <span className="font-mono tabular-nums">
                {safePage} / {totalPages}
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={safePage >= totalPages}
                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              >
                下一页
              </Button>
            </div>
          )}
        </CardFooter>
      </>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-5 overflow-hidden bg-background p-8 [&_svg.lucide]:stroke-[1.75]">
      <PageHeader
        title={pageTitle}
        description={pageDescription}
        actions={headerActions}
        breadcrumb={
          !isProjectsMode && projectExists ? (
            <BreadcrumbSwitcher
              items={breadcrumbItems}
              ariaLabel="目录路径"
              className="text-[12.5px]"
            />
          ) : undefined
        }
      />

      {/* v13：沿用 v12 的卡片数据表与极简工具条，不新增容器风格。 */}
      <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0">
        <div className="shrink-0 border-b border-border/60 px-5 py-1.5">{commandBar}</div>
        {renderTableBody()}
      </Card>

      <TriggerRunModal
        open={triggerOpen}
        onClose={() => setTriggerOpen(false)}
        defaultDefinitionId={triggerDefinitionId}
        defaultProjectId={triggerProjectId}
      />
      <CreatePipelineModal
        open={createPipelineOpen}
        onClose={() => setCreatePipelineOpen(false)}
        defaultProjectId={defaultProjectId}
        defaultFolder={defaultFolder}
      />
      <CreateFolderModal
        open={createFolderOpen}
        onClose={() => setCreateFolderOpen(false)}
        defaultProjectId={defaultProjectId}
      />
      <RegisterProjectModal
        open={registerProjectOpen}
        onClose={() => setRegisterProjectOpen(false)}
      />
      <RenameModal
        open={!!renameTarget}
        onClose={() => setRenameTarget(null)}
        kind={renameTarget?.kind ?? 'pipeline'}
        projectId={renameTarget?.projectId ?? null}
        current={renameTarget?.current ?? ''}
      />
      {deleteTarget && (
        <ConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setDeleteTarget(null)
          }}
          title={deleteTarget.kind === 'folder' ? '删除文件夹' : '删除流水线'}
          description={deleteDescription}
          confirmLabel="删除"
          destructive
          onConfirm={handleConfirmDelete}
        />
      )}
    </div>
  )
}

/** 顶部统计摘要（复用 v12 的安静样式；不在每个页面重复拼分隔点与 warning 圆点） */
function OverviewStats({ stats }: { stats: OverviewStat[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted-foreground">
      {stats.map((stat, index) => (
        <Fragment key={stat.key}>
          {index > 0 && (
            <span aria-hidden="true" className="text-border">
              ·
            </span>
          )}
          {stat.warning ? (
            <span className="inline-flex items-center gap-1.5 text-warning">
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
              {stat.unit}{' '}
              <span className="font-mono font-medium tabular-nums">{stat.value}</span>
            </span>
          ) : (
            <span>
              <span className="font-mono font-medium tabular-nums text-foreground/80">
                {stat.value}
              </span>{' '}
              {stat.unit}
            </span>
          )}
        </Fragment>
      ))}
    </div>
  )
}

/** 最近运行列：流水线用自身 last_run，项目/文件夹用子树内最新一次运行（来自真实数据聚合） */
function DirectoryRunSummary({ run }: { run: DirectoryLatestRun | null }) {
  if (!run) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-muted-foreground/40" />
        未运行
      </span>
    )
  }
  const timeText = run.created_at ? dayjs(run.created_at).format('MM-DD HH:mm') : null
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <StatusBadge status={run.status as RunStatus} />
      <div className="flex max-w-full items-center gap-1.5 text-[12px] text-muted-foreground">
        {timeText && <span className="font-mono tabular-nums">{timeText}</span>}
        {timeText && (
          <span aria-hidden="true" className="text-border">
            ·
          </span>
        )}
        <span className="truncate">
          {run.operator ? run.operatorNickname || run.operator : '系统'}
        </span>
      </div>
    </div>
  )
}

/** YAML 校验失败提示：只对非法行渲染图标，保留原 tooltip 的错误路径/行列信息 */
function InvalidYamlWarning({ error }: { error: ValidationError | null }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="YAML 校验失败"
          className="size-5 shrink-0 rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={(event) => event.stopPropagation()}
        >
          <AlertTriangle aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs whitespace-normal">
        {error ? (
          <div className="flex flex-col gap-0.5">
            <span className="font-medium">YAML 校验失败</span>
            <span className="font-mono text-[11px]">
              {error.path ? `${error.path}: ` : ''}
              {error.line != null ? `行 ${error.line}` : ''}
              {error.column != null ? `:${error.column} ` : ''}— {error.message}
            </span>
          </div>
        ) : (
          'YAML 校验失败'
        )}
      </TooltipContent>
    </Tooltip>
  )
}

/** 表格行（项目/文件夹/流水线共用一套列，按 kind 渲染名称、内容、最近运行与操作） */
function PipelineDirectoryTableRow({
  row,
  onOpenTrigger,
  onRename,
  onDelete,
}: {
  row: DirectoryRow
  onOpenTrigger: (definitionId?: string, projectId?: string | null) => void
  onRename: (target: RenameTarget) => void
  onDelete: (target: DeleteTarget) => void
}) {
  const isProject = row.kind === 'project'
  const isFolder = row.kind === 'folder'
  const isPipeline = row.kind === 'pipeline'
  const canManage = !!row.projectId && !isProject
  const href = isProject
    ? projectUrl(row.projectId)
    : isFolder
      ? folderUrl(row.projectId, row.path)
      : pipelineUrl(row.projectId, row.pipeline)

  const handleDelete = () => {
    if (isPipeline || isFolder) onDelete(row)
  }

  return (
    <TableRow
      data-kind={row.kind}
      className={cn(
        'border-border/60 transition-colors',
        isPipeline ? 'h-12' : 'h-10',
        isPipeline && row.pipeline.valid === false && 'bg-destructive/[0.035] hover:bg-destructive/[0.06]',
      )}
    >
      <TableCell className="max-w-0 py-0 pr-3 pl-5">
        <div className="flex min-w-0 items-center gap-2">
          {isProject ? (
            <FolderKanban aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          ) : isFolder ? (
            <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <Workflow
              aria-hidden="true"
              className={cn(
                'size-4 shrink-0',
                row.pipeline.valid === false ? 'text-destructive' : 'text-muted-foreground',
              )}
            />
          )}
          {isPipeline ? (
            <div className="flex min-w-0 flex-col gap-0.5">
              <div className="flex min-w-0 items-center gap-1">
                <Link
                  to={href}
                  className="min-w-0 truncate align-bottom text-[14px] font-medium text-foreground underline-offset-4 hover:underline"
                  title={row.pipeline.name}
                >
                  {row.pipeline.name}
                </Link>
                {row.pipeline.valid === false && (
                  <InvalidYamlWarning error={row.pipeline.validation_error} />
                )}
              </div>
              <Link
                to={href}
                className="min-w-0 truncate align-bottom font-mono text-[12px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                title={row.pipeline.file}
              >
                {row.pipeline.file}
              </Link>
            </div>
          ) : (
            <Link
              to={href}
              className={cn(
                'min-w-0 truncate align-bottom underline-offset-4 hover:underline',
                isProject
                  ? 'text-[13.5px] font-semibold tracking-[-0.01em] text-foreground'
                  : 'font-mono text-[13px] font-medium text-foreground',
              )}
              title={isFolder ? `${row.path}/` : row.name}
            >
              {isFolder ? `${row.name}/` : row.name}
            </Link>
          )}
        </div>
      </TableCell>
      <TableCell className="truncate px-4 py-0 text-[12.5px] whitespace-nowrap text-muted-foreground">
        {isPipeline ? (
          <span className="tabular-nums">
            {row.pipeline.task_count} 个任务 · {row.pipeline.subpipeline_count} 条子流水线
          </span>
        ) : (
          <span className="tabular-nums">
            {row.folderCount} 个文件夹 · {row.pipelineCount} 条流水线
          </span>
        )}
      </TableCell>
      <TableCell className="px-4 py-0 whitespace-nowrap">
        <DirectoryRunSummary run={row.latestRun} />
      </TableCell>
      <TableCell className="py-0 pr-4 pl-1 text-right whitespace-nowrap">
        <div className="flex items-center justify-end gap-0.5">
          {isPipeline && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rounded-full text-muted-foreground hover:text-foreground"
              aria-label="触发运行"
              title="触发运行"
              onClick={() => onOpenTrigger(row.pipeline.id, row.projectId)}
            >
              <Play aria-hidden="true" />
            </Button>
          )}
          {(isPipeline || isFolder) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="rounded-full text-muted-foreground hover:text-foreground"
                  aria-label="更多操作"
                  title="更多操作"
                >
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40 [&_svg.lucide]:stroke-[1.75]">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    disabled={!canManage}
                    onSelect={() => {
                      if (isPipeline) {
                        onRename({
                          kind: 'pipeline',
                          projectId: row.projectId,
                          current: row.pipeline.file,
                        })
                      } else if (isFolder) {
                        onRename({ kind: 'folder', projectId: row.projectId, current: row.path })
                      }
                    }}
                  >
                    <Pencil aria-hidden="true" />
                    重命名
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" disabled={!canManage} onSelect={handleDelete}>
                    <Trash2 aria-hidden="true" />
                    删除
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {isProject && (
            <Button
              asChild
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rounded-full text-muted-foreground hover:text-foreground"
            >
              <Link to={href} aria-label={`进入项目 ${row.name}`} title={`进入 ${row.name}`}>
                <ChevronRight aria-hidden="true" />
              </Link>
            </Button>
          )}
        </div>
      </TableCell>
    </TableRow>
  )
}

/**
 * v12 (2026-12-18): 4 列数据表列定义（名称 / 内容 / 最近运行 / 操作）。
 * v13 (2026-12): 第二列表头改为「内容」——项目/文件夹行显示子项计数，
 * 流水线行仍显示任务/子流水线计数；各列宽度不变，保持 1440/1280 单行扫读。
 */
const LIST_COLUMNS = [
  {
    id: 'name',
    header: '名称',
    headClassName: 'w-[42%] pl-5',
    cellClassName: 'max-w-0 py-0 pr-3 pl-5',
    skeletonWidth: 'w-40',
  },
  {
    id: 'meta',
    header: '内容',
    headClassName: 'w-[20%] px-4',
    cellClassName: 'px-4 py-0',
    skeletonWidth: 'w-28',
  },
  {
    id: 'run',
    header: '最近运行',
    headClassName: 'w-[23%] px-4',
    cellClassName: 'px-4 py-0',
    skeletonWidth: 'w-28',
  },
  {
    id: 'actions',
    header: '操作',
    headClassName: 'w-[15%] pr-4 pl-1 text-right',
    cellClassName: 'pr-4 pl-1 py-0 text-right',
    skeletonWidth: 'w-12',
  },
] as const
