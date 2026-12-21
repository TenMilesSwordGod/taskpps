/**
 * DashboardPage 业务行为测试（v3 2026-12 迁移新增）
 *
 * 为什么新增：
 * - 原测试只覆盖耗时格式（bug47）与加载/错误/刷新入口（ux）；
 * - 迁移到 DataTable + ToggleGroup + Select + StatusBadge 后，需要回归核心业务行为：
 *   趋势数据顺序与状态语义色、近日/近十五次切换、按项目筛选、趋势点/表格行/链接跳转、
 *   最近运行表的项目与状态展示，确保 UI 迁移没有改变统计口径和交互结果。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, userEvent, waitFor, within } from '@/test/render'
import { useLocation } from 'react-router-dom'
import DashboardPage from '../DashboardPage'
import type { RunResponse } from '@/types'

interface ChartPoint {
  label: string
  axisLabel?: string
  value: number
  status?: string
  statusColor?: string
  time?: string
  id?: string
  detail?: string
}

// 用轻量 mock 暴露 TrendLineChart 收到的数据与点击回调，避免依赖 SVG 几何坐标
vi.mock('@/features/dashboard/components/TrendLineChart', () => ({
  default: ({
    data,
    unit,
    onPointClick,
  }: {
    data: ChartPoint[]
    unit?: string
    onPointClick?: (id: string) => void
  }) => (
    <div data-testid="trend-chart" data-unit={unit} data-points={JSON.stringify(data)}>
      <button
        type="button"
        onClick={() => {
          const target = data.find((point) => point.id)
          if (target?.id) onPointClick?.(target.id)
        }}
      >
        点击趋势点
      </button>
    </div>
  ),
}))

const mockUseRuns = vi.fn()
const mockUsePipelines = vi.fn()
const mockUseProjects = vi.fn()

vi.mock('@/api/runs', () => ({ useRuns: () => mockUseRuns() }))
vi.mock('@/api/pipelines', () => ({ usePipelines: () => mockUsePipelines() }))
vi.mock('@/api/projects', () => ({ useProjects: () => mockUseProjects() }))

function makeRun(overrides: Partial<RunResponse> = {}): RunResponse {
  return {
    id: 'run-1',
    display_name: 'test-run',
    pipeline_name: 'demo',
    pipeline_file: 'demo.yaml',
    pipeline_id: 'pipeline-1',
    pipeline_version: 'v1',
    definition_id: 'def-1',
    project_id: null,
    project_name: null,
    version_changed: false,
    status: 'running',
    error: null,
    operator: null,
    operator_nickname: null,
    params: {},
    started_at: '2026-07-21T10:00:00Z',
    finished_at: null,
    created_at: '2026-07-21T10:00:00Z',
    duration_ms: null,
    tasks: [],
    task_summary: {},
    ...overrides,
  }
}

const runs: RunResponse[] = [
  makeRun({
    id: 'run-new',
    display_name: '新运行',
    pipeline_name: 'deploy',
    project_id: 'proj-b',
    project_name: '项目 B',
    status: 'failed',
    created_at: '2026-07-21T09:00:00Z',
    started_at: '2026-07-21T09:00:00Z',
    duration_ms: 5_000,
    // 2 成功 / 1 跳过：成功率 = 2 / (3 - 1) = 100%
    task_summary: { success: 2, skipped: 1 },
  }),
  makeRun({
    id: 'run-old',
    display_name: '旧运行',
    pipeline_name: 'demo',
    project_id: 'proj-a',
    project_name: '项目 A',
    status: 'success',
    created_at: '2026-07-21T08:00:00Z',
    started_at: '2026-07-21T08:00:00Z',
    duration_ms: 61_000,
    // 1 成功 / 1 失败：成功率 = 50%
    task_summary: { success: 1, failed: 1 },
  }),
]

const projects = [
  { id: 'proj-a', name: '项目 A' },
  { id: 'proj-b', name: '项目 B' },
]

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname}</div>
}

function renderDashboard() {
  return renderWithProviders(
    <>
      <DashboardPage />
      <LocationProbe />
    </>,
    { route: '/dashboard' },
  )
}

function readChartPoints(): ChartPoint[] {
  const chart = screen.getByTestId('trend-chart')
  return JSON.parse(chart.getAttribute('data-points') ?? '[]') as ChartPoint[]
}

describe('<DashboardPage /> 趋势图', () => {
  beforeEach(() => {
    mockUseRuns.mockReset().mockReturnValue({ data: { items: runs }, isLoading: false, refetch: vi.fn() })
    mockUsePipelines.mockReset().mockReturnValue({ data: { items: [{}, {}] }, isLoading: false, refetch: vi.fn() })
    mockUseProjects.mockReset().mockReturnValue({ data: projects, isLoading: false, refetch: vi.fn() })
  })

  it('默认近十五次视图按时间正序展示，并携带语义状态色与成功率', () => {
    renderDashboard()

    expect(readChartPoints().map((point) => point.label)).toEqual(['旧运行', '新运行'])
    expect(readChartPoints().map((point) => point.value)).toEqual([50, 100])
    // v4.2 (2026-12): 近十五次 x 轴用「第 N 次」次序标签，运行名留给 tooltip
    expect(readChartPoints().map((point) => point.axisLabel)).toEqual(['第 1 次', '第 2 次'])
    expect(readChartPoints().map((point) => point.statusColor)).toEqual([
      'var(--success)',
      'var(--destructive)',
    ])
    expect(screen.getByTestId('trend-chart')).toHaveAttribute('data-unit', '%')
    // v8 (2026-12): 趋势卡副标题改为真实聚合统计（2 次运行：成功任务 3 / 有效任务 4 = 75%）
    expect(screen.getByText('近 2 次运行 · 任务成功率 75%')).toBeInTheDocument()
    // v4.4 (2026-12，减法): 标题旁只保留口径说明，不再重复堆叠提示文案
    expect(screen.queryByText('点击数据点查看运行详情')).not.toBeInTheDocument()
  })

  it('切换「近日」视图后展示 14 天按日聚合点与说明', async () => {
    const user = userEvent.setup()
    renderDashboard()

    await user.click(screen.getByRole('radio', { name: '近日' }))

    await waitFor(() => expect(readChartPoints()).toHaveLength(14))
    expect(readChartPoints().every((point) => /^\d{2}-\d{2}$/.test(point.label))).toBe(true)
    // v8 (2026-12): 近日视图副标题按 14 天窗口聚合；测试数据不在近 14 天内 → 如实显示暂无运行
    expect(screen.getByText('近 14 天 · 暂无运行')).toBeInTheDocument()
  })

  it('按项目筛选后趋势仅保留所选项目的运行', async () => {
    const user = userEvent.setup()
    renderDashboard()

    await user.click(screen.getByRole('combobox', { name: '按项目筛选' }))
    const option = await screen.findByRole('option', { name: '项目 B' })
    await user.click(option)

    await waitFor(() =>
      expect(readChartPoints().map((point) => point.label)).toEqual(['新运行']),
    )
    expect(readChartPoints().map((point) => point.statusColor)).toEqual(['var(--destructive)'])
  })

  it('点击趋势数据点跳转到对应运行详情', async () => {
    const user = userEvent.setup()
    renderDashboard()

    await user.click(screen.getByRole('button', { name: '点击趋势点' }))

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/runs/run-old'),
    )
  })
})

describe('<DashboardPage /> 最近运行表格', () => {
  beforeEach(() => {
    mockUseRuns.mockReset().mockReturnValue({ data: { items: runs }, isLoading: false, refetch: vi.fn() })
    mockUsePipelines.mockReset().mockReturnValue({ data: { items: [{}, {}] }, isLoading: false, refetch: vi.fn() })
    mockUseProjects.mockReset().mockReturnValue({ data: projects, isLoading: false, refetch: vi.fn() })
  })

  it('展示运行名、项目徽章、状态与耗时', () => {
    renderDashboard()

    // v11 (2026-12): 项目概览面板也展示项目名，表格断言限定在最近运行表内避免重名
    const recentTable = screen.getByRole('table', { name: '最近运行' })
    for (const name of ['旧运行', '新运行']) {
      expect(within(recentTable).getByText(name)).toBeInTheDocument()
    }
    expect(within(recentTable).getByText('项目 A')).toBeInTheDocument()
    expect(within(recentTable).getByText('项目 B')).toBeInTheDocument()
    // 「失败」既出现在统计卡标题也出现在状态徽章，按行内断言避免歧义
    const oldRow = screen.getByText('旧运行').closest('tr')
    expect(oldRow).toHaveTextContent('成功')
    expect(oldRow).toHaveTextContent('1m 1s')
    const newRow = screen.getByText('新运行').closest('tr')
    expect(newRow).toHaveTextContent('失败')
    expect(newRow).toHaveTextContent('5s')
  })

  it('点击表格行跳转到运行详情', async () => {
    const user = userEvent.setup()
    renderDashboard()

    await user.click(screen.getByText('deploy'))

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/runs/run-new'),
    )
  })

  it('运行名是真实链接，点击跳转到运行详情', async () => {
    const user = userEvent.setup()
    renderDashboard()

    const link = screen.getByRole('link', { name: '旧运行' })
    expect(link).toHaveAttribute('href', '/runs/run-old')
    await user.click(link)

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/runs/run-old'),
    )
  })

  it('点击「查看全部」跳转到运行历史', async () => {
    const user = userEvent.setup()
    renderDashboard()

    await user.click(screen.getByRole('button', { name: '查看全部' }))

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/runs'),
    )
  })
})

describe('<DashboardPage /> 视觉结构（v4 桌面运维总览）', () => {
  beforeEach(() => {
    mockUseRuns.mockReset().mockReturnValue({ data: { items: runs }, isLoading: false, refetch: vi.fn() })
    mockUsePipelines.mockReset().mockReturnValue({ data: { items: [{}, {}] }, isLoading: false, refetch: vi.fn() })
    mockUseProjects.mockReset().mockReturnValue({ data: projects, isLoading: false, refetch: vi.fn() })
  })

  it('建立页面身份区：唯一 h1 标题、说明与刷新操作，运行走势/最近运行为 h2 分区', () => {
    renderDashboard()

    expect(screen.getByRole('heading', { level: 1, name: '仪表盘' })).toBeInTheDocument()
    expect(
      screen.getByText('总览流水线健康度、任务成功率走势与最近运行记录。'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '刷新' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: '运行走势' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: '最近运行' })).toBeInTheDocument()
  })

  it('v10: 单个分组指标面板（4 列 hairline）保留 data-stat 契约，用真实数据推导上下文/说明且不再是带边框图标卡', () => {
    renderDashboard()

    const strip = screen.getByTestId('summary-strip')
    const cards = within(strip).getAllByTestId('stat-card')
    expect(cards).toHaveLength(4)
    expect(cards.map((card) => card.getAttribute('data-stat'))).toEqual([
      '流水线总数',
      '今日运行',
      '运行中',
      '失败',
    ])
    // v10 (2026-12-18): 指标单元不再是一张张带边框 Card、不再有 icon 瓦片/Badge 胶囊墙；
    // 只有数值（stat-value）、真实上下文与两行说明，保持等价数字口径断言。
    for (const card of cards) {
      expect(card).not.toHaveAttribute('data-slot', 'card')
      expect(card.querySelector('[data-slot="card-header"]')).toBeNull()
      const valueEl = within(card).getByTestId('stat-value')
      expect(valueEl.parentElement).toHaveClass('tabular-nums')
      expect(card.querySelector('svg')).toBeNull()
    }

    const pipelineCard = strip.querySelector('[data-stat="流水线总数"]')!
    expect(pipelineCard).toHaveTextContent('2')
    expect(pipelineCard).toHaveTextContent('已注册 2 个项目')
    expect(pipelineCard).toHaveTextContent('来自已注册的项目目录')

    const todayCard = strip.querySelector('[data-stat="今日运行"]')!
    expect(todayCard).toHaveTextContent('0')
    expect(todayCard).toHaveTextContent('今日暂无运行记录')
    expect(todayCard).toHaveTextContent('按本地日期统计运行创建数')

    const runningCard = strip.querySelector('[data-stat="运行中"]')!
    expect(runningCard).toHaveTextContent('暂无运行中任务')
    expect(runningCard).toHaveTextContent('基于最近 2 条运行')

    const failedCard = strip.querySelector('[data-stat="失败"]')!
    expect(failedCard).toHaveTextContent('1')
    // v10: 失败比例/数量用真实数据推导，失败数字用语义红色（仅数字，不再是红底 Badge）；
    // 失败比例作为安静的 hint 文本保留，不再额外叠一个右上角 Badge/胶囊。
    expect(failedCard).toHaveTextContent('失败 50%')
    expect(within(failedCard as HTMLElement).getByText('最近 2 条运行中 1 条失败')).toBeInTheDocument()
    const failedValue = within(failedCard as HTMLElement).getByTestId('stat-value')
    expect(failedValue.parentElement).toHaveClass('text-destructive')

    // 关键指标面板本身是单个 Card 表面，用 divide-x 组织 4 列而非 4 张独立卡片
    expect(strip).toHaveAttribute('data-slot', 'card')
    expect(strip.querySelector('[data-slot="card-content"]')).not.toBeNull()
    expect(strip.querySelector('[data-slot="card-content"]')?.className).toContain('divide-x')
  })

  it('今日有运行且成功/失败混合时，右侧真实上下文与说明同时反映成功数', () => {
    const now = new Date().toISOString()
    mockUseRuns.mockReturnValue({
      data: {
        items: [
          makeRun({ id: 'today-ok', status: 'success', created_at: now }),
          makeRun({ id: 'today-fail', status: 'failed', created_at: now }),
          makeRun({
            id: 'today-ok-2',
            status: 'success',
            created_at: now,
            task_summary: { success: 2 },
          }),
        ],
      },
      isLoading: false,
      refetch: vi.fn(),
    })
    renderDashboard()

    const todayCard = screen.getByTestId('summary-strip').querySelector('[data-stat="今日运行"]')!
    expect(todayCard).toHaveTextContent('3')
    expect(todayCard).toHaveTextContent('成功 2 · 失败 1')
    // v10: 今日运行只保留真实成功/失败说明，不再额外叠右上角上下文/胶囊；
    // 断言整卡文本含「成功 2 · 失败 1」即可同时证明成功数与失败数来自真实数据。
    expect(within(todayCard as HTMLElement).getByText('成功 2 · 失败 1')).toBeInTheDocument()
    // 趋势卡副标题按真实任务数聚合：2 次今日运行中成功任务 2 / 有效任务 2 = 100%
    expect(screen.getByText('近 3 次运行 · 任务成功率 100%')).toBeInTheDocument()
  })

  it('今日运行说明行按当天真实状态汇总成功与失败数', () => {
    const now = new Date().toISOString()
    mockUseRuns.mockReturnValue({
      data: {
        items: [
          makeRun({ id: 'today-ok', status: 'success', created_at: now }),
          makeRun({ id: 'today-fail', status: 'failed', created_at: now }),
        ],
      },
      isLoading: false,
      refetch: vi.fn(),
    })
    renderDashboard()

    const todayCard = screen.getByTestId('summary-strip').querySelector('[data-stat="今日运行"]')!
    expect(todayCard).toHaveTextContent('2')
    expect(todayCard).toHaveTextContent('成功 1 · 失败 1')
  })

  it('最近运行采用固定列宽布局，时间/耗时数字列右对齐', () => {
    renderDashboard()

    const table = screen.getByRole('table', { name: '最近运行' })
    expect(table).toHaveClass('table-fixed')
    // v8 (2026-12): 官方 Table 表头 12px muted 文字，时间/耗时右对齐、运行名左对齐
    const startedHeader = within(table).getByRole('columnheader', { name: '开始时间' })
    expect(startedHeader).toHaveClass('text-xs', 'text-right', 'text-muted-foreground')
    expect(within(table).getByRole('columnheader', { name: '耗时' })).toHaveClass('text-right')
    expect(within(table).getByRole('columnheader', { name: '运行名' })).not.toHaveClass(
      'text-right',
    )
  })

  it('v10: 状态为 7px 语义点 + 文字（无彩色底），项目是流水线 muted 副行；失败行仅 2.5% 淡红底（v10.1 去侧边条）', () => {
    renderDashboard()

    const recentTable = screen.getByRole('table', { name: '最近运行' })
    // 项目不再是独立列/胶囊；作为流水线列的 muted 副行存在
    const projectLabel = within(recentTable).getByText('项目 A')
    expect(projectLabel.closest('td')).not.toBeNull()
    expect(projectLabel).toHaveClass('text-muted-foreground')
    expect(within(recentTable).getByRole('columnheader', { name: '运行名' })).toBeInTheDocument()
    expect(within(recentTable).queryByRole('columnheader', { name: '项目' })).toBeNull()

    // 运行名为前景色 mono 13px 真实链接（不再是亮蓝链接），hover 下划线保留
    const runLink = screen.getByRole('link', { name: '旧运行' })
    expect(runLink).toHaveClass('font-mono', 'text-[13px]', 'text-foreground', 'hover:underline')
    const oldRow = screen.getByText('旧运行').closest('tr')!
    expect(oldRow.querySelectorAll('[data-slot="badge"]')).toHaveLength(1)
    const statusEl = oldRow.querySelector('[data-slot="badge"]')!
    expect(statusEl).toHaveTextContent('成功')
    // v10 (2026-12-18): StatusBadge 默认变为透明底 + 点 + 语义文字，不再有彩色填充/描边胶囊
    expect(statusEl).toHaveClass('bg-transparent', 'text-success')
    expect(statusEl.className).not.toContain('bg-success/12')
    expect(statusEl.querySelector('span[aria-hidden="true"]')).toHaveClass('bg-success')

    // v10.1 (2026-12-18，Impeccable side-tab)：失败行只用 ≤2.5% destructive 极淡底 + 红点/文字，
    // 去掉首列 inset 2px 色条（避免 AI 仪表盘常见的侧边条装饰）
    const failedRow = screen.getByText('新运行').closest('tr')!
    expect(failedRow.className).toContain('bg-destructive/[0.025]')
    expect(failedRow.className).not.toContain('inset_2px_0_0_var(--destructive)')
    expect(within(failedRow).getByText('失败')).toBeInTheDocument()
  })

  it('v8: 最近运行 Card 同时包含 CardHeader/CardContent/CardFooter，含查看全部与显示条数', () => {
    renderDashboard()

    expect(screen.getByText('显示最近 2 条')).toBeInTheDocument()
    expect(screen.getByText('共 2 条运行记录')).toBeInTheDocument()
    const viewAll = screen.getByRole('button', { name: '查看全部' })
    const panel = viewAll.closest('[data-slot="card"]')
    expect(panel).toBe(screen.getByRole('region', { name: '最近运行' }))
    expect(panel?.querySelector('[data-slot="card-header"]')).not.toBeNull()
    expect(panel?.querySelector('[data-slot="card-content"]')).not.toBeNull()
    expect(panel?.querySelector('[data-slot="card-footer"]')).not.toBeNull()
    expect(within(panel as HTMLElement).getByRole('table', { name: '最近运行' })).toBeInTheDocument()
  })

  it('v8: 最近运行最多展示 8 条，页脚如实给出总数', () => {
    const many = Array.from({ length: 11 }, (_, index) =>
      makeRun({
        id: `run-${index}`,
        display_name: `run-${index}`,
        status: 'success',
        created_at: `2026-07-21T09:${String(index).padStart(2, '0')}:00Z`,
      }),
    )
    mockUseRuns.mockReturnValue({ data: { items: many }, isLoading: false, refetch: vi.fn() })
    renderDashboard()

    const table = screen.getByRole('table', { name: '最近运行' })
    // 1 行表头 + 8 行数据
    expect(within(table).getAllByRole('row')).toHaveLength(9)
    expect(screen.getByText('显示最近 8 条')).toBeInTheDocument()
    expect(screen.getByText('共 11 条运行记录')).toBeInTheDocument()
  })

  it('v8: 趋势图与最近运行都装在官方 Card 中，并保留运行走势分区标题', () => {
    renderDashboard()

    const trendRegion = screen.getByRole('region', { name: '运行走势' })
    expect(trendRegion).toHaveAttribute('data-slot', 'card')
    expect(trendRegion.querySelector('[data-slot="card-header"]')).not.toBeNull()
    expect(trendRegion.querySelector('[data-slot="card-content"]')).not.toBeNull()
    expect(within(trendRegion).getByRole('heading', { level: 2, name: '运行走势' })).toBeInTheDocument()
    expect(within(trendRegion).getByText('近 2 次运行 · 任务成功率 75%')).toBeInTheDocument()
  })

  it('无运行记录时给出与表格语义一致的组合空态', () => {
    mockUseRuns.mockReturnValue({ data: { items: [] }, isLoading: false, refetch: vi.fn() })
    mockUsePipelines.mockReturnValue({ data: { items: [] }, isLoading: false, refetch: vi.fn() })
    mockUseProjects.mockReturnValue({ data: [], isLoading: false, refetch: vi.fn() })
    renderDashboard()

    // v11 (2026-12): 最近运行表与状态分布卡都会提示空态；表格空态限定在 table 内验证
    const recentTable = screen.getByRole('table', { name: '最近运行' })
    expect(within(recentTable).getByText('暂无运行记录')).toBeInTheDocument()
    const strip = screen.getByTestId('summary-strip')
    expect(strip.querySelector('[data-stat="流水线总数"]')).toHaveTextContent('尚未注册项目')
    expect(strip.querySelector('[data-stat="失败"]')).toHaveTextContent('暂无失败运行')
  })

  it('v10: 项目概览行与趋势/状态分布联动，状态为 2 列点+文字清单（无堆叠条），再点已选项目恢复全部', async () => {
    const user = userEvent.setup()
    renderDashboard()

    const overview = screen.getByRole('region', { name: '项目概览' })
    const distribution = screen.getByRole('region', { name: '状态分布' })
    expect(within(distribution).getByText('全部项目 · 2 条运行')).toBeInTheDocument()
    // v10: 状态分布改为带 aria-label 的清单，不再画多色 role=img 堆叠条
    expect(within(distribution).queryByRole('img')).toBeNull()
    expect(
      within(distribution).getByRole('list', { name: '全部项目运行状态分布：成功 1，失败 1' }),
    ).toBeInTheDocument()

    // 项目 B 只有新运行（failed）；点击行后趋势只剩该项目，状态分布同步收窄
    const projectB = within(overview).getByRole('button', { name: /项目 B/ })
    expect(projectB).toHaveAttribute('aria-pressed', 'false')
    await user.click(projectB)

    expect(projectB).toHaveAttribute('aria-pressed', 'true')
    expect(readChartPoints().map((point) => point.label)).toEqual(['新运行'])
    expect(within(distribution).getByText('项目 B · 1 条运行')).toBeInTheDocument()
    expect(distribution.querySelector('[data-status="failed"]')).toHaveTextContent('失败1')
    expect(distribution.querySelector('[data-status="success"]')).toBeNull()

    // 再点同一行取消筛选，恢复全部项目
    await user.click(projectB)
    expect(projectB).toHaveAttribute('aria-pressed', 'false')
    expect(within(distribution).getByText('全部项目 · 2 条运行')).toBeInTheDocument()
    expect(readChartPoints().map((point) => point.label)).toHaveLength(2)
  })
})
