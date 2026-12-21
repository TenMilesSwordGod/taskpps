import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, waitFor, fireEvent } from '@/test/render'
import type { RunResponse } from '@/types'
import RunListPage from './RunListPage'

/*
 * Bug #49：切换每页条数后被重置回 12。
 *
 * 迁移说明（v2, 2026-12）：
 * - 旧用例 mock 旧表格组件的 pagination.onShowSizeChange 回调来绕过虚拟下拉限制；
 * - 迁移后分页大小由 foundation Select 渲染，行为验证改为真实打开 Select 并选择「20 条/页」，
 *   断言渲染行数与请求参数（limit/offset）都切到 20，且 Select 显示值没有被重置回 12。
 */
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

beforeEach(() => {
  mockUseRuns.mockReset()
  mockRefetch.mockReset()
  mockUseDeleteRun.mockReset()
  mockUseCleanRuns.mockReset()
  mockUseRunStats.mockReset()
  mockUseRunFilterOptions.mockReset()
  mockUseRunFilterOptions.mockReturnValue({ data: { projects: [] } })
  mockUseDeleteRun.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  mockUseCleanRuns.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  mockUseRunStats.mockReturnValue({ data: { total: 0, pending: 0, running: 0, success: 0, failed: 0, cancelled: 0, partial: 0 } })
})

describe('Bug #49', () => {
  it('切换每页条数应生效，不应跳回 12', async () => {
    const items = Array.from({ length: 50 }, (_, i) => makeRun(i + 1))
    mockUseRuns.mockImplementation((params?: { offset?: number; limit?: number }) => {
      const offset = params?.offset ?? 0
      const limit = params?.limit ?? 12
      return {
        data: { items: items.slice(offset, offset + limit), total: items.length },
        isLoading: false,
        isFetching: false,
        error: null,
        refetch: mockRefetch,
      }
    })

    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('run-1')).toBeTruthy())

    // 默认 pageSize=12，第 1 页显示 run-1 ~ run-12
    expect(screen.getByText('run-12')).toBeTruthy()
    expect(screen.queryByText('run-13')).toBeNull()

    // 通过 keyboard 打开每页条数 Select（jsdom 下合成 pointerDown 不触发 Radix Select 打开）
    fireEvent.keyDown(screen.getByRole('combobox', { name: '每页条数' }), { key: 'Enter' })
    const option = await screen.findByRole('option', { name: '20 条/页' })
    fireEvent.click(option)

    // pageSize=20 后，第 1 页应显示 run-1 ~ run-20，而不是被重置回 12
    await waitFor(() => expect(screen.getByText('run-20')).toBeTruthy())
    expect(screen.queryByText('run-21')).toBeNull()
    expect(mockUseRuns).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 20, offset: 0 }),
    )
    expect(screen.getByRole('combobox', { name: '每页条数' })).toHaveTextContent('20 条/页')

    // 总页数从 ceil(50/12)=5 减为 ceil(50/20)=3
    const pageButtons = screen.getAllByRole('button', { name: /^第 \d+ 页$/ })
    expect(pageButtons.length).toBeLessThanOrEqual(3)
    expect(pageButtons.length).toBe(3)
  })
})
