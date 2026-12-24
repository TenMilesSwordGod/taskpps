import type { PipelineSummary } from '@/types'

/**
 * 未注册（无 project_id）流水线在 URL 中的占位段。
 * 为什么需要：/pipelines/:projectId 要求项目段非空；真实项目 id 是十六进制串，
 * 用可读的 _default 作为缺省项目占位不会冲突，也便于刷新/收藏后仍能定位默认项目。
 */
export const DEFAULT_PROJECT_SLUG = '_default'

/** 路由参数 → 数据里的 project_id；_default 归一为 null，与接口返回的缺省项目一致 */
export function normalizeProjectId(value: string | undefined): string | null {
  if (!value || value === DEFAULT_PROJECT_SLUG) return null
  return value
}

/**
 * 项目根路由。
 * v14 (2026-12，用户反馈「丰富一下路由，好歹知道 /project/xxx」):
 * 项目/文件夹/流水线改用显式资源段，避免 /pipelines/:projectId/:definitionId 这种
 * 看不出第二段是项目还是流水线的裸层级；/pipelines 仍作为项目列表入口。
 */
export function projectUrl(projectId: string | null): string {
  return `/projects/${encodeURIComponent(projectId ?? DEFAULT_PROJECT_SLUG)}`
}

/**
 * 文件夹路由。为什么逐段编码而不是对整个路径 encodeURIComponent：
 * 整段编码会把层级斜杠变成 %2F，地址栏不可读且不利于收藏/分享多级目录；
 * 逐段编码既保留 / 层级语义，又能安全容纳中文、空格、% 等特殊文件夹名。
 */
export function folderUrl(projectId: string | null, folderPath: string): string {
  const segments = folderPath.split('/').filter(Boolean)
  if (segments.length === 0) return projectUrl(projectId)
  return `${projectUrl(projectId)}/folders/${segments.map(encodeURIComponent).join('/')}`
}

/**
 * 非法 YAML 等无 definition_id 的文件模式详情路由。
 * 为什么逐段编码：`files/*` 仍是层级路径，逐段编码保留可读的目录结构，
 * 同时安全容纳中文、空格、% 等文件名。
 */
export function fileDetailUrl(projectId: string | null, filePath: string): string {
  const segments = filePath.split('/').filter(Boolean)
  return `${projectUrl(projectId)}/files/${segments.map(encodeURIComponent).join('/')}`
}

/**
 * 合法流水线详情路由（definition_id 路径）。
 * 2026-12：触发运行成功后统一跳到这里，避免各触发入口各自拼 URL 导致新旧路由混用；
 * encodeURIComponent 防止 definition_id 中的异常字符破坏路径。
 */
export function pipelineDetailUrl(projectId: string | null, definitionId: string): string {
  return `${projectUrl(projectId)}/pipelines/${encodeURIComponent(definitionId)}`
}

/**
 * 流水线路由：合法定义沿用 definition_id，非法 YAML 无 definition_id 时走文件模式。
 * 保持既有详情 URL 形态，避免已收藏链接/测试失效。
 */
export function pipelineUrl(
  projectId: string | null,
  pipeline: Pick<PipelineSummary, 'id' | 'file' | 'valid'>,
): string {
  if (pipeline.valid === false || !pipeline.id) {
    return fileDetailUrl(projectId, pipeline.file)
  }
  return pipelineDetailUrl(projectId, pipeline.id)
}

/**
 * 把 React Router 的 splat 解析成文件夹层级。
 * 为什么额外拦截 . / ..：URL 可能被手改成越级路径；这里只作为数据匹配键，
 * 不触碰文件系统，但返回 null 能让页面进入明确的“文件夹不存在”状态而不是渲染异常层级。
 */
export function parseFolderSplat(splat: string | undefined): string[] | null {
  if (!splat) return []
  const segments = splat.split('/').filter(Boolean)
  if (segments.some((segment) => segment === '.' || segment === '..')) return null
  return segments
}
