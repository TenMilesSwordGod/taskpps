/**
 * PipelineListPage UX 补测（v2 2026-12 重写）
 *
 * 覆盖维度：错误态 / 空态 / 搜索无结果出路 / 无障碍 / 加载态。
 * 旧版断言 AntD 的 .ant-empty/.ant-spin；迁移后改为语义角色与 [data-slot="skeleton"]。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, renderWithProviders, userEvent, within } from '@/test/render'
import PipelineListPage from '../PipelineListPage'
import type { PipelineSummary } from '@/types'

const mocks = vi.hoisted(() => ({ usePipelines: vi.fn() }))

vi.mock('@/api/pipelines', () => ({
  usePipelines: () => mocks.usePipelines(),
  useDeletePipeline: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteFolder: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/api/runs', () => ({
}))
vi.mock('@/components/TriggerRunModal', () => ({ default: () => null }))
vi.mock('@/features/pipelines/components/CreatePipelineModal', () => ({ default: () => null }))
vi.mock('@/features/pipelines/components/CreateFolderModal', () => ({ default: () => null }))
vi.mock('@/features/pipelines/components/RegisterProjectModal', () => ({ default: () => null }))
vi.mock('@/features/pipelines/components/RenameModal', () => ({ default: () => null }))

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
    success_rate: 0.8,
    recent_runs: [],
    valid: true,
    validation_error: null,
    ...overrides,
  }
}

beforeEach(() => {
  mocks.usePipelines.mockReset()
})

describe('PipelineListPage UX-错误态', () => {
  it('流水线列表请求失败时展示错误与重试，而不是伪装成空列表', async () => {
    const refetch = vi.fn()
    mocks.usePipelines.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      error: new Error('500 Internal Server Error'),
      refetch,
    })
    renderWithProviders(<PipelineListPage />)
    expect(await screen.findByText('流水线加载失败')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /重试/ })).toBeInTheDocument()
    expect(screen.queryByText('还没有流水线')).not.toBeInTheDocument()
  })
})

describe('PipelineListPage UX-空态', () => {
  it('无流水线时展示新建/注册引导而不是默认“暂无数据”', () => {
    mocks.usePipelines.mockReturnValue({
      data: { items: [], folders: [] },
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    })
    renderWithProviders(<PipelineListPage />)
    expect(screen.getByText('还没有流水线')).toBeInTheDocument()
    const empty = screen.getByTestId('empty-state')
    expect(within(empty).getByRole('button', { name: /新建流水线/ })).toBeInTheDocument()
    expect(within(empty).getByRole('button', { name: '注册项目目录' })).toBeInTheDocument()
  })

  it('搜索无结果时展示「无匹配的流水线」并提供清除搜索入口', async () => {
    mocks.usePipelines.mockReturnValue({
      data: { items: [makePipeline()], folders: [] },
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    await user.type(screen.getByPlaceholderText('搜索流水线名称或文件'), '不存在的流水线')
    expect(await screen.findByText('无匹配的流水线')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '清除搜索' })).toBeInTheDocument()
  })
})

describe('PipelineListPage UX-无障碍', () => {
  it('行内「触发运行」仅图标按钮具有可访问名称', () => {
    mocks.usePipelines.mockReturnValue({
      data: { items: [makePipeline()], folders: [] },
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    })
    renderWithProviders(<PipelineListPage />)
    const table = screen.getByRole('table', { name: '流水线列表' })
    expect(within(table).getByRole('button', { name: '触发运行' })).toBeInTheDocument()
    expect(within(table).getByRole('button', { name: '更多操作' })).toBeInTheDocument()
    // v12 (2026-12-18): 合法 YAML 不再渲染图标按钮，只有异常行才保留 warning 图标
    expect(within(table).queryByRole('button', { name: 'YAML 合法' })).not.toBeInTheDocument()
  })
})

describe('PipelineListPage UX-加载态', () => {
  it('首次加载时展示骨架行而不是空态', () => {
    mocks.usePipelines.mockReturnValue({
      data: undefined,
      isLoading: true,
      isFetching: true,
      refetch: vi.fn(),
    })
    renderWithProviders(<PipelineListPage />)
    expect(screen.getByRole('table', { name: '流水线列表加载中' })).toBeInTheDocument()
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0)
    expect(screen.queryByText('还没有流水线')).not.toBeInTheDocument()
  })
})
