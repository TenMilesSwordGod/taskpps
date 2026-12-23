import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, waitFor, within, fireEvent } from '@/test/render'
import { useLocation } from 'react-router-dom'
import RunListPage from './RunListPage'
import type { RunResponse } from '@/types'

/** 构造测试用 run 数据（字段与后端 RunResponse 对齐） */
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

/** Mocks for api/runs hooks */
const mockUseRuns = vi.fn()
const mockRefetch = vi.fn()
const mockDeleteMutate = vi.fn()
const mockCleanMutate = vi.fn()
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

const EMPTY_STATS = {
  total: 0,
  pending: 0,
  running: 0,
  success: 0,
  failed: 0,
  cancelled: 0,
  partial: 0,
}

function setupDefaultMocks() {
  mockUseRuns.mockReturnValue({
    data: { items: [], total: 0 },
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: mockRefetch,
  })
  mockUseRunFilterOptions.mockReturnValue({ data: { projects: [] } })
  mockUseDeleteRun.mockReturnValue({ mutateAsync: mockDeleteMutate, isPending: false })
  mockUseCleanRuns.mockReturnValue({ mutateAsync: mockCleanMutate, isPending: false })
  mockUseRunStats.mockReturnValue({ data: EMPTY_STATS })
}

/** 路由探针：验证行内「查看」按钮通过 navigate 跳转详情页 */
function LocationProbe() {
  const location = useLocation()
  return <span data-testid="location">{location.pathname}</span>
}

beforeEach(() => {
  mockUseRuns.mockReset()
  mockRefetch.mockReset()
  mockDeleteMutate.mockReset()
  mockCleanMutate.mockReset()
  mockUseDeleteRun.mockReset()
  mockUseCleanRuns.mockReset()
  mockUseRunStats.mockReset()
  mockUseRunFilterOptions.mockReset()
  setupDefaultMocks()
})

describe('<RunListPage /> Issue #55 - 删除确认弹窗自动关闭', () => {
  it('删除成功后弹窗自动关闭并提示「已删除」', async () => {
    mockUseRuns.mockReturnValue({
      data: { items: [makeRun({ id: 'run-1' })], total: 1 },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: mockRefetch,
    })
    mockDeleteMutate.mockResolvedValue({ status: 'deleted', run_id: 'run-1' })

    renderWithProviders(<RunListPage />)

    // 1) 点击行内删除按钮打开确认弹层（AlertDialog 渲染到 body portal）
    fireEvent.click(screen.getByTestId('row-delete-btn'))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('确认删除')).toBeInTheDocument()

    // 2) 点击弹层内的确认按钮
    fireEvent.click(within(dialog).getByRole('button', { name: '删除' }))

    await waitFor(() => {
      expect(mockDeleteMutate).toHaveBeenCalledWith('run-1')
    })
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
    expect(await screen.findByText('已删除')).toBeInTheDocument()
  })

  it('删除失败时提示错误，弹层自动关闭（重试=重新点击）', async () => {
    mockUseRuns.mockReturnValue({
      data: { items: [makeRun({ id: 'run-1' })], total: 1 },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: mockRefetch,
    })
    mockDeleteMutate.mockRejectedValue(new Error('network'))

    renderWithProviders(<RunListPage />)

    fireEvent.click(screen.getByTestId('row-delete-btn'))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '删除' }))

    await waitFor(() => {
      expect(mockDeleteMutate).toHaveBeenCalled()
    })
    expect(await screen.findByText('network')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
  })
})

describe('<RunListPage /> Issue #95 - 自定义分页条数', () => {
  it('默认分页条数为 12', async () => {
    mockUseRuns.mockReturnValue({
      data: { items: [makeRun({ id: 'r1' })], total: 1 },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: mockRefetch,
    })
    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())
    // 分页大小选择器由 foundation Select 渲染，关闭态直接显示当前值
    const pageSizeSelect = screen.getByRole('combobox', { name: '每页条数' })
    expect(pageSizeSelect).toHaveTextContent('12 条/页')
    expect(screen.getByText('共 1 条')).toBeInTheDocument()
  })

  it('应支持切换分页条数并下发对应 limit/offset', async () => {
    const items = Array.from({ length: 30 }, (_, i) =>
      makeRun({ id: `r${i}`, display_name: `Pipe${i}` }),
    )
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
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())

    // Radix Select 触发器在 pointerType=undefined 的合成 pointerDown 下不会打开；
    // 用键盘 Enter 打开菜单（与真实键盘操作一致），再点击选项。
    fireEvent.keyDown(screen.getByRole('combobox', { name: '每页条数' }), { key: 'Enter' })
    const option = await screen.findByRole('option', { name: '20 条/页' })
    fireEvent.click(option)

    await waitFor(() =>
      expect(mockUseRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ limit: 20, offset: 0 }),
      ),
    )
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: '每页条数' })).toHaveTextContent('20 条/页'),
    )
  })
})

describe('<RunListPage /> UI 优化 - 统计与过滤', () => {
  it('运行概况 ribbon 展示真实计数、成功率与状态分布（v11）', async () => {
    mockUseRuns.mockReturnValue({
      data: {
        items: [
          makeRun({ id: 'r1', status: 'success' }),
          makeRun({ id: 'r2', status: 'success' }),
          makeRun({ id: 'r3', status: 'failed' }),
          makeRun({ id: 'r4', status: 'running' }),
        ],
        total: 4,
      },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: mockRefetch,
    })
    mockUseRunStats.mockReturnValue({
      data: { total: 4, pending: 0, running: 1, success: 2, failed: 1, cancelled: 0, partial: 0 },
    })
    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())
    // v10 (2026-12-18): 删除彩色 ribbon/比例条，改为一行 13px 安静统计文本（点 + 文字 + 数字）；
    // 仍来自真实 /api/runs/stats，只展示 >0 的状态，不能只靠颜色传意。
    expect(screen.getByTestId('run-stats-summary')).toBeInTheDocument()
    expect(screen.queryByTestId('run-overview-ribbon')).not.toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /运行状态分布/ })).not.toBeInTheDocument()
    expect(screen.getByTestId('run-stat-total')).toHaveTextContent('共 4 次运行')
    expect(screen.getByTestId('run-success-rate')).toHaveTextContent('50%')
    expect(screen.getByText('成功 2')).toBeInTheDocument()
    expect(screen.getByText('失败 1')).toBeInTheDocument()
    expect(screen.getByText('运行中 1')).toBeInTheDocument()
    // 0 值状态不渲染，保持统计行安静
    expect(screen.queryByText('部分完成 0')).not.toBeInTheDocument()
    expect(screen.queryByText('已取消 0')).not.toBeInTheDocument()
  })

  it('状态过滤：选择「失败」仅展示失败记录并下发 status=failed', async () => {
    const allRuns = [
      makeRun({ id: 'ok-1', display_name: 'SuccessPipeline', status: 'success' }),
      makeRun({ id: 'fail-1', display_name: 'FailPipeline', status: 'failed' }),
    ]
    mockUseRuns.mockImplementation((params?: { status?: string }) => {
      const items = params?.status ? allRuns.filter((r) => r.status === params.status) : allRuns
      return {
        data: { items, total: items.length },
        isLoading: false,
        isFetching: false,
        error: null,
        refetch: mockRefetch,
      }
    })
    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())
    // 初始两条都可见
    expect(screen.getByText('SuccessPipeline')).toBeInTheDocument()
    expect(screen.getByText('FailPipeline')).toBeInTheDocument()
    // 点击「失败」（Radix ToggleGroup 单选，item 语义为 radio）
    fireEvent.click(screen.getByRole('radio', { name: '失败' }))
    await waitFor(() => {
      expect(mockUseRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'failed', offset: 0 }),
      )
      expect(screen.queryByText('SuccessPipeline')).not.toBeInTheDocument()
      expect(screen.getByText('FailPipeline')).toBeInTheDocument()
    })
  })

  it('状态过滤：选择「成功」仅展示成功记录', async () => {
    const allRuns = [
      makeRun({ id: 'ok-2', display_name: 'OkPipe', status: 'success' }),
      makeRun({ id: 'run-2', display_name: 'RunPipe', status: 'running' }),
    ]
    mockUseRuns.mockImplementation((params?: { status?: string }) => {
      const items = params?.status ? allRuns.filter((r) => r.status === params.status) : allRuns
      return {
        data: { items, total: items.length },
        isLoading: false,
        isFetching: false,
        error: null,
        refetch: mockRefetch,
      }
    })
    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('radio', { name: '成功' }))
    await waitFor(() => {
      expect(mockUseRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'success', offset: 0 }),
      )
      expect(screen.getByText('OkPipe')).toBeInTheDocument()
      expect(screen.queryByText('RunPipe')).not.toBeInTheDocument()
    })
  })

  it('失败行仅保留极淡红底（v10.1 去侧边条），运行中行不再整行着色（v10 安静台账）', async () => {
    mockUseRuns.mockReturnValue({
      data: {
        items: [
          makeRun({ id: 'running-row', display_name: 'running-run', status: 'running' }),
          makeRun({ id: 'failed-row', display_name: 'failed-run', status: 'failed' }),
        ],
        total: 2,
      },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: mockRefetch,
    })
    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())
    const runningRow = screen.getByText('running-run').closest('tr')
    const failedRow = screen.getByText('failed-run').closest('tr')
    expect(runningRow).not.toHaveClass('bg-info/5')
    expect(runningRow?.className.split(' ')).not.toContain('bg-destructive/[0.025]')
    expect(failedRow).toHaveClass('bg-destructive/[0.025]')
    // v10.1 (2026-12-18，Impeccable side-tab)：不再在首列画 2px 左条，失败只靠极淡红底 + 状态点/文字
    const failedFirstCell = failedRow?.querySelector('td')
    expect(failedFirstCell?.className).not.toContain('before:bg-destructive')
    // 状态仍由点 + 文字双通道表达（不能只靠底色）
    expect(screen.getAllByText('运行中').length).toBeGreaterThan(0)
    expect(screen.getAllByText('失败').length).toBeGreaterThan(0)
  })

  it('项目/流水线 Combobox 筛选下发 project_id 与 pipeline，清空后恢复', async () => {
    mockUseRunFilterOptions.mockReturnValue({
      data: {
        projects: [
          { project_id: 'proj-1', project_name: '项目 A', pipelines: ['pipe-a', 'pipe-b'] },
          { project_id: null, project_name: null, pipelines: ['default-pipe'] },
        ],
      },
    })
    mockUseRuns.mockReturnValue({
      data: { items: [makeRun()], total: 1 },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: mockRefetch,
    })
    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('combobox', { name: '项目 / 流水线' }))
    const option = await screen.findByRole('option', { name: 'pipe-a' })
    fireEvent.click(option)

    await waitFor(() =>
      expect(mockUseRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ project_id: 'proj-1', pipeline: 'pipe-a', offset: 0 }),
      ),
    )

    // 已选项显示在触发器上，点击清空图标恢复全部项目/流水线
    const trigger = screen.getByRole('combobox', { name: '项目 / 流水线' })
    expect(trigger).toHaveTextContent('pipe-a')
    fireEvent.click(within(trigger).getByRole('button', { name: '清空选择' }))
    await waitFor(() =>
      expect(mockUseRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ project_id: undefined, pipeline: undefined, offset: 0 }),
      ),
    )
  })

  it('日期范围筛选：选择区间并应用后下发 created_after/created_before', async () => {
    mockUseRuns.mockReturnValue({
      data: { items: [makeRun()], total: 1 },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: mockRefetch,
    })
    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '日期范围筛选' }))
    // react-day-picker v10 的日期格 <td> 与日按钮都带 data-day，这里只取可点击的按钮；
    // 选区变化后 Calendar 会重建日按钮（foundation 内联 components），因此每次点击前重新查询。
    const getDayButtons = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-day]'))
    // v14 (2026-12): 日历改为按需加载，等待 chunk 注入后再断言日期按钮
    await waitFor(() => expect(getDayButtons().length).toBeGreaterThan(10))
    fireEvent.click(getDayButtons()[0])
    fireEvent.click(getDayButtons()[9])
    fireEvent.click(screen.getByRole('button', { name: '应用' }))

    await waitFor(() => {
      const lastCall = mockUseRuns.mock.calls[mockUseRuns.mock.calls.length - 1][0] as {
        created_after?: string
        created_before?: string
      }
      expect(lastCall.created_after).toBeTruthy()
      expect(lastCall.created_before).toBeTruthy()
      const after = new Date(lastCall.created_after as string)
      const before = new Date(lastCall.created_before as string)
      expect(after.getDate()).toBe(1)
      expect(after.getHours()).toBe(0)
      expect(before.getDate()).toBe(10)
      expect(before.getHours()).toBe(23)
      expect(before.getTime()).toBeGreaterThan(after.getTime())
    })
    // 弹层关闭，触发器展示已选区间
    expect(screen.queryByRole('button', { name: '应用' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '日期范围筛选' })).toHaveTextContent('~')

    // 再次打开并清除
    fireEvent.click(screen.getByRole('button', { name: '日期范围筛选' }))
    fireEvent.click(screen.getByRole('button', { name: '清除' }))
    await waitFor(() =>
      expect(mockUseRuns).toHaveBeenLastCalledWith(
        expect.objectContaining({ created_after: undefined, created_before: undefined, offset: 0 }),
      ),
    )
  })

  it('点击行内「查看」按钮跳转到运行详情页', async () => {
    mockUseRuns.mockReturnValue({
      data: { items: [makeRun({ id: 'run-42', display_name: 'deploy-run' })], total: 1 },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: mockRefetch,
    })
    renderWithProviders(
      <>
        <RunListPage />
        <LocationProbe />
      </>,
    )
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '查看' }))
    expect(screen.getByTestId('location')).toHaveTextContent('/runs/run-42')
  })

  it('删除历史弹窗：默认保留天数校验通过后调用清理接口并提示结果', async () => {
    mockCleanMutate.mockResolvedValue({ deleted_runs: 3, deleted_logs: 5 })
    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '删除历史' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('删除历史运行')).toBeInTheDocument()
    expect(within(dialog).getByLabelText(/保留天数/)).toHaveValue(7)

    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(mockCleanMutate).toHaveBeenCalledWith({ older_than: 7 }))
    expect(
      await screen.findByText('已清理 3 条历史运行，删除 5 个日志文件'),
    ).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('删除历史弹窗：保留天数为空时阻止提交并提示「请输入天数」；切换为清空全部时提交 force', async () => {
    mockCleanMutate.mockResolvedValue({ deleted_runs: 0, deleted_logs: 0 })
    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '删除历史' }))
    const dialog = await screen.findByRole('dialog')
    const daysInput = within(dialog).getByLabelText(/保留天数/)
    fireEvent.change(daysInput, { target: { value: '' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }))
    expect(await within(dialog).findByText('请输入天数')).toBeInTheDocument()
    expect(mockCleanMutate).not.toHaveBeenCalled()

    // 切换到「清空所有历史运行」：数字字段消失，提交 force
    fireEvent.click(within(dialog).getByRole('radio', { name: '清空所有历史运行' }))
    expect(within(dialog).queryByLabelText(/保留天数/)).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(mockCleanMutate).toHaveBeenCalledWith({ force: true }))
  })

  it('删除历史弹窗：切换到按条数保留时提交 keep', async () => {
    mockCleanMutate.mockResolvedValue({ deleted_runs: 0, deleted_logs: 0 })
    renderWithProviders(<RunListPage />)
    await waitFor(() => expect(screen.getByText('运行历史')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '删除历史' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('radio', { name: '仅保留最近 N 条运行' }))
    const keepInput = await within(dialog).findByLabelText(/保留条数/)
    expect(keepInput).toHaveValue(50)
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(mockCleanMutate).toHaveBeenCalledWith({ keep: 50 }))
  })
})

// v8 (2026-12): 运行历史改为官方 Card + Table + CardFooter 的数据表结构，锁定关键结构与可访问语义
describe('<RunListPage /> v8 官方 Card + Table 结构', () => {
  it('表格位于官方 Card 内，分页与每页条数落在 CardFooter，状态筛选保留 radiogroup', async () => {
    mockUseRuns.mockReturnValue({
      data: { items: [makeRun({ id: 'run-1' })], total: 1 },
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: mockRefetch,
    })
    renderWithProviders(<RunListPage />)

    const table = await screen.findByRole('table', { name: '运行历史列表' })
    const card = table.closest('[data-slot="card"]')
    expect(card).not.toBeNull()
    expect(table.closest('[data-slot="card-content"]')).not.toBeNull()

    const footer = card?.querySelector<HTMLElement>('[data-slot="card-footer"]')
    expect(footer).not.toBeNull()
    expect(within(footer as HTMLElement).getByText('共 1 条')).toBeInTheDocument()
    expect(within(footer as HTMLElement).getByRole('combobox', { name: '每页条数' })).toBeInTheDocument()
    expect(within(footer as HTMLElement).getByRole('button', { name: '第 1 页' })).toBeInTheDocument()

    // 状态筛选为官方 ToggleGroup 分段控件：radiogroup + aria-label 不变
    expect(screen.getByRole('radiogroup', { name: '按运行状态筛选' })).toBeInTheDocument()
  })
})
