import {
  useState,
  useMemo,
  useCallback,
  useRef,
  useEffect,
  useDeferredValue,
  type MouseEvent,
} from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FilePlus,
  Folder,
  FolderInput,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Workflow,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import dayjs from 'dayjs'
import { toast } from 'sonner'
import { usePipelines, useDeletePipeline, useDeleteFolder } from '@/api/pipelines'
import { PageHeader } from '@/components/app/page-header'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { SearchField } from '@/components/app/search-field'
import { StatusBadge } from '@/components/app/status-badge'
import { ConfirmDialog } from '@/components/app/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardFooter } from '@/components/ui/card'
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
import type { PipelineSummary, RunStatus } from '@/types'
import { cn } from '@/lib/utils'

/** 行类型（沿用原树结构：project → folder / pipeline → pipeline） */
type Row =
  | (PipelineSummary & { kind: 'project'; children: Row[]; pipelineCount: number })
  | (PipelineSummary & {
      kind: 'folder'
      children: PipelineSummary[]
      pipelineCount: number
      descendantCount: number
    })
  | (PipelineSummary & { kind: 'pipeline' })

const PAGE_SIZE = 50

/**
 * v12 (2026-12-18，第五轮 Apple × Vercel/Linear「去 AI 感」组件级重设计)：
 * 用户指出 v9 仍“非常 AI”，要求参考 Apple 并做成 Vercel / Linear 的样式。
 * 本轮列表按 round5-audit.md §3/§5 收敛：
 * - 删掉 Airflow 矩阵式「最近 5 次」彩色方块列与 sparkline 成功率列 —— 它们让每一行都像在喊彩色的
 *   “AI BI 仪表盘”；列表只需要回答「这是什么 / 多大 / 最近一次怎样 / 能做什么」；
 * - 4 列紧凑台账（名称 / 任务 / 最近运行 / 操作），行高 48px、分组行 32px（Apple 留白 + Linear 密度平衡；
 *   实际在 1440×900、p-8 + 32px 标题 + 20px 区间留白下必须完整露出 8 条真实流水线 + 页脚，
 *   因此行高/表头/页脚按可用高度反推收紧，而不是照抄 56px 把最后一行压在页脚下面）；
 * - 单色图标、无彩色瓦片/胶囊：项目/文件夹/流水线只用 15px muted Lucide 线性图标，计数为安静 mono 文本；
 * - 搜索框改用公共 SearchField（胶囊轨道），右侧摘要收敛为 muted 文本 + warning 小点「YAML 待修复 1」；
 * - 状态由 StatusBadge 的「7px 色点 + 文字」承担；无运行的流水线显示中性「未运行」；
 * - 所有既有行为/权限/弹窗/toast/默认展开/搜索空态/e2e 名称保持（仅删除已不需要的 useRuns 查询）。
 */
export default function PipelineListPage() {
  const { data, isLoading, isFetching, error, refetch } = usePipelines()
  const [keyword, setKeyword] = useState('')
  // v2 (2026-07): 性能优化 — 搜索输入立即响应，但分组/过滤延迟到下一帧，
  // 避免每次按键都重建整张分组表格（含几十个 SVG 成功率图）。
  const deferredKeyword = useDeferredValue(keyword)
  const [triggerOpen, setTriggerOpen] = useState(false)
  const [triggerDefinitionId, setTriggerDefinitionId] = useState<string | undefined>()
  const [triggerProjectId, setTriggerProjectId] = useState<string | null>(null)
  const [expandedRowKeys, setExpandedRowKeys] = useState<Set<string>>(new Set())
  const [page, setPage] = useState(1)

  // v3 (2026-09): 网页端新建/注册/重命名/删除的状态与操作
  const [createPipelineOpen, setCreatePipelineOpen] = useState(false)
  const [createFolderOpen, setCreateFolderOpen] = useState(false)
  const [registerProjectOpen, setRegisterProjectOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState<{
    kind: 'pipeline' | 'folder'
    projectId: string
    current: string
  } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Row | null>(null)
  const deletePipeline = useDeletePipeline()
  const deleteFolder = useDeleteFolder()
  // mutateAsync 引用稳定；解构避免下方 useCallback 依赖变化
  const { mutateAsync: deletePipelineAsync } = deletePipeline
  const { mutateAsync: deleteFolderAsync } = deleteFolder

  const filtered = useMemo(() => {
    const list = data?.items ?? []
    if (!deferredKeyword.trim()) return list
    const kw = deferredKeyword.toLowerCase()
    return list.filter(
      (p) => p.name.toLowerCase().includes(kw) || p.file.toLowerCase().includes(kw),
    )
  }, [data?.items, deferredKeyword])

  // 按 project -> folder 两级分组
  const rows = useMemo<Row[]>(() => {
    // v3 (2026-09): 搜索时只保留命中流水线的分组；空文件夹没有可匹配内容，直接隐藏
    const keywordActive = !!deferredKeyword.trim()
    const projectGroups = new Map<string, PipelineSummary[]>()
    const projectNames = new Map<string, string | null>()
    const emptyFolders = new Map<string, Set<string>>()

    for (const p of filtered) {
      const pid = p.project_id || '__default__'
      if (!projectGroups.has(pid)) {
        projectGroups.set(pid, [])
        projectNames.set(pid, p.project_name)
      }
      projectGroups.get(pid)!.push(p)
    }

    // 合并后端目录扫描返回的空文件夹
    if (!keywordActive) {
      for (const f of data?.folders ?? []) {
        const pid = f.project_id || '__default__'
        if (!projectGroups.has(pid)) {
          projectGroups.set(pid, [])
          projectNames.set(pid, f.project_name ?? null)
        }
        if (!emptyFolders.has(pid)) emptyFolders.set(pid, new Set())
        emptyFolders.get(pid)!.add(f.folder)
      }
    }

    const out: Row[] = []
    // v8 (2026-12): 项目排序从「按随机 project_id 字典序」改为「按项目内流水线数量降序」。
    // 为什么：id 字典序没有用户语义，且内容最多的项目（如种子数据 taskpps-demo，10 条）会被排到
    // 后面，首屏只剩少量折叠内容；按规模降序让最丰富的项目先展开出现，数量相同再用项目名/ID 稳定排序。
    const sortedProjects = [...projectGroups.keys()].sort((a, b) => {
      const countDiff = (projectGroups.get(b)?.length ?? 0) - (projectGroups.get(a)?.length ?? 0)
      if (countDiff !== 0) return countDiff
      const nameA = projectNames.get(a) || (a === '__default__' ? '' : a)
      const nameB = projectNames.get(b) || (b === '__default__' ? '' : b)
      return nameA.localeCompare(nameB, 'zh-CN') || a.localeCompare(b)
    })

    for (const pid of sortedProjects) {
      const projectPipelines = projectGroups.get(pid)!
      // Issue #184: 折叠行显示 project_name 而非 project_id
      const projectName = projectNames.get(pid) || projectPipelines[0]?.project_name || pid
      const projectLabel = pid === '__default__' ? '' : projectName

      const folderGroups = new Map<string, PipelineSummary[]>()
      for (const p of projectPipelines) {
        const folder = p.folder || ''
        if (!folderGroups.has(folder)) folderGroups.set(folder, [])
        folderGroups.get(folder)!.push(p)
      }
      for (const folder of emptyFolders.get(pid) ?? []) {
        if (!folderGroups.has(folder)) folderGroups.set(folder, [])
      }

      const children: Row[] = []
      const sortedFolders = [...folderGroups.keys()].sort()

      for (const folder of sortedFolders) {
        const folderPipelines = folderGroups.get(folder)!
        if (folder === '') {
          for (const p of folderPipelines) {
            children.push({ ...p, kind: 'pipeline' as const })
          }
        } else {
          // 递归删除时的真实影响范围：包含子文件夹中的流水线
          const descendantCount = projectPipelines.filter(
            (p) => (p.folder || '') === folder || (p.folder || '').startsWith(`${folder}/`),
          ).length
          children.push({
            id: '',
            name: folder,
            file: '',
            folder,
            project_id: pid === '__default__' ? null : pid,
            project_name: null,
            task_count: folderPipelines.reduce((s, c) => s + c.task_count, 0),
            subpipeline_count: folderPipelines.reduce(
              (s, c) => s + c.subpipeline_count,
              0,
            ),
            last_run: null,
            last_operator: null,
            last_operator_nickname: null,
            success_rate:
              folderPipelines.reduce((s, c) => s + c.success_rate, 0) /
              Math.max(folderPipelines.length, 1),
            recent_runs: [],
            valid: true,
            validation_error: null,
            kind: 'folder',
            children: folderPipelines.map((p) => ({ ...p, kind: 'pipeline' as const })),
            pipelineCount: folderPipelines.length,
            descendantCount,
          })
        }
      }

      const pipelineCount =
        children.filter((c) => c.kind === 'pipeline').length +
        children.filter((c) => c.kind === 'folder').length

      // 单项目无 folder 时不要 project 包裹层
      if (sortedProjects.length === 1 && !projectLabel) {
        out.push(...children)
      } else {
        out.push({
          id: '',
          name: projectLabel || '(default)',
          file: '',
          folder: '',
          project_id: pid === '__default__' ? null : pid,
          project_name: projectName,
          task_count: projectPipelines.reduce((s, c) => s + c.task_count, 0),
          subpipeline_count: projectPipelines.reduce(
            (s, c) => s + c.subpipeline_count,
            0,
          ),
          last_run: null,
          last_operator: null,
          last_operator_nickname: null,
          success_rate:
            projectPipelines.length > 0
              ? projectPipelines.reduce((s, c) => s + c.success_rate, 0) /
                projectPipelines.length
              : 0,
          recent_runs: [],
          valid: true,
          validation_error: null,
          kind: 'project',
          children,
          pipelineCount,
        })
      }
    }
    return out
  }, [filtered, data?.folders, deferredKeyword])

  const isExpandable = useCallback((r: Row) => r.kind === 'project' || r.kind === 'folder', [])

  /**
   * 统一的行 key 生成。
   * pipeline 使用 record.id（唯一），不能用 record.file — 不同项目下可能有同名文件；
   * folder 加入 project_id 防止跨项目同名文件夹 key 冲突；
   * 非法 YAML 无 DB 定义（id 为空）时用 project_id + file 保证唯一。
   */
  const getRowKey = useCallback((record: Row): string => {
    if (record.kind === 'project') return `__proj__${record.name}`
    if (record.kind === 'folder') return `__folder__${record.project_id}__${record.name}`
    if (record.valid === false) {
      return `__invalid__${record.project_id ?? '__default__'}__${record.file}`
    }
    return record.id
  }, [])

  /**
   * 自定义展开/折叠切换，不依赖表格内部状态。
   * 折叠父行时同时清除子行展开状态，防止重新展开时子文件夹自动展开（"展开多出来内容"）。
   */
  const toggleExpand = useCallback(
    (key: string, record?: Row) => {
      setExpandedRowKeys((prev) => {
        const next = new Set(prev)
        if (next.has(key)) {
          next.delete(key)
          if (record?.kind === 'project') {
            for (const child of record.children) {
              if (child.kind === 'folder') next.delete(getRowKey(child))
            }
          }
        } else {
          next.add(key)
        }
        return next
      })
    },
    [getRowKey],
  )

  // 首次加载时决定默认展开：
  // v4 (2026-12): 第二轮 critique P1 —— 首屏必须看到真实流水线。
  // 项目级沿用「≤10 展开、>10 收起」；对默认展开的项目，非空文件夹一并展开（空文件夹保持收起），
  // 这样 1440×900 首屏直接露出 8 条以上真实流水线行，而不是一屏项目和文件夹分组。
  const defaultedRef = useRef(false)
  useEffect(() => {
    if (defaultedRef.current || rows.length === 0) return
    defaultedRef.current = true
    const keys = new Set<string>()
    for (const r of rows) {
      if (r.kind !== 'project') continue
      if ((r.pipelineCount ?? 0) > 10) continue
      keys.add(getRowKey(r))
      for (const child of r.children) {
        if (child.kind === 'folder' && child.pipelineCount > 0) {
          keys.add(getRowKey(child))
        }
      }
    }
    setExpandedRowKeys(keys)
  }, [rows, getRowKey])

  // v4 (2026-12): 搜索时把命中的分组自动展开，保证过滤结果立刻可见；
  // 否则流水线藏在折叠的文件夹里，用户会误以为搜索没结果。
  useEffect(() => {
    if (!deferredKeyword.trim() || rows.length === 0) return
    setExpandedRowKeys((prev) => {
      const next = new Set(prev)
      for (const r of rows) {
        if (r.kind !== 'project') continue
        next.add(getRowKey(r))
        for (const child of r.children) {
          if (child.kind === 'folder' && child.pipelineCount > 0) {
            next.add(getRowKey(child))
          }
        }
      }
      return next
    })
  }, [deferredKeyword, rows, getRowKey])

  // 搜索词变化时回到第一页，避免停留在不存在的页码
  useEffect(() => {
    setPage(1)
  }, [deferredKeyword])

  // 把树按展开状态展平为可见行（带深度），同时保留行 key 供展开按钮使用
  const visibleRows = useMemo(() => {
    const out: Array<{ row: Row; depth: number; key: string; expanded: boolean }> = []
    const walk = (row: Row, depth: number) => {
      const key = getRowKey(row)
      const expandable = isExpandable(row)
      const expanded = expandedRowKeys.has(key)
      out.push({ row, depth, key, expanded })
      if (!expandable || !expanded) return
      if (row.kind === 'project') {
        for (const child of row.children) walk(child, depth + 1)
      } else if (row.kind === 'folder') {
        for (const child of row.children) {
          walk({ ...child, kind: 'pipeline' } as Row, depth + 1)
        }
      }
    }
    for (const row of rows) walk(row, 0)
    return out
  }, [rows, expandedRowKeys, getRowKey, isExpandable])

  const totalPages = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pagedRows = visibleRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const handleOpenTrigger = useCallback(
    (definitionId?: string, projectId?: string | null) => {
      setTriggerDefinitionId(definitionId)
      setTriggerProjectId(projectId ?? null)
      setTriggerOpen(true)
    },
    [],
  )

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget?.project_id) return
    const projectId = deleteTarget.project_id
    try {
      if (deleteTarget.kind === 'pipeline') {
        await deletePipelineAsync({ projectId, file: deleteTarget.file })
        toast.success('流水线已删除')
      } else if (deleteTarget.kind === 'folder') {
        const recursive = deleteTarget.descendantCount > 0
        await deleteFolderAsync({ projectId, folder: deleteTarget.folder, recursive })
        toast.success('文件夹已删除')
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : '删除失败')
      // 抛出给 ConfirmDialog：失败时保持弹窗打开便于重试
      throw err
    }
  }, [deleteTarget, deletePipelineAsync, deleteFolderAsync])

  const stopRowClick = (event: MouseEvent) => event.stopPropagation()

  const deleteDescription = useMemo(() => {
    if (!deleteTarget) return ''
    if (deleteTarget.kind === 'folder') {
      const count = deleteTarget.descendantCount
      return count > 0
        ? `文件夹「${deleteTarget.folder}」包含 ${count} 条流水线，确定递归删除？此操作不可恢复（运行历史保留）。`
        : `确定删除空文件夹「${deleteTarget.folder}」？`
    }
    if (deleteTarget.kind === 'pipeline') {
      return `确定删除「${deleteTarget.name}」(${deleteTarget.file})？删除后运行历史仍会保留。`
    }
    return ''
  }, [deleteTarget])

  // v3 (2026-12): 第二轮视觉重设计 —— 抬头索引摘要只用接口返回的真实数据。
  // v4 (2026-12): 收敛为「项目数 + 流水线数 + 校验异常（仅异常时出现）」，
  // 参考 Vercel/GitHub 列表页克制的抬头，不把每个统计数字都堆给用户。
  const overview = useMemo(() => {
    const items = data?.items ?? []
    const folders = data?.folders ?? []
    const projectKeys = new Set<string>()
    for (const p of items) projectKeys.add(p.project_id ?? '__default__')
    for (const f of folders) projectKeys.add(f.project_id ?? '__default__')
    return {
      projects: projectKeys.size,
      pipelines: items.length,
      invalid: items.filter((p) => p.valid === false).length,
    };
  }, [data?.items, data?.folders])

  // v12 (2026-12-18): 动作区只保留安静的重置图标（ghost 圆形）+ 唯一主操作「新建」黑/白胶囊；
  // 列表级无目标「触发运行」仍移除，触发入口保留在每条流水线行内（既有 e2e/单测契约）。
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
            onClick={() => void refetch()}
            className="text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RefreshCw
              aria-hidden="true"
              className={cn(isFetching && 'animate-spin')}
            />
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

  // v12 (2026-12-18): 工具条收敛 —— 胶囊 SearchField + 右侧无图标安静摘要；
  // 「YAML 待修复 N」改为 warning 小点 + 文本（不再用彩色描边胶囊），只在异常时出现。
  const commandBar = (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <SearchField
        value={keyword}
        onValueChange={setKeyword}
        placeholder="搜索流水线名称或文件"
        aria-label="搜索流水线名称或文件"
        clearLabel="清空搜索"
        className="w-full sm:w-72"
        inputProps={{ type: 'search' }}
        inputClassName="[&::-webkit-search-cancel-button]:appearance-none"
      />
      {data && overview.pipelines > 0 && (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted-foreground">
          <span>
            <span className="font-mono font-medium tabular-nums text-foreground/80">{overview.projects}</span>{' '}
            个项目
          </span>
          <span aria-hidden="true" className="text-border">·</span>
          <span>
            <span className="font-mono font-medium tabular-nums text-foreground/80">{overview.pipelines}</span>{' '}
            条流水线
          </span>
          {overview.invalid > 0 && (
            <>
              <span aria-hidden="true" className="text-border">·</span>
              <span className="inline-flex items-center gap-1.5 text-warning">
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
                YAML 待修复{' '}
                <span className="font-mono font-medium tabular-nums">{overview.invalid}</span>
              </span>
            </>
          )}
        </div>
      )}
    </div>
  )

  // v12 (2026-12-18): 官方表头无灰底、无重边框；只靠 12px muted 文字与 hairline 分隔。
  const tableHeader = (
    <TableHeader>
      <TableRow className="border-b border-border/60 hover:bg-transparent">
        {LIST_COLUMNS.map((column) => (
          <TableHead
            key={column.id}
            className={cn('h-10 text-[12px] font-medium text-muted-foreground', column.headClassName)}
          >
            {column.header}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  )

  const renderTableBody = () => {
    if (isLoading) {
      return (
        <div className="min-h-0 flex-1 overflow-auto" aria-busy="true">
          <Table className="w-full table-fixed" aria-label="流水线列表加载中">
            {tableHeader}
            <TableBody>
              {Array.from({ length: 8 }).map((_, rowIndex) => (
                <TableRow key={rowIndex} className="h-12 hover:bg-transparent">
                  {LIST_COLUMNS.map((column) => (
                    <TableCell
                      key={column.id}
                      className={cn('py-0', column.cellClassName)}
                    >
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

    if (error && !data) {
      return (
        <div className="flex min-h-0 flex-1 items-start justify-center p-6">
          <ErrorState
            title="流水线加载失败"
            description={error instanceof Error ? error.message : '请稍后重试'}
            onRetry={() => void refetch()}
            className="max-w-xl"
          />
        </div>
      )
    }

    if (rows.length === 0) {
      if (deferredKeyword.trim()) {
        return (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6" data-testid="empty-state">
            <EmptyState
              title="无匹配的流水线"
              description={`没有名称或文件匹配「${deferredKeyword.trim()}」的流水线。`}
              action={
                <Button type="button" variant="outline" size="sm" onClick={() => setKeyword('')}>
                  清除搜索
                </Button>
              }
            />
          </div>
        )
      }
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6" data-testid="empty-state">
          <EmptyState
            title="还没有流水线"
            description="新建一条流水线开始编排，或先注册一个项目目录。"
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
                  onClick={() => setRegisterProjectOpen(true)}
                >
                  注册项目目录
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
          <Table className="w-full table-fixed" aria-label="流水线列表">
            {tableHeader}
            <TableBody>
              {pagedRows.map(({ row, depth, key, expanded }) => {
                const isPipeline = row.kind === 'pipeline'
                const expandable = isExpandable(row)
                const canManage = !!row.project_id
                const latestRun = isPipeline ? row.last_run : null
                const href =
                  row.valid !== false
                    ? `/pipelines/${row.project_id}/${encodeURIComponent(row.id)}`
                    : `/pipelines/${row.project_id}/_file_/${encodeURIComponent(row.file)}`
                return (
                  <TableRow
                    key={key}
                    data-kind={row.kind}
                    data-expanded={expandable ? expanded : undefined}
                    className={cn(
                      'border-border/60 transition-colors',
                      isPipeline ? 'h-12' : 'h-8',
                      row.kind === 'project' && 'bg-muted/25 hover:bg-muted/40',
                      row.kind === 'folder' && 'hover:bg-muted/35',
                      isPipeline && 'hover:bg-muted/35',
                      isPipeline && row.valid === false && 'bg-destructive/[0.035] hover:bg-destructive/[0.06]',
                    )}
                  >
                    <TableCell className={cn('max-w-0 py-0 pr-3 pl-5')}>
                      <div
                        className="flex min-w-0 items-center gap-1.5"
                        style={{ paddingLeft: depth * 18 }}
                      >
                        {expandable ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="pipeline-expand-icon size-6 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                            aria-expanded={expanded}
                            aria-label={`${expanded ? '收起' : '展开'} ${row.name}`}
                            title={expanded ? `收起 ${row.name}` : `展开 ${row.name}`}
                            onClick={(event) => {
                              stopRowClick(event)
                              toggleExpand(key, row)
                            }}
                          >
                            <ChevronRight
                              aria-hidden="true"
                              className={cn(
                                'transition-transform duration-150',
                                expanded && 'rotate-90',
                              )}
                            />
                          </Button>
                        ) : (
                          <span className="-my-1 inline-block size-6 shrink-0" aria-hidden="true" />
                        )}
                        {row.kind === 'project' && (
                          <>
                            <FolderKanban
                              aria-hidden="true"
                              className="size-4 shrink-0 text-muted-foreground"
                            />
                            <span
                              className="min-w-0 truncate text-[13.5px] font-semibold tracking-[-0.01em] text-foreground"
                              title={row.name}
                            >
                              {row.name}
                            </span>
                            <span className="ml-0.5 shrink-0 font-mono text-[11.5px] font-normal tabular-nums text-muted-foreground">
                              {projectPipelineTotal(row)}
                            </span>
                          </>
                        )}
                        {row.kind === 'folder' && (
                          <>
                            {expanded ? (
                              <FolderOpen aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                            ) : (
                              <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                            )}
                            <span
                              className="min-w-0 truncate font-mono text-[13px] font-medium text-foreground"
                              title={`${row.name}/`}
                            >
                              {row.name}/
                            </span>
                            <span className="ml-0.5 shrink-0 font-mono text-[11.5px] font-normal tabular-nums text-muted-foreground">
                              {row.pipelineCount}
                            </span>
                          </>
                        )}
                        {isPipeline && (
                          <>
                            <Workflow
                              aria-hidden="true"
                              className={cn(
                                'size-4 shrink-0',
                                row.valid === false ? 'text-destructive' : 'text-muted-foreground',
                              )}
                            />
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <div className="flex min-w-0 items-center gap-1">
                                <Link
                                  to={href}
                                  onClick={stopRowClick}
                                  className="min-w-0 truncate align-bottom text-[14px] font-medium text-foreground underline-offset-4 hover:underline"
                                  title={row.name}
                                >
                                  {row.name}
                                </Link>
                                {row.valid === false && (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        aria-label="YAML 校验失败"
                                        className="size-5 shrink-0 rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                                        onClick={stopRowClick}
                                      >
                                        <AlertTriangle aria-hidden="true" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent className="max-w-xs whitespace-normal">
                                      {row.validation_error ? (
                                        <div className="flex flex-col gap-0.5">
                                          <span className="font-medium">YAML 校验失败</span>
                                          <span className="font-mono text-[11px]">
                                            {row.validation_error.path
                                              ? `${row.validation_error.path}: `
                                              : ''}
                                            {row.validation_error.line != null
                                              ? `行 ${row.validation_error.line}`
                                              : ''}
                                            {row.validation_error.column != null
                                              ? `:${row.validation_error.column} `
                                              : ''}
                                            — {row.validation_error.message}
                                          </span>
                                        </div>
                                      ) : (
                                        'YAML 校验失败'
                                      )}
                                    </TooltipContent>
                                  </Tooltip>
                                )}
                              </div>
                              <Link
                                to={href}
                                onClick={stopRowClick}
                                className="min-w-0 truncate align-bottom font-mono text-[12px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                                title={row.file}
                              >
                                {row.file}
                              </Link>
                            </div>
                          </>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="truncate px-4 py-0 text-[12.5px] whitespace-nowrap text-muted-foreground">
                      {isPipeline ? (
                        <span className="tabular-nums">
                          {row.task_count} 个任务 · {row.subpipeline_count} 条子流水线
                        </span>
                      ) : row.kind === 'project' ? (
                        <span className="tabular-nums">
                          {projectFolderCount(row)} 个文件夹 · {projectPipelineTotal(row)} 条流水线
                        </span>
                      ) : (
                        <span className="tabular-nums">{row.pipelineCount} 个文件</span>
                      )}
                    </TableCell>
                    <TableCell className="px-4 py-0 whitespace-nowrap">
                      {!isPipeline ? null : latestRun ? (
                        <div className="flex min-w-0 flex-col items-start gap-1">
                          <StatusBadge status={latestRun.status as RunStatus} />
                          <div className="flex max-w-full items-center gap-1.5 text-[12px] text-muted-foreground">
                            <span className="font-mono tabular-nums">
                              {dayjs(latestRun.created_at).format('MM-DD HH:mm')}
                            </span>
                            <span aria-hidden="true" className="text-border">·</span>
                            <span className="truncate">
                              {row.last_operator
                                ? row.last_operator_nickname || row.last_operator
                                : '系统'}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
                          <span
                            aria-hidden="true"
                            className="size-1.5 shrink-0 rounded-full bg-muted-foreground/40"
                          />
                          未运行
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="py-0 pr-4 pl-1 text-right whitespace-nowrap">
                      {row.kind === 'project' ? null : (
                        <div className="flex items-center justify-end gap-0.5">
                          {isPipeline && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="rounded-full text-muted-foreground hover:text-foreground"
                              aria-label="触发运行"
                              title="触发运行"
                              onClick={() => handleOpenTrigger(row.id, row.project_id)}
                            >
                              <Play aria-hidden="true" />
                            </Button>
                          )}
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
                                    if (!row.project_id) return
                                    setRenameTarget({
                                      kind: isPipeline ? 'pipeline' : 'folder',
                                      projectId: row.project_id,
                                      current: isPipeline ? row.file : row.folder,
                                    })
                                  }}
                                >
                                  <Pencil aria-hidden="true" />
                                  重命名
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  variant="destructive"
                                  disabled={!canManage}
                                  onSelect={() => setDeleteTarget(row)}
                                >
                                  <Trash2 aria-hidden="true" />
                                  删除
                                </DropdownMenuItem>
                              </DropdownMenuGroup>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
        <CardFooter className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 bg-transparent px-5 py-1.5 text-[12px] leading-4 text-muted-foreground">
          <span>
            {deferredKeyword.trim()
              ? `搜索「${deferredKeyword.trim()}」：${visibleRows.length} 行`
              : `共 ${visibleRows.length} 行 · ${overview.pipelines} 条流水线`}
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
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
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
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
        title="流水线"
        description="按项目浏览流水线编排与最近运行状态。"
        actions={headerActions}
      />

      {/* v12 (2026-12-18): 官方 Card 数据表 —— 极简工具条 / 4 列表格 / 安静页脚。
          表头无灰底，卡片圆角 21.6px（Apple/Linear 大圆角卡片），边框 hairline。 */}
      <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0">
        <div className="shrink-0 border-b border-border/60 px-5 py-1.5">
          {commandBar}
        </div>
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
      />
      <CreateFolderModal open={createFolderOpen} onClose={() => setCreateFolderOpen(false)} />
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

/**
 * v12 (2026-12-18): 4 列数据表列定义（名称 / 任务 / 最近运行 / 操作）。
 * 为什么删掉 v11 的「最近 5 次」与「成功率」两列：
 * - 用户要求去 AI 后台感、参考 Apple/Linear；每行都塞满色块矩阵和 sparkline 会压过流水线名称与最近状态；
 * - 列宽 42/20/23/15% 保证 1440 与 1280 均在卡片内单行扫读，操作列 15% 足够放下两个 32px 圆形按钮。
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
    header: '任务',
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

/** v4 (2026-12): 项目徽章数字 = 项目下全部流水线数（含文件夹内），由接口数据聚合而来 */
function projectPipelineTotal(row: Extract<Row, { kind: 'project' }>): number {
  return row.children.reduce(
    (sum, child) => sum + (child.kind === 'folder' ? child.descendantCount : 1),
    0,
  )
}

/**
 * v8 (2026-12): 项目行的文件夹计数（真实子行聚合）。
 * 为什么单独抽函数：项目行同时展示「几个文件夹 + 几条流水线」，让用户不展开也能判断组织方式。
 * v12 (2026-12-18): 保留该真实聚合，但改为 muted 文本，不再套 Badge 胶囊。
 */
function projectFolderCount(row: Extract<Row, { kind: 'project' }>): number {
  return row.children.filter((child) => child.kind === 'folder').length
}
