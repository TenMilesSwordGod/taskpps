import { describe, it, expect } from 'vitest'
import type { PipelineFolder, PipelineSummary, ProjectResponse } from '@/types'
import { buildDirectoryView, buildProjectRows } from './pipelineDirectory'

function makePipeline(overrides: Partial<PipelineSummary> = {}): PipelineSummary {
  return {
    id: 'def-1',
    name: 'demo',
    file: 'demo.yaml',
    folder: '',
    project_id: 'p1',
    project_name: 'Demo',
    task_count: 1,
    subpipeline_count: 0,
    last_run: null,
    last_operator: null,
    last_operator_nickname: null,
    success_rate: 0,
    recent_runs: [],
    valid: true,
    validation_error: null,
    ...overrides,
  }
}

function makeProject(id: string, name: string): ProjectResponse {
  return {
    id,
    name,
    workdir: `/tmp/${id}`,
    registered_at: '2026-12-01T00:00:00',
    last_used_at: null,
    active: true,
  }
}

describe('buildProjectRows', () => {
  it('合并已注册项目与数据里的项目，并包含缺省项目', () => {
    const projects = [makeProject('p1', 'Demo'), makeProject('p2', 'Empty')]
    const items = [
      makePipeline({ id: 'def-1', project_id: 'p1', project_name: 'Demo', folder: 'ci' }),
      makePipeline({ id: 'def-2', project_id: 'p3', project_name: 'Legacy', folder: 'legacy' }),
      makePipeline({ id: 'def-3', project_id: null, project_name: null }),
    ]
    const folders: PipelineFolder[] = [
      { project_id: 'p1', project_name: 'Demo', folder: 'release/prod' },
    ]

    const rows = buildProjectRows(projects, items, folders)

    expect(rows.map((row) => row.name)).toEqual(
      expect.arrayContaining(['Demo', 'Empty', 'Legacy', '默认项目']),
    )
    const demo = rows.find((row) => row.projectId === 'p1')!
    // ci 与 release/prod 都会补出祖先 release，因此共 3 个文件夹
    expect(demo.folderCount).toBe(3)
    expect(demo.pipelineCount).toBe(1)
    const empty = rows.find((row) => row.projectId === 'p2')!
    expect(empty.folderCount).toBe(0)
    expect(empty.pipelineCount).toBe(0)
    const legacy = rows.find((row) => row.projectId === 'p3')!
    expect(legacy.name).toBe('Legacy')
    const defaultProject = rows.find((row) => row.projectId === null)!
    expect(defaultProject.name).toBe('默认项目')
  })

  it('按流水线数量降序排列，记录每个项目最新一次运行', () => {
    const projects = [makeProject('p1', 'A'), makeProject('p2', 'B')]
    const items = [
      makePipeline({
        id: 'a-1',
        project_id: 'p1',
        file: 'a.yaml',
        last_run: { id: 'old', status: 'success', created_at: '2026-12-16T10:00:00+08:00' },
        last_operator: 'alice',
        last_operator_nickname: '爱丽丝',
      }),
      makePipeline({
        id: 'a-2',
        project_id: 'p1',
        file: 'b.yaml',
        last_run: { id: 'new', status: 'failed', created_at: '2026-12-17T10:00:00+08:00' },
        last_operator: 'bob',
        last_operator_nickname: '鲍勃',
      }),
      makePipeline({ id: 'b-1', project_id: 'p2', file: 'c.yaml' }),
    ]

    const rows = buildProjectRows(projects, items, [])
    expect(rows[0].projectId).toBe('p1')
    expect(rows[0].latestRun).toMatchObject({
      status: 'failed',
      operator: 'bob',
      operatorNickname: '鲍勃',
    })
    expect(rows[1].latestRun).toBeNull()
  })
})

describe('buildDirectoryView', () => {
  const items = [
    makePipeline({ id: 'root', folder: '', file: 'root.yaml' }),
    makePipeline({ id: 'ci-a', folder: 'ci', file: 'ci/a.yaml' }),
    makePipeline({ id: 'ci-b', folder: 'ci/deep', file: 'ci/deep/b.yaml' }),
    makePipeline({ id: 'other', project_id: 'p2', project_name: 'Other', folder: 'ci', file: 'ci/c.yaml' }),
  ]
  const folders: PipelineFolder[] = [
    { project_id: 'p1', project_name: 'Demo', folder: 'empty' },
    { project_id: 'p1', project_name: 'Demo', folder: 'ci/deep' },
  ]

  it('项目根只返回直接子文件夹与根级流水线', () => {
    const view = buildDirectoryView('p1', '', items, folders)
    expect(view.folderExists).toBe(true)
    expect(view.directFolderCount).toBe(2)
    expect(view.directPipelineCount).toBe(1)
    const folderRows = view.rows.filter((row) => row.kind === 'folder')
    expect(folderRows.map((row) => row.name).sort()).toEqual(['ci', 'empty'])
    const ci = folderRows.find((row) => row.name === 'ci')!
    expect(ci).toMatchObject({
      folderCount: 1,
      pipelineCount: 1,
      descendantFolderCount: 1,
      descendantPipelineCount: 2,
    })
    expect(view.rows.some((row) => row.kind === 'pipeline' && row.pipeline.id === 'ci-a')).toBe(false)
  })

  it('子文件夹层只返回自己的直接子项，深层需要继续进入', () => {
    const view = buildDirectoryView('p1', 'ci', items, folders)
    expect(view.rows.filter((row) => row.kind === 'folder').map((row) => row.name)).toEqual(['deep'])
    const deep = view.rows.find((row) => row.kind === 'folder')!
    expect(deep).toMatchObject({ folderCount: 0, pipelineCount: 1 })
    const pipelines = view.rows.filter((row) => row.kind === 'pipeline')
    expect(pipelines.map((row) => row.pipeline.id)).toEqual(['ci-a'])
  })

  it('空文件夹存在但没有子项；不存在的路径标记 folderExists=false', () => {
    const empty = buildDirectoryView('p1', 'empty', items, folders)
    expect(empty.folderExists).toBe(true)
    expect(empty.rows).toEqual([])
    expect(empty.directFolderCount).toBe(0)

    const missing = buildDirectoryView('p1', 'not-there', items, folders)
    expect(missing.folderExists).toBe(false)
    expect(missing.rows).toEqual([])
  })

  it('没有 folders 列表时也能从流水线路径补出祖先目录并正确计数', () => {
    const onlyDeep = [
      makePipeline({ id: 'deep', folder: 'a/b/c', file: 'a/b/c/x.yaml' }),
    ]
    const root = buildDirectoryView('p1', '', onlyDeep, [])
    expect(root.rows.filter((row) => row.kind === 'folder').map((row) => row.name)).toEqual(['a'])
    const a = root.rows.find((row) => row.kind === 'folder')!
    expect(a).toMatchObject({ folderCount: 1, pipelineCount: 0, descendantFolderCount: 2, descendantPipelineCount: 1 })
  })
})
