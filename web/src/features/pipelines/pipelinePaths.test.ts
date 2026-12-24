import { describe, it, expect } from 'vitest'
import {
  DEFAULT_PROJECT_SLUG,
  folderUrl,
  normalizeProjectId,
  parseFolderSplat,
  pipelineDetailUrl,
  pipelineUrl,
  projectUrl,
} from './pipelinePaths'

describe('pipelinePaths', () => {
  it('项目与文件夹路由使用显式资源段，并按层级逐段编码', () => {
    expect(projectUrl('p1')).toBe('/projects/p1')
    expect(projectUrl(null)).toBe(`/projects/${DEFAULT_PROJECT_SLUG}`)
    expect(folderUrl('p1', 'release/prod 1')).toBe('/projects/p1/folders/release/prod%201')
    expect(folderUrl('p1', '')).toBe('/projects/p1')
    expect(folderUrl(null, '中文')).toBe(`/projects/${DEFAULT_PROJECT_SLUG}/folders/${encodeURIComponent('中文')}`)
  })

  it('流水线详情保持既有定义 id 路由，非法 YAML 走文件模式', () => {
    expect(pipelineDetailUrl('p1', 'def-1')).toBe('/projects/p1/pipelines/def-1')
    expect(pipelineDetailUrl(null, 'def-1')).toBe(`/projects/${DEFAULT_PROJECT_SLUG}/pipelines/def-1`)
    expect(pipelineUrl('p1', { id: 'def-1', file: 'deploy.yaml', valid: true })).toBe(
      '/projects/p1/pipelines/def-1',
    )
    expect(pipelineUrl('p1', { id: '', file: 'ci/bad.yaml', valid: false })).toBe(
      '/projects/p1/files/ci/bad.yaml',
    )
  })

  it('解析文件夹 splat 并拒绝越级路径', () => {
    expect(parseFolderSplat(undefined)).toEqual([])
    expect(parseFolderSplat('')).toEqual([])
    expect(parseFolderSplat('ci/deep')).toEqual(['ci', 'deep'])
    expect(parseFolderSplat('a//b')).toEqual(['a', 'b'])
    expect(parseFolderSplat('..')).toBeNull()
    expect(parseFolderSplat('ci/../secret')).toBeNull()
  })

  it('_default 归一为 null 项目 id', () => {
    expect(normalizeProjectId(undefined)).toBeNull()
    expect(normalizeProjectId('_default')).toBeNull()
    expect(normalizeProjectId('p1')).toBe('p1')
  })
})
