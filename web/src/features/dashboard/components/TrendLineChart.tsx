import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { TrendingUp } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import type {
  ActiveDotProps,
  DotItemDotProps,
  MouseHandlerDataParam,
  TooltipContentProps,
} from 'recharts'
import { ChartContainer, ChartTooltip, type ChartConfig } from '@/components/ui/chart'
import { EmptyState } from '@/components/app/empty-state'
import { StatusBadge } from '@/components/app/status-badge'
import { Skeleton } from '@/components/ui/skeleton'
import type { RunStatus } from '@/types'

interface TrendPoint {
  label: string
  value: number
  /** 单次运行的状态（用于 tooltip 显示“跑的情况”） */
  status?: RunStatus
  statusColor?: string
  /** 运行时间（用于 tooltip） */
  time?: string
  /** 关联的运行 ID，存在时 tooltip / 数据点可点击跳转 */
  id?: string
  /** tooltip 中的补充描述，例如每日聚合时列出“共 N 次执行: X, Y” */
  detail?: string
  /**
   * x 轴显示标签（v4.2 2026-12）
   * 为什么单独拆出：近十五次视图的 x 轴应表达“次序/时间”而不是把运行名挤在轴上；
   * 运行名留在 tooltip（label），轴标签用「第 N 次」，两者职责分离。
   */
  axisLabel?: string
}

interface TrendLineChartProps {
  data: TrendPoint[]
  height?: number
  color?: string
  /** tooltip/坐标轴数值单位，如 "次" / "秒"；成功率场景为 "%" */
  unit?: string
  /** v4 (2026-12): 加载态渲染与最终图形同构的骨架，而不是“暂无数据” */
  loading?: boolean
  /** 点击某个数据点（需该点带 id）时的回调，用于跳转运行详情 */
  onPointClick?: (id: string) => void
}

/** 运行状态的中文标签（tooltip / 读屏播报不直接暴露英文枚举值） */
const RUN_STATUS_LABEL: Record<string, string> = {
  pending: '等待中',
  running: '运行中',
  success: '成功',
  failed: '失败',
  cancelled: '已取消',
  partial: '部分完成',
  skipped: '已跳过',
}

/**
 * 图表配置（v8 2026-12，官方 Chart 组件；v11 2026-12 对齐单一钴蓝主张）
 *
 * 为什么改成 color 而不是 theme 双色：
 * - v9 tokens 已把 --chart-1 定为浅/深主题各自校准过的钴蓝（浅色足够对比、深色提亮），
 *   参考 Prefect/Linear 的主趋势只用一种强调色，避免同一张图在明暗主题出现两种蓝；
 * - 渐变面积/折线/数据点都引用生成的 --color-rate（= --chart-1），主题切换由 CSS 变量完成。
 * v10 (2026-12-18，Apple × Vercel/Linear 去 AI 感)：用户指出 v9 仍“非常 AI”；Apple/Vercel/Linear 的趋势图
 *   是黑白单色细线 + 极浅面积，强调色只留给链接/焦点。v10 tokens 已将 --chart-1 映射为 foreground（黑/白），
 *   这里保持不变即自动获得 monochrome 主线；失败/0% 点仍用语义色/前景色作辅助标记，不堆彩色序列。
 */
const chartConfig = {
  rate: {
    label: '任务成功率',
    color: 'var(--chart-1)',
  },
} satisfies ChartConfig

/** Y 轴固定 0–100%（成功率口径）；刻度只显示 0/50/100%，25/75 仅保留网格线避免数字拥挤 */
const Y_TICKS = [0, 25, 50, 75, 100] as const

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

interface TrendTooltipProps {
  active?: boolean
  payload?: TooltipContentProps<number, string>['payload']
  activeIndex?: TooltipContentProps<number, string>['activeIndex']
  unit?: string
  /** 把当前高亮的数据点下标同步回父级：用于键盘 Enter 跳转与读屏播报 */
  onActiveIndexChange?: (index: number | null) => void
}

/**
 * 自定义 tooltip（v8 2026-12，官方 ChartTooltip 自定义内容）
 *
 * 为什么仍用官方 ChartTooltip + 自定义 content：
 * - Recharts Tooltip 负责跟随光标定位/边界避让；内容由我们用官方 Badge/语义 token 绘制；
 * - tooltip 必须同时给出运行名、状态、时间、成功率四个真实字段，且“点击查看运行详情”
 *   是真实可执行动作（点击图表数据点触发），不是装饰性提示；
 * - 每日聚合点没有单次运行状态，用 detail 列出当天执行次数与运行名，避免编造状态。
 */
function TrendTooltip({
  active,
  payload,
  activeIndex,
  unit = '',
  onActiveIndexChange,
}: TrendTooltipProps) {
  const point = active && payload?.length ? (payload[0]?.payload as TrendPoint | undefined) : undefined
  const parsedIndex =
    activeIndex != null && activeIndex !== '' && !Number.isNaN(Number(activeIndex))
      ? Number(activeIndex)
      : null

  // 把 tooltip 的激活/下标同步给父级；失活时清空，避免键盘 Enter 使用上次残留的下标
  useEffect(() => {
    const next = active && parsedIndex != null ? parsedIndex : null
    onActiveIndexChange?.(next)
    return () => onActiveIndexChange?.(null)
  }, [active, parsedIndex, onActiveIndexChange])

  if (!active || !point) return null

  return (
    <div
      role="tooltip"
      data-testid="trend-tooltip"
      className="grid min-w-[220px] gap-2.5 rounded-2xl border border-border/80 bg-popover/95 p-4 text-xs text-popover-foreground shadow-[var(--shadow-float)] backdrop-blur-xl"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-foreground" title={point.label}>
            {point.label}
          </div>
          {point.time && (
            <div className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
              {point.time}
            </div>
          )}
        </div>
        {point.status && <StatusBadge status={point.status} className="mt-0.5 shrink-0" />}
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted-foreground">任务成功率</span>
        <span className="flex items-baseline gap-0.5">
          <span className="text-2xl leading-none font-semibold tabular-nums text-foreground">
            {point.value}
          </span>
          {unit && <span className="text-xs text-muted-foreground">{unit}</span>}
        </span>
      </div>
      {point.detail && (
        <div className="leading-relaxed break-words text-muted-foreground">{point.detail}</div>
      )}
      {/* v10: 链接文字用 Apple 蓝 --link（仅链接/焦点用蓝），不再用黑白 primary 误导成普通文字 */}
      {point.id && (
        <div className="border-t border-border/70 pt-2 text-[12px] font-medium text-link">
          点击查看运行详情 →
        </div>
      )}
    </div>
  )
}

/**
 * 趋势图（v8 2026-12，官方 Chart + Recharts AreaChart 重构）
 *
 * 为什么从自绘 SVG 换成官方 Chart：
 * - 用户要求回到官方 shadcn dashboard-01 语言，官方 blocks 的面积趋势图就是
 *   ChartContainer + ChartConfig + Recharts AreaChart + ChartTooltip；
 * - 保留旧版（v4.x）验证过的业务/可访问性契约：0–100% 纵轴、线性折线（离散运行不伪造
 *   中间过程）、渐变面积（e2e 用 svg 内 linearGradient 识别真实趋势图）、失败/0% 点常驻可辨、
 *   tooltip 展示真实运行名/状态/时间/成功率、点击/键盘 Enter 跳转运行详情、
 *   空态与加载骨架同构；
 * - 键盘能力复用 Recharts 3 的 accessibilityLayer（聚焦图表后 ←/→ 移动高亮点、Enter 由本组件
 *   接管跳转），不再手写 SVG 坐标与 ResizeObserver，避免自己维护几何带来的漂移；
 * - 渐变色/网格/坐标轴全部引用语义 token（--color-rate/--border/--muted-foreground），
 *   深浅主题由 ChartStyle 生成的 CSS 变量与 :root/.dark 自动切换。
 */
export default function TrendLineChart({
  data,
  height = 220,
  unit = '',
  loading = false,
  onPointClick,
}: TrendLineChartProps) {
  const rawId = useId()
  const gradientId = `trend-fill-rate-${rawId.replace(/:/g, '')}`
  // 键盘 Enter 跳转需要知道“当前高亮的数据点下标”；tooltip 内容会把 activeIndex 同步回来
  const activeIndexRef = useRef<number | null>(null)
  const [announcedIndex, setAnnouncedIndex] = useState<number | null>(null)

  const handleActiveIndexChange = useCallback((index: number | null) => {
    activeIndexRef.current = index
    setAnnouncedIndex((prev) => (prev === index ? prev : index))
  }, [])

  // v2 (2026-07) 的 issue #193 教训仍然成立：空数据时容器必须保持挂载（width 测量挂在容器上）。
  // 官方 ResponsiveContainer 自己负责测量；这里仍保持“容器常挂载、内容条件渲染”的结构。
  const isEmpty = !data || data.length === 0

  // 预先整理 x 轴标签，避免在 Recharts 回调里反复兜底
  const chartData = useMemo(
    () =>
      (data ?? []).map((point, index) => ({
        ...point,
        x: point.axisLabel ?? point.label,
        index,
      })),
    [data],
  )

  // 小样本常驻全部点；大样本仅常驻失败/0% 点（v4.2 起失败与 0 值必须可辨）
  const showAllDots = chartData.length <= 8

  const renderDot = (props: DotItemDotProps) => {
    const { cx, cy, index } = props
    const point = props.payload as TrendPoint | undefined
    if (cx == null || cy == null || !point) return null
    const failed = point.status === 'failed'
    const zero = clamp(point.value, 0, 100) === 0
    if (!showAllDots && !failed && !zero) return null
    // v10 (2026-12-18): 0% 点用当前前景色（Apple/Linear 单色强调），失败点坚持 destructive；
    // 避免 v9 用弱灰导致 0% 点在浅色背景上几乎看不见。
    const fill = failed
      ? (point.statusColor ?? 'var(--destructive)')
      : zero
        ? 'var(--foreground)'
        : 'var(--color-rate)'
    return (
      <circle
        key={`trend-dot-${index}`}
        cx={cx}
        cy={cy}
        r={failed ? 3.5 : 2.5}
        fill={fill}
        stroke="var(--card)"
        strokeWidth={1.5}
        data-testid="trend-dot"
        data-status={point.status ?? 'none'}
        data-value={point.value}
      />
    )
  }

  const renderActiveDot = (props: ActiveDotProps) => {
    const { cx, cy } = props
    const point = props.payload as TrendPoint | undefined
    if (cx == null || cy == null) return null
    return (
      <circle
        cx={cx}
        cy={cy}
        r={4}
        fill={point?.status === 'failed' ? 'var(--destructive)' : 'var(--color-rate)'}
        stroke="var(--card)"
        strokeWidth={2}
      />
    )
  }

  // 点击图表任意位置：Recharts 会把最近的分类下标放进 activeTooltipIndex，再映射回真实运行 ID
  const handleChartClick = (state: MouseHandlerDataParam) => {
    const raw = state?.activeTooltipIndex
    if (raw == null || raw === '') return
    const index = Number(raw)
    if (Number.isNaN(index)) return
    const point = chartData[index]
    if (point?.id && onPointClick) onPointClick(point.id)
  }

  // Recharts accessibilityLayer 已接管 ←/→ 移动与 tooltip 展示；Enter/Space 跳转由本组件补上
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (loading || isEmpty) return
    if (event.key === 'Escape') {
      const focused = document.activeElement as HTMLElement | null
      focused?.blur?.()
      return
    }
    if (event.key !== 'Enter' && event.key !== ' ') return
    const index = activeIndexRef.current
    if (index == null) return
    const point = chartData[index]
    if (point?.id && onPointClick) {
      event.preventDefault()
      onPointClick(point.id)
    }
  }

  const maxValue = chartData.length > 0 ? Math.max(...chartData.map((d) => d.value)) : 0
  const ariaLabel =
    chartData.length > 0
      ? `运行成功率走势图，共 ${chartData.length} 个数据点，最高 ${maxValue}${unit}；可用左右方向键切换数据点，回车查看详情`
      : '运行成功率走势图，暂无数据'

  const announced = announcedIndex != null ? chartData[announcedIndex] : undefined
  const announcedStatus = announced?.status ? RUN_STATUS_LABEL[announced.status] : undefined

  return (
    <div
      data-testid="trend-chart"
      className="relative w-full"
      style={{ height }}
      onKeyDown={handleKeyDown}
    >
      {/* v4 (2026-12): 加载骨架与最终图形同构（左侧刻度列 + 右侧绘图区），避免首屏先闪“暂无数据” */}
      {loading && (
        <>
          <div
            className="flex h-full w-full items-stretch gap-2"
            aria-hidden="true"
            data-testid="trend-skeleton"
          >
            <div className="flex w-8 shrink-0 flex-col justify-between py-1">
              {[100, 50, 0].map((tick) => (
                <Skeleton key={tick} className="h-2 w-7" />
              ))}
            </div>
            <Skeleton className="h-full flex-1 rounded-lg" />
          </div>
          <span className="sr-only" role="status">
            趋势数据加载中
          </span>
        </>
      )}

      {isEmpty && !loading && (
        <EmptyState
          compact
          icon={TrendingUp}
          title="暂无数据"
          description="当前筛选条件下还没有可展示的运行走势"
          className="h-full"
        />
      )}

      {!isEmpty && !loading && (
        <>
          <ChartContainer config={chartConfig} className="aspect-auto h-full w-full">
            <AreaChart
              data={chartData}
              margin={{ top: 10, right: 20, left: 8, bottom: 0 }}
              accessibilityLayer
              title="运行成功率走势图"
              desc={ariaLabel}
              onClick={handleChartClick}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  {/* v8 保留官方 chart-area-interactive 的渐变面积语言 + e2e 依赖的 svg linearGradient；
                      v11 (2026-12，参考 Prefect/Linear 的克制面积)：压到 0.18 → 0，钴蓝折线与
                      细网格成为主体，避免大面积饱和色块抢走读图注意力；
                      v10 (2026-12-18): 面积再压到 0.12 → 0，配合 v10 monochrome --chart-1（黑白），
                      保留 e2e 的 linearGradient 契约，但不再有彩色面积抢注意力。 */}
                  <stop offset="5%" stopColor="var(--color-rate)" stopOpacity={0.12} />
                  <stop offset="95%" stopColor="var(--color-rate)" stopOpacity={0} />
                </linearGradient>
              </defs>
              {/* 垂直网格关闭（官方 chart-area-interactive 约定），只保留横向读数线 */}
              <CartesianGrid
                vertical={false}
                stroke="var(--border)"
                strokeDasharray="3 3"
                strokeOpacity={0.65}
              />
              <XAxis
                dataKey="x"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                // v11 (2026-12): 2/3 宽卡里 15 个「第 N 次」刻度要全部可读；取消 minTickGap
                // 的自动抽稀（旧值 28 会隐藏偶数刻度，只剩 1/3/5…，用户无法对应具体运行）
                minTickGap={0}
                interval={0}
                tick={{ fontSize: 11 }}
                tickFormatter={(value: string) =>
                  value.length > 20 ? `${value.slice(0, 19)}…` : value
                }
              />
              <YAxis
                domain={[0, 100]}
                ticks={[...Y_TICKS]}
                tickLine={false}
                axisLine={false}
                tickMargin={6}
                width={40}
                interval={0}
                tick={{ fontSize: 11 }}
                tickFormatter={(value: number) => (value % 50 === 0 ? `${value}${unit}` : '')}
              />
              <ChartTooltip
                cursor={{ stroke: 'var(--border)', strokeWidth: 1, strokeDasharray: '3 3' }}
                isAnimationActive={false}
                content={
                  <TrendTooltip unit={unit} onActiveIndexChange={handleActiveIndexChange} />
                }
              />
              <Area
                dataKey="value"
                name="rate"
                type="linear"
                stroke="var(--color-rate)"
                strokeWidth={1.75}
                fill={`url(#${gradientId})`}
                dot={renderDot}
                activeDot={renderActiveDot}
                isAnimationActive={false}
                connectNulls={false}
              />
            </AreaChart>
          </ChartContainer>
        </>
      )}

      {/* 屏幕阅读器实时播报当前高亮数据点（图表 role=application 时键盘操作仍有反馈） */}
      <div className="sr-only" aria-live="polite">
        {announced
          ? `${announced.label}${announced.time ? `，${announced.time}` : ''}，成功率 ${announced.value}${unit}${announcedStatus ? `，${announcedStatus}` : ''}`
          : ''}
      </div>
    </div>
  )
}
