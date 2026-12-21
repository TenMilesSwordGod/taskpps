/**
 * RunListPage UX 补测（2026-09，QA 审计；v2 2026-12 适配 shadcn 栈）。
 *
 * 覆盖维度：错误态 / 空态（区分无数据与筛选无结果）/ 键盘可达 / 加载反馈。
 * 背景：功能用例（RunListPage.test / pagination / bug49）已覆盖删除、分页、筛选过滤，
 * 但「请求失败伪装空表」「无数据无引导」「筛选无结果无出路」「运行名不可键盘聚焦」
 * 等体验缺口零覆盖，故新增本文件。
 *
 * 注意：`it.fails` 标记已确认的 UX 缺陷（修复后 vitest 报 unexpected pass，改回 it）。
 * v2 (2026-09, issue #215/#218/#219): 缺陷已修复，用例已转为常规断言。
 * v3 (2026-12): 迁移到 foundation 组件后改用 renderWithProviders，
 *   空态容器改为 Empty 的 data-slot="empty"，并补充重试/刷新交互断言。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, waitFor } from '@/test/render'
import userEvent from '@testing-library/user-event'
import RunListPage from '../RunListPage'
import type { RunResponse } from '@/types'

function makeRun(overrides: Partial<RunResponse> = {}): RunResponse {
  return {
    id: 'run-1',
    display_name: 'deploy-run',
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
    ...overrides,
  }
}

const mockUseRuns = vi.fn()
const mockRefetch = vi.fn()
const mockUseRunStats = vi.fn()
const mockCleanRuns = vi.fn()
const mockDeleteRun = vi.fn()
const mockUseRunFilterOptions = vi.fn()

vi.mock('@/api/runs', () => ({
  useRuns: (params?: unknown) => mockUseRuns(params),
  useRunFilterOptions: () => mockUseRunFilterOptions(),
  useRunStats: () => mockUseRunStats(),
  useCleanRuns: () => mockCleanRuns(),
  useDeleteRun: () => mockDeleteRun(),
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
  mockUseRunStats.mockReset()
  mockCleanRuns.mockReset()
  mockDeleteRun.mockReset()
  mockUseRunFilterOptions.mockReset()
  mockUseRunFilterOptions.mockReturnValue({ data: { projects: [] } })
  mockUseRunStats.mockReturnValue({ data: { total: 0, pending: 0, running: 0, success: 0, failed: 0, cancelled: 0, partial: 0 } })
  mockCleanRuns.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
  mockDeleteRun.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
})

describe('<RunListPage /> UX-错误态', () => {
  it('UX-运行列表请求失败时展示错误提示与重试，而不是空白表格', async () => {
    mockUseRuns.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      error: new Error('500 Internal Server Error'),
      refetch: mockRefetch,
    })
    renderWithProviders(<RunListPage />)

    expect(await screen.findByText(/加载失败|无法获取|请求失败/)).toBeInTheDocument()
    expect(screen.getByText('500 Internal Server Error')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /重\s*试/ })).toBeInTheDocument()
    // v8 (2026-12): 错误态仍渲染在「运行历史列表」表格内（表头保持可见），错误信息用官方 Alert 承载
    expect(screen.getByRole('table', { name: '运行历史列表' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('500 Internal Server Error')
  })

  it('UX-点击错误态「重试」会重新请求运行列表', async () => {
    mockUseRuns.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      error: new Error('boom'),
      refetch: mockRefetch,
    })
    renderWithProviders(<RunListPage />)

    await userEvent.setup().click(screen.getByRole('button', { name: /重\s*试/ }))
    expect(mockRefetch).toHaveBeenCalledTimes(1)
  })
})

describe('<RunListPage /> UX-空态', () => {
  it('UX-无任何运行记录时展示明确的空态与触发运行引导（而非默认「暂无数据」）', () => {
    mockUseRuns.mockReturnValue({ data: { items: [], total: 0 }, isLoading: false, isFetching: false, refetch: mockRefetch })
    renderWithProviders(<RunListPage />)

    expect(screen.getByText(/还没有运行记录|暂无运行记录/)).toBeInTheDocument()
    // 引导入口需位于空态容器内，避免误把工具栏按钮当作引导
    const emptyArea = document.querySelector('[data-slot="empty"]')
    expect(emptyArea?.querySelector('button, a')).not.toBeNull()
  })

  it('UX-筛选无结果时展示「无匹配运行」并提供清除筛选入口', async () => {
    const runs = [makeRun({ display_name: 'deploy-run' })]
    mockUseRuns.mockImplementation((params?: { search?: string }) => {
      const kw = (params?.search ?? '').toLowerCase()
      const items = kw ? runs.filter((r) => r.display_name.toLowerCase().includes(kw)) : runs
      return {
        data: { items, total: items.length },
        isLoading: false,
        isFetching: false,
        refetch: mockRefetch,
      }
    })
    renderWithProviders(<RunListPage />)

    await userEvent.type(screen.getByPlaceholderText('搜索运行名称 / UUID / 项目 / 流水线'), '不存在的关键字')
    expect(await screen.findByText(/无匹配运行|无匹配记录/, {}, { timeout: 2000 })).toBeInTheDocument()
    const clearButton = screen.getByRole('button', { name: /清除筛选|清除搜索|重置/ })
    expect(clearButton).toBeInTheDocument()
    // v8 (2026-12): 无结果空态不隐藏表头，用户能看出是筛选无命中而不是页面损坏
    const table = screen.getByRole('table', { name: '运行历史列表' })
    expect(table).toBeInTheDocument()
    expect(document.querySelector('[data-slot="empty"]')?.closest('table')).toBe(table)
    await waitFor(() =>
      expect(mockUseRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: '不存在的关键字', offset: 0 }),
      ),
    )

    // 点击清除筛选：关键字清空、页码回到 1
    await userEvent.click(clearButton)
    await waitFor(() =>
      expect(mockUseRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: undefined, offset: 0 }),
      ),
    )
  })
})

describe('<RunListPage /> UX-键盘可达', () => {
  it('UX-运行名是可聚焦链接（键盘可进入详情，而非仅鼠标点击）', () => {
    mockUseRuns.mockReturnValue({
      data: { items: [makeRun({ display_name: 'deploy-run' })], total: 1 },
      isLoading: false,
      isFetching: false,
      refetch: mockRefetch,
    })
    renderWithProviders(<RunListPage />)

    const link = screen.getByRole('link', { name: 'deploy-run' })
    expect(link).toHaveAttribute('href', '/runs/run-1')
  })
})

describe('<RunListPage /> UX-加载反馈', () => {
  it('UX-刷新请求进行中刷新按钮禁用，防止重复刷新', () => {
    mockUseRuns.mockReturnValue({
      data: { items: [makeRun()], total: 1 },
      isLoading: false,
      isFetching: true,
      refetch: mockRefetch,
    })
    renderWithProviders(<RunListPage />)

    expect(screen.getByRole('button', { name: /刷新/ })).toBeDisabled()
  })

  it('UX-请求完成后点击刷新按钮触发 refetch', async () => {
    mockUseRuns.mockReturnValue({
      data: { items: [makeRun()], total: 1 },
      isLoading: false,
      isFetching: false,
      refetch: mockRefetch,
    })
    renderWithProviders(<RunListPage />)

    await userEvent.setup().click(screen.getByRole('button', { name: /刷新/ }))
    expect(mockRefetch).toHaveBeenCalledTimes(1)
  })

  it('UX-首次加载时表格展示骨架行，而不是空白或空态', () => {
    mockUseRuns.mockReturnValue({
      data: undefined,
      isLoading: true,
      isFetching: true,
      error: null,
      refetch: mockRefetch,
    })
    renderWithProviders(<RunListPage />)

    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0)
    expect(screen.queryByText(/还没有运行记录/)).not.toBeInTheDocument()
    // v8 (2026-12): 骨架行位于官方 Table 内，保留列表的可访问名称
    expect(screen.getByRole('table', { name: '运行历史列表' })).toBeInTheDocument()
  })
})
