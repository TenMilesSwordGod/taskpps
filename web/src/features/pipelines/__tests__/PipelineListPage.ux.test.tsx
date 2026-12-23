/**
 * 流水线多级路由 UX 补测（v13 2026-12）
 *
 * 覆盖维度：错误态 / 空态 / 搜索无结果出路 / 无障碍 / 加载态。
 * 为什么保留独立文件：这些是跨层级的界面质量契约，不应被主流程的路由/操作断言淹没。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, renderWithProviders, userEvent, within } from '@/test/render'
import { Route, Routes } from 'react-router-dom'
import PipelineListPage from '../PipelineListPage'
import type { PipelineSummary } from '@/types'

const mocks = vi.hoisted(() => ({
  usePipelines: vi.fn(),
  useProjects: vi.fn(),
}))

vi.mock('@/api/pipelines', () => ({
  usePipelines: () => mocks.usePipelines(),
  useDeletePipeline: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteFolder: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/api/projects', () => ({
  useProjects: () => mocks.useProjects(),
}))
vi.mock('@/components/TriggerRunModal', () => ({ default: () => null }))
vi.mock('../components/CreatePipelineModal', () => ({ default: () => null }))
vi.mock('../components/CreateFolderModal', () => ({ default: () => null }))
vi.mock('../components/RegisterProjectModal', () => ({ default: () => null }))
vi.mock('../components/RenameModal', () => ({ default: () => null }))

function makePipeline(overrides: Partial<PipelineSummary> = {}): PipelineSummary {
  return {
    id: 'def-1',
    name: 'demo',
    file: 'demo.yaml',
    folder: '',
    project_id: 'p1',
    project_name: 'Demo',
    task_count: 3,
    subpipeline_count: 1,
    last_run: null,
    last_operator: null,
    last_operator_nickname: null,
    success_rate: 80,
    recent_runs: [],
    valid: true,
    validation_error: null,
    ...overrides,
  }
}

function renderAt(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/pipelines" element={<PipelineListPage />} />
      <Route path="/projects/:projectId" element={<PipelineListPage />} />
      <Route path="/projects/:projectId/folders/*" element={<PipelineListPage />} />
    </Routes>,
    { route },
  )
}

function mockProjects() {
  mocks.useProjects.mockReturnValue({
    data: [
      {
        id: 'p1',
        name: 'Demo',
        workdir: '/tmp/p1',
        registered_at: '2026-12-01T00:00:00',
        last_used_at: null,
        active: true,
      },
    ],
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  })
}

beforeEach(() => {
  mocks.usePipelines.mockReset()
  mocks.useProjects.mockReset()
  mockProjects()
})

describe('PipelineListPage UX-错误态', () => {
  it('流水线目录加载失败时展示错误与重试，而不是伪装成空列表', async () => {
    const refetch = vi.fn()
    mocks.usePipelines.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      error: new Error('500 Internal Server Error'),
      refetch,
    })
    const user = userEvent.setup()
    renderAt('/projects/p1')

    expect(await screen.findByText('流水线目录加载失败')).toBeInTheDocument()
    expect(screen.getByText('500 Internal Server Error')).toBeInTheDocument()
    expect(screen.queryByText('这个项目还没有流水线')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /重试/ }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})

describe('PipelineListPage UX-空态', () => {
  it('根页无项目时展示注册引导而不是流水线空态', () => {
    mocks.useProjects.mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    })
    mocks.usePipelines.mockReturnValue({
      data: { items: [], folders: [] },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    })
    renderAt('/pipelines')
    expect(screen.getByText('还没有项目')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '注册项目目录' })).toBeInTheDocument()
  })

  it('目录页搜索无结果时展示作用域提示并提供清除搜索入口', async () => {
    mocks.usePipelines.mockReturnValue({
      data: {
        items: [makePipeline({ folder: 'ci', file: 'ci/demo.yaml' })],
        folders: [{ project_id: 'p1', project_name: 'Demo', folder: 'ci' }],
      },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    })
    const user = userEvent.setup()
    renderAt('/projects/p1/folders/ci')

    await user.type(screen.getByPlaceholderText('搜索文件夹或流水线'), '不存在的流水线')
    expect(await screen.findByText('无匹配的文件夹或流水线')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '清除搜索' })).toBeInTheDocument()
  })
})

describe('PipelineListPage UX-无障碍', () => {
  it('目录行内按钮具有可访问名称，合法 YAML 不渲染多余 warning 按钮', () => {
    mocks.usePipelines.mockReturnValue({
      data: {
        items: [makePipeline({ name: 'demo', file: 'demo.yaml' })],
        folders: [],
      },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    })
    renderAt('/projects/p1')

    const table = screen.getByRole('table', { name: '流水线目录' })
    expect(within(table).getByRole('button', { name: '触发运行' })).toBeInTheDocument()
    expect(within(table).getByRole('button', { name: '更多操作' })).toBeInTheDocument()
    expect(within(table).queryByRole('button', { name: 'YAML 合法' })).not.toBeInTheDocument()
    expect(within(table).queryByRole('button', { name: 'YAML 校验失败' })).not.toBeInTheDocument()

    const nav = screen.getByRole('navigation', { name: '目录路径' })
    expect(within(nav).getByRole('link', { name: '流水线' })).toBeInTheDocument()
  })
})

describe('PipelineListPage UX-加载态', () => {
  it('首次加载时展示骨架行而不是空态', () => {
    mocks.usePipelines.mockReturnValue({
      data: undefined,
      isLoading: true,
      isFetching: true,
      error: null,
      refetch: vi.fn(),
    })
    renderAt('/projects/p1')
    expect(screen.getByRole('table', { name: '流水线目录加载中' })).toBeInTheDocument()
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0)
    expect(screen.queryByText('这个项目还没有流水线')).not.toBeInTheDocument()
  })
})
