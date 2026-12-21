import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, waitFor, fireEvent } from '@/test/render'
import RunListPage from './RunListPage'
import type { RunResponse } from '@/types'

function makeRun(i: number): RunResponse {
  return {
    id: `run-${i}`,
    display_name: `run-${i}`,
    pipeline_id: 'pipe-1',
    pipeline_version: '1',
    pipeline_name: 'demo',
    pipeline_file: 'demo.yaml',
    definition_id: 'abc123def456',
    project_id: null,
    project_name: null,
    operator: null,
    operator_nickname: null,
    version_changed: false,
    status: 'success',
    error: null,
    started_at: '2026-01-01T00:00:00Z',
    finished_at: '2026-01-01T00:01:00Z',
    created_at: '2026-01-01T00:00:00Z',
    duration_ms: 60000,
    params: {},
    env: {},
    tasks: [],
    task_summary: {},
  }
}

const mockUseRuns = vi.fn()
const mockRefetch = vi.fn()
const mockMutateAsync = vi.fn()
const mockUseDeleteRun = vi.fn()
const mockUseCleanRuns = vi.fn()
const mockUseRunStats = vi.fn()
const mockUseRunFilterOptions = vi.fn()

vi.mock('@/api/runs', () => ({
  useRuns: (params?: unknown) => mockUseRuns(params),
  useRunFilterOptions: () => mockUseRunFilterOptions(),
  useDeleteRun: () => mockUseDeleteRun(),
  useCleanRuns: () => mockUseCleanRuns(),
  useRunStats: () => mockUseRunStats(),
}))

vi.mock('@/components/PipelineProgressPopover', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

vi.mock('@/components/TriggerRunModal', () => ({
  default: () => null,
}))

function setupPagedRuns(items: RunResponse[]) {
  mockUseRuns.mockImplementation((params?: { offset?: number; limit?: number; status?: string }) => {
    const offset = params?.offset ?? 0
    const limit = params?.limit ?? 12
    const filtered = params?.status ? items.filter((r) => r.status === params.status) : items
    return {
      data: { items: filtered.slice(offset, offset + limit), total: filtered.length },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: mockRefetch,
    }
  })
}

beforeEach(() => {
  mockUseRuns.mockReset()
  mockRefetch.mockReset()
  mockMutateAsync.mockReset()
  mockUseDeleteRun.mockReset()
  mockUseCleanRuns.mockReset()
  mockUseRunStats.mockReset()
  mockUseRunFilterOptions.mockReset()
  mockUseRunFilterOptions.mockReturnValue({ data: { projects: [] } })
  mockUseRunStats.mockReturnValue({ data: { total: 0, pending: 0, running: 0, success: 0, failed: 0, cancelled: 0, partial: 0 } })
  mockUseDeleteRun.mockReturnValue({ mutateAsync: mockMutateAsync, isPending: false })
  mockUseCleanRuns.mockReturnValue({ mutateAsync: mockMutateAsync, isPending: false })
})

describe('RunListPage pagination', () => {
  it('可以切换到第 2 页并请求对应 offset', async () => {
    const items = Array.from({ length: 30 }, (_, i) => makeRun(i + 1))
    setupPagedRuns(items)

    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('run-1')).toBeTruthy())

    // 第 1 页显示 run-1..run-12
    expect(screen.queryByText('run-13')).toBeNull()
    // 第 1 页时「上一页」禁用
    expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '第 2 页' }))

    await waitFor(() => expect(screen.getByText('run-13')).toBeTruthy())
    expect(screen.queryByText('run-1')).toBeNull()
    await waitFor(() =>
      expect(mockUseRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ offset: 12, limit: 12 }),
      ),
    )
    expect(screen.getByRole('button', { name: '第 2 页' })).toHaveAttribute('aria-current', 'page')
  })

  it('显示服务端总数并可翻到 50 条之后的最后一页', async () => {
    const items = Array.from({ length: 70 }, (_, i) => makeRun(i + 1))
    setupPagedRuns(items)

    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('run-1')).toBeTruthy())
    expect(screen.getByText('共 70 条')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '第 6 页' }))

    await waitFor(() => expect(screen.getByText('run-70')).toBeInTheDocument())
    expect(mockUseRuns).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 60, limit: 12 }),
    )
    // 最后一页时「下一页」禁用
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
  })

  it('上一页/下一页按钮按页切换 offset', async () => {
    const items = Array.from({ length: 30 }, (_, i) => makeRun(i + 1))
    setupPagedRuns(items)

    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('run-1')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: '下一页' }))
    await waitFor(() =>
      expect(mockUseRuns).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 12 })),
    )
    await waitFor(() => expect(screen.getByText('run-13')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: '上一页' }))
    await waitFor(() =>
      expect(mockUseRuns).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0 })),
    )
    await waitFor(() => expect(screen.getByText('run-1')).toBeTruthy())
  })

  it('筛选条件变化时回到第 1 页并传递服务端筛选参数', async () => {
    const items = Array.from({ length: 30 }, (_, i) => makeRun(i + 1))
    setupPagedRuns(items)

    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('run-1')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '第 2 页' }))
    await waitFor(() =>
      expect(mockUseRuns).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 12 })),
    )

    fireEvent.click(screen.getByRole('radio', { name: '失败' }))
    await waitFor(() =>
      expect(mockUseRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'failed', offset: 0 }),
      ),
    )
  })
})
