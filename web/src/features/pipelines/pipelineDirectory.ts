import type { PipelineFolder, PipelineSummary, ProjectResponse } from '@/types'

/** 最近一次运行摘要（汇总项目/文件夹时从真实流水线数据里选出，不造假数据） */
export interface DirectoryLatestRun {
  status: string
  created_at: string | null
  operator: string | null
  operatorNickname: string | null
}

export interface ProjectDirectoryRow {
  kind: 'project'
  key: string
  projectId: string | null
  name: string
  folderCount: number
  pipelineCount: number
  latestRun: DirectoryLatestRun | null
}

export interface FolderDirectoryRow {
  kind: 'folder'
  key: string
  projectId: string | null
  /** 相对 pipelines/ 的完整路径，用于进入、重命名与删除 */
  path: string
  /** 当前层显示的最后一段名称，如 release/prod 只显示 prod */
  name: string
  /** 直接子文件夹数/直接流水线数（目录行当前层可见内容） */
  folderCount: number
  pipelineCount: number
  /** 递归后代数量：删除弹窗需要说明真实影响范围并决定是否 recursive 删除 */
  descendantFolderCount: number
  descendantPipelineCount: number
  latestRun: DirectoryLatestRun | null
}

export interface PipelineDirectoryRow {
  kind: 'pipeline'
  key: string
  projectId: string | null
  pipeline: PipelineSummary
  latestRun: DirectoryLatestRun | null
}

export type DirectoryRow = ProjectDirectoryRow | FolderDirectoryRow | PipelineDirectoryRow

export interface DirectoryView {
  folderExists: boolean
  rows: DirectoryRow[]
  directFolderCount: number
  directPipelineCount: number
  invalidPipelineCount: number
}

/** 某项目下按目录层整理后的索引，避免每个层级重复过滤全量列表 */
interface ProjectFolderIndex {
  items: PipelineSummary[]
  /** 包含从子流水线路径补出的祖先目录，保证“只有 a/b 有文件时 a 也能进入” */
  allFolders: Set<string>
  /** folder(相对 pipelines 根，根为 '') → 直接放在该层的流水线 */
  directItems: Map<string, PipelineSummary[]>
}

function belongsToProject(
  record: { project_id: string | null },
  projectId: string | null,
): boolean {
  return (record.project_id ?? null) === projectId
}

/**
 * 把项目内所有文件夹路径归一为完整索引。
 * 为什么补祖先目录：后端 folders 来自真实目录扫描，但单测或接口抖动时可能只给了
 * 深层文件夹；补出 a（来自 a/b）后，用户仍可逐级进入而不是在项目根看不到入口。
 */
function buildProjectFolderIndex(
  projectId: string | null,
  items: PipelineSummary[],
  folders: PipelineFolder[],
): ProjectFolderIndex {
  const projectItems = items.filter((item) => belongsToProject(item, projectId))
  const allFolders = new Set<string>()
  for (const item of projectItems) {
    const folder = item.folder || ''
    if (folder) allFolders.add(folder)
  }
  for (const entry of folders) {
    if (belongsToProject(entry, projectId) && entry.folder) allFolders.add(entry.folder)
  }
  for (const folder of [...allFolders]) {
    const parts = folder.split('/').filter(Boolean)
    for (let index = 1; index < parts.length; index += 1) {
      allFolders.add(parts.slice(0, index).join('/'))
    }
  }
  const directItems = new Map<string, PipelineSummary[]>()
  for (const item of projectItems) {
    const folder = item.folder || ''
    const list = directItems.get(folder)
    if (list) list.push(item)
    else directItems.set(folder, [item])
  }
  return { items: projectItems, allFolders, directItems }
}

function toLatestRun(pipeline: PipelineSummary): DirectoryLatestRun | null {
  if (!pipeline.last_run) return null
  return {
    status: pipeline.last_run.status,
    created_at: pipeline.last_run.created_at,
    operator: pipeline.last_operator,
    operatorNickname: pipeline.last_operator_nickname,
  }
}

/**
 * 从一组流水线中选时间最新的 last_run。
 * 为什么不用数组首项：列表顺序按文件路径，不是按运行时间；直接取首项会把
 * 文件夹/项目的“最近运行”显示成错误的一条。
 */
function latestRunOf(items: PipelineSummary[]): DirectoryLatestRun | null {
  let latest: { run: DirectoryLatestRun; time: number } | null = null
  for (const item of items) {
    const run = toLatestRun(item)
    if (!run) continue
    const parsed = run.created_at ? Date.parse(run.created_at) : Number.NaN
    const time = Number.isNaN(parsed) ? 0 : parsed
    if (!latest || time >= latest.time) latest = { run, time }
  }
  return latest?.run ?? null
}

/**
 * 构建 /pipelines 根页的项目行。
 * 数据来源同时包含已注册项目与流水线/文件夹里出现的项目：
 * - 已注册但尚无流水线的项目也必须可见（注册后不应“消失”）；
 * - 未注册的缺省项目（project_id 为 null）如果有数据，用 _default 路由进入查看。
 */
export function buildProjectRows(
  projects: ProjectResponse[],
  items: PipelineSummary[],
  folders: PipelineFolder[],
): ProjectDirectoryRow[] {
  const names = new Map<string, { id: string | null; name: string }>()
  for (const project of projects) {
    names.set(project.id, {
      id: project.id,
      name: project.name || project.workdir || project.id,
    })
  }
  for (const item of items) {
    const id = item.project_id ?? null
    if (id && !names.has(id)) {
      names.set(id, { id, name: item.project_name || id })
    }
  }
  for (const folder of folders) {
    const id = folder.project_id ?? null
    if (id && !names.has(id)) {
      names.set(id, { id, name: folder.project_name || id })
    }
  }
  const defaultProjectKey = '__default__'
  const hasDefaultProject =
    items.some((item) => (item.project_id ?? null) === null) ||
    folders.some((folder) => (folder.project_id ?? null) === null)
  if (hasDefaultProject && !names.has(defaultProjectKey)) {
    names.set(defaultProjectKey, { id: null, name: '默认项目' })
  }

  const rows: ProjectDirectoryRow[] = []
  for (const [mapKey, project] of names) {
    const index = buildProjectFolderIndex(project.id, items, folders)
    rows.push({
      kind: 'project',
      key: `project:${mapKey}`,
      projectId: project.id,
      name: project.name,
      folderCount: index.allFolders.size,
      pipelineCount: index.items.length,
      latestRun: latestRunOf(index.items),
    })
  }
  return rows.sort((a, b) => {
    const countDiff = b.pipelineCount - a.pipelineCount
    if (countDiff !== 0) return countDiff
    return (
      a.name.localeCompare(b.name, 'zh-CN') ||
      (a.projectId ?? '').localeCompare(b.projectId ?? '')
    )
  })
}

/** 当前路径下直接子文件夹的完整路径（不含更深层级） */
function directChildFolders(allFolders: Set<string>, currentPath: string): string[] {
  const prefix = currentPath ? `${currentPath}/` : ''
  const children: string[] = []
  for (const folder of allFolders) {
    if (!folder.startsWith(prefix)) continue
    const rest = folder.slice(prefix.length)
    if (rest && !rest.includes('/')) children.push(folder)
  }
  return children.sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

/**
 * 构建项目/文件夹页当前层级的内容。
 * 为什么只返回“直接子项”：多级路由的核心就是每次只显示当前目录一层，
 * 深层内容通过进入子文件夹查看，避免回到一页塞满整棵树。
 */
export function buildDirectoryView(
  projectId: string | null,
  currentPath: string,
  items: PipelineSummary[],
  folders: PipelineFolder[],
): DirectoryView {
  const index = buildProjectFolderIndex(projectId, items, folders)
  const normalizedPath = currentPath.replace(/^\/+|\/+$/g, '')
  const folderExists = normalizedPath === '' || index.allFolders.has(normalizedPath)
  if (!folderExists) {
    return {
      folderExists: false,
      rows: [],
      directFolderCount: 0,
      directPipelineCount: 0,
      invalidPipelineCount: 0,
    }
  }

  const subFolderPaths = directChildFolders(index.allFolders, normalizedPath)
  const folderRows: FolderDirectoryRow[] = subFolderPaths.map((path) => {
    const prefix = `${path}/`
    const descendantItems = index.items.filter((item) => {
      const folder = item.folder || ''
      return folder === path || folder.startsWith(prefix)
    })
    const descendantFolders = [...index.allFolders].filter((folder) =>
      folder.startsWith(prefix),
    ).length
    const directFolders = directChildFolders(index.allFolders, path).length
    const directItems = index.directItems.get(path) ?? []
    return {
      kind: 'folder',
      key: `folder:${projectId ?? '__default__'}:${path}`,
      projectId,
      path,
      name: path.split('/').filter(Boolean).pop() ?? path,
      folderCount: directFolders,
      pipelineCount: directItems.length,
      descendantFolderCount: descendantFolders,
      descendantPipelineCount: descendantItems.length,
      latestRun: latestRunOf(descendantItems),
    }
  })

  const directItems = index.directItems.get(normalizedPath) ?? []
  const pipelineRows: PipelineDirectoryRow[] = directItems.map((pipeline) => ({
    kind: 'pipeline',
    key: `pipeline:${projectId ?? '__default__'}:${pipeline.file}`,
    projectId,
    pipeline,
    latestRun: toLatestRun(pipeline),
  }))

  return {
    folderExists: true,
    rows: [...folderRows, ...pipelineRows],
    directFolderCount: folderRows.length,
    directPipelineCount: pipelineRows.length,
    invalidPipelineCount: pipelineRows.filter((row) => row.pipeline.valid === false).length,
  }
}
