import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import TrendLineChart from './TrendLineChart'

/**
 * TrendLineChart 测试（v8 2026-12，官方 Chart + Recharts AreaChart 重构）
 *
 * 为什么重写：
 * - 旧用例围绕自绘 SVG 的几何常量（TREND_CHART_GEOMETRY）与 path 像素坐标编写；
 *   v8 起图表由官方 ChartContainer + Recharts AreaChart 渲染，DOM 结构、渐变/网格/坐标轴
 *   都由 Recharts 与官方 chart.tsx 产出，因此断言改为面向“用户可见/可访问结果”：
 *   0–100% 刻度、线性折线、linearGradient 渐变面积、失败/0% 点可辨、tooltip 真实字段、
 *   点击/键盘跳转、空态/加载态、语义 token 主题配置；
 * - jsdom 下 ResponsiveContainer 读取容器 getBoundingClientRect 为 0 会拒绝渲染，
 *   所以这里只对 Recharts 自己的容器（recharts-responsive-container/recharts-wrapper）
 *   提供 800×200 的稳定尺寸，其余元素保持 jsdom 默认，避免影响 Recharts 的文本测量。
 */
const CHART_RECT = {
  top: 0,
  left: 0,
  right: 800,
  bottom: 200,
  x: 0,
  y: 0,
  width: 800,
  height: 200,
  toJSON: () => ({}),
} as DOMRect

const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect

beforeAll(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (
      this.classList?.contains('recharts-responsive-container') ||
      this.classList?.contains('recharts-wrapper')
    ) {
      return CHART_RECT
    }
    return originalGetBoundingClientRect.call(this)
  })
})

afterAll(() => {
  vi.restoreAllMocks()
})

const sleep = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms))

const points = [
  {
    label: '旧运行',
    axisLabel: '第 1 次',
    value: 50,
    status: 'success' as const,
    statusColor: 'var(--success)',
    time: '07-21 08:00',
    id: 'run-old',
  },
  {
    label: '新运行',
    axisLabel: '第 2 次',
    value: 100,
    status: 'failed' as const,
    statusColor: 'var(--destructive)',
    time: '07-21 09:00',
    id: 'run-new',
  },
]

function renderChart(
  data: Array<{
    label: string
    axisLabel?: string
    value: number
    status?: 'success' | 'failed' | 'running' | 'partial' | 'cancelled' | 'pending' | 'skipped'
    statusColor?: string
    time?: string
    id?: string
    detail?: string
  }> = points,
  onPointClick?: (id: string) => void,
) {
  return render(
    <TrendLineChart data={data} height={220} unit="%" onPointClick={onPointClick} />,
  )
}

describe('<TrendLineChart /> 官方 Chart 结构', () => {
  it('渲染 ChartContainer + Recharts 面积图：linearGradient、横向网格、0–100% 刻度与线性折线', () => {
    const { container } = renderChart()

    // 官方 ChartContainer 与 Recharts SVG 都真实挂载
    expect(container.querySelector('[data-slot="chart"]')).not.toBeNull()
    const svg = container.querySelector('svg[role="application"]')
    expect(svg).not.toBeNull()
    // svg 自带标题/描述，读屏可读
    expect(svg!.querySelector('title')?.textContent).toBe('运行成功率走势图')
    expect(svg!.querySelector('desc')?.textContent).toContain('共 2 个数据点')

    // v8: e2e 依赖 svg 内的 linearGradient 识别真实趋势图
    const gradient = svg!.querySelector('linearGradient')
    expect(gradient).not.toBeNull()
    const stops = Array.from(gradient!.querySelectorAll('stop'))
    expect(stops.length).toBeGreaterThanOrEqual(2)
    for (const stop of stops) {
      expect(stop.getAttribute('stop-color')).toBe('var(--color-rate)')
    }
    // 面积 path 使用该渐变填充，折线 path 引用语义色
    const areaPath = container.querySelector('path.recharts-area-area')
    expect(areaPath?.getAttribute('fill')).toMatch(/^url\(#trend-fill-rate-/)
    const curve = container.querySelector('path.recharts-area-curve')
    expect(curve?.getAttribute('stroke')).toBe('var(--color-rate)')
    expect(curve?.getAttribute('fill')).toBe('none')

    // v4.2 口径保留：线性折线（离散运行不伪造中间过程），无描边入场动画
    const d = curve?.getAttribute('d') ?? ''
    expect(d).not.toContain('C')
    expect(d.match(/[ML]/g)?.length).toBeGreaterThanOrEqual(2)
    expect(curve?.getAttribute('stroke-dasharray')).toBeNull()

    // 垂直网格关闭，仅保留 5 条横向网格线（0/25/50/75/100）
    expect(container.querySelector('.recharts-cartesian-grid-vertical')).toBeNull()
    const gridLines = Array.from(
      container.querySelectorAll('.recharts-cartesian-grid-horizontal line'),
    )
    expect(gridLines).toHaveLength(5)
    for (const line of gridLines) {
      expect(line.getAttribute('stroke')).toBe('var(--border)')
    }

    // Y 轴只显示 0/50/100%，25/75 留给网格线避免拥挤
    expect(within(svg as SVGElement).getByText('0%')).toBeInTheDocument()
    expect(within(svg as SVGElement).getByText('50%')).toBeInTheDocument()
    expect(within(svg as SVGElement).getByText('100%')).toBeInTheDocument()
    expect(within(svg as SVGElement).queryByText('25%')).not.toBeInTheDocument()
    expect(within(svg as SVGElement).queryByText('75%')).not.toBeInTheDocument()

    // X 轴优先使用 axisLabel（「第 N 次」），运行名留在 tooltip 中
    expect(within(svg as SVGElement).getByText('第 1 次')).toBeInTheDocument()
    expect(within(svg as SVGElement).getByText('第 2 次')).toBeInTheDocument()
    expect(within(svg as SVGElement).queryByText('旧运行')).not.toBeInTheDocument()
  })

  it('ChartConfig 使用 light/dark 主题语义色，不在组件内写死 hex', () => {
    const { container } = renderChart()
    const style = container.querySelector('style')?.textContent ?? ''
    // v11 (2026-12): 对齐 v9 单一钴蓝主张 —— 浅/深主题统一使用 --chart-1（由 v9 tokens 分别校准）
    expect(style).toContain('--color-rate: var(--chart-1)')
    expect(style).not.toContain('--chart-2')
    expect(style).not.toMatch(/#[0-9a-f]{3,6}/i)
  })

  it('小样本常驻全部数据点；失败点用 destructive 实心点，0% 点用弱文本色', () => {
    const { container } = renderChart([
      ...points,
      {
        label: '零成功率',
        axisLabel: '第 3 次',
        value: 0,
        id: 'run-zero',
      },
    ])
    const dots = Array.from(container.querySelectorAll('circle[data-testid="trend-dot"]'))
    expect(dots).toHaveLength(3)
    // 失败点（第 2 个）：destructive 实心、半径更大
    expect(dots[1].getAttribute('fill')).toBe('var(--destructive)')
    expect(dots[1].getAttribute('r')).toBe('3.5')
    // v10: 0% 点用当前前景色（单色强调），不冒充成功/失败状态
    expect(dots[2].getAttribute('fill')).toBe('var(--foreground)')
  })

  it('大样本（>8 点）只常驻失败点与 0% 点，仍可辨认', () => {
    const large = Array.from({ length: 12 }, (_, i) => ({
      label: `run_${i}`,
      axisLabel: `第 ${i + 1} 次`,
      value: 100,
      ...(i === 2
        ? { status: 'failed' as const, statusColor: 'var(--destructive)', value: 50 }
        : {}),
      ...(i === 5 ? { value: 0 } : {}),
    }))
    const { container } = renderChart(large)
    const dots = Array.from(container.querySelectorAll('circle[data-testid="trend-dot"]'))
    expect(dots).toHaveLength(2)
    expect(dots[0].getAttribute('data-status')).toBe('failed')
    expect(dots[0].getAttribute('fill')).toBe('var(--destructive)')
    expect(dots[1].getAttribute('data-value')).toBe('0')
    expect(dots[1].getAttribute('fill')).toBe('var(--foreground)')
  })
})

describe('<TrendLineChart /> tooltip 与交互', () => {
  it('悬停显示 tooltip（运行名、中文状态徽章、时间、成功率、跳转提示），点击跳转到对应运行', async () => {
    const onPointClick = vi.fn()
    const { container } = renderChart(points, onPointClick)
    const wrapper = container.querySelector('.recharts-wrapper') as HTMLElement
    expect(wrapper).not.toBeNull()

    // 图表宽 800、绘图区 x≈40..792；780 命中第 2 个点
    await act(async () => {
      fireEvent.mouseMove(wrapper, { clientX: 780, clientY: 80 })
      await sleep(80)
    })

    const tooltip = await screen.findByRole('tooltip')
    expect(tooltip).toHaveTextContent('新运行')
    expect(tooltip).toHaveTextContent('失败')
    expect(tooltip).toHaveTextContent('07-21 09:00')
    expect(tooltip).toHaveTextContent('100')
    expect(tooltip).toHaveTextContent('点击查看运行详情')
    // tooltip 内状态使用官方 Badge（StatusBadge）
    expect(tooltip.querySelector('[data-slot="badge"]')).toHaveTextContent('失败')

    await act(async () => {
      fireEvent.click(wrapper, { clientX: 780, clientY: 80 })
      await sleep(60)
    })
    expect(onPointClick).toHaveBeenCalledWith('run-new')
  })

  it('支持键盘聚焦/左右切换数据点，Enter 打开详情，Esc 收起 tooltip', async () => {
    const onPointClick = vi.fn()
    const { container } = renderChart(points, onPointClick)
    const svg = container.querySelector('svg[role="application"]') as SVGSVGElement

    // 聚焦后 Recharts accessibilityLayer 自动激活第一个点并展示 tooltip
    await act(async () => {
      svg.focus()
      await sleep(40)
    })
    expect(screen.getByRole('tooltip')).toHaveTextContent('旧运行')
    expect(screen.getByRole('tooltip')).toHaveTextContent('成功')
    // 读屏播报当前高亮点
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toContain('旧运行')

    // → 切到第二个点：状态/数值/时间同步更新
    await act(async () => {
      fireEvent.keyDown(svg, { key: 'ArrowRight' })
      await sleep(40)
    })
    expect(screen.getByRole('tooltip')).toHaveTextContent('新运行')
    expect(screen.getByRole('tooltip')).toHaveTextContent('失败')
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toContain('新运行')

    // Enter 跳转当前高亮运行
    await act(async () => {
      fireEvent.keyDown(svg, { key: 'Enter' })
      await sleep(40)
    })
    expect(onPointClick).toHaveBeenCalledWith('run-new')

    // Esc 失焦收起 tooltip
    await act(async () => {
      fireEvent.focus(svg)
      await sleep(30)
      fireEvent.keyDown(svg, { key: 'Escape' })
      await sleep(30)
    })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })
})

describe('<TrendLineChart /> 空态与加载态', () => {
  it('空数据展示官方 Empty 组件占位，不渲染图表 svg', () => {
    const { container } = renderChart([])
    const empty = screen.getByText('暂无数据')
    expect(empty.closest('[data-slot="empty"]')).not.toBeNull()
    expect(screen.getByText('当前筛选条件下还没有可展示的运行走势')).toBeInTheDocument()
    expect(container.querySelector('svg[role="application"]')).toBeNull()
  })

  it('加载态展示骨架与读屏状态，不显示“暂无数据”也不渲染未就绪图表', () => {
    const { container } = render(<TrendLineChart data={points} height={220} unit="%" loading />)
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0)
    expect(container.querySelector('[data-testid="trend-skeleton"]')).not.toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('趋势数据加载中')
    expect(screen.queryByText('暂无数据')).not.toBeInTheDocument()
    expect(container.querySelector('svg[role="application"]')).toBeNull()
  })
})
