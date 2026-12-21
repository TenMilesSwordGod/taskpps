import { describe, it, expect, beforeEach } from 'vitest'
import { render, act } from '@testing-library/react'
import TrendLineChart from '../TrendLineChart'

/**
 * 运行走势折线图「宽度测量时机」缺陷回归测试（对应 Gitea issue #193）。
 *
 * 真实根因（Manager 复查 + 代码走查确认，v2 更正）：
 *  - TrendLineChart 在 `data` 为空时 early-return 渲染了一个没有测量容器的占位 div；
 *    测量 effect 依赖 `[]`，数据到达后不再重跑 → 折线永久停在半宽；
 *  - 修复原则：图表容器必须始终可测量，空数据只替换容器内容，不销毁测量链路。
 *
 * v8 (2026-12，官方 Chart + Recharts 重构后的等价验证)：
 * - 图表改由官方 ChartContainer 内的 Recharts ResponsiveContainer 负责尺寸测量，
 *   旧的自绘 SVG 几何常量/描边 dash 动画随重构移除；
 * - 回归目标不变且更严格：
 *   a/b) 容器尺寸从 0/600 变为真实宽度 1487 后，面积曲线必须重新铺满新宽度（maxX > 1000），
 *        且不残留任何 stroke-dasharray 缺口；
 *   c) 首次挂载为空数据（渲染 Empty）→ 数据到达 rerender 后，ResponsiveContainer 必须
 *        以真实容器宽度 1000 挂载并完整绘制（maxX > 900），不能停在初始 600 半宽；
 * - 测试策略：mock getBoundingClientRect + 可手动触发的 ResizeObserver，精确复现浏览器时序。
 */

let mockWidth = 600
let mockHeight = 220

class ResizeObserverMock {
  cb: ResizeObserverCallback
  static instances: ResizeObserverMock[] = []
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb
    ResizeObserverMock.instances.push(this)
  }
  observe() {}
  unobserve() {}
  disconnect() {}
  /** 模拟容器尺寸变化（contentRect 为真实测量值） */
  trigger(width: number, height: number) {
    this.cb(
      [
        {
          contentRect: { width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 },
        },
      ] as unknown as ResizeObserverEntry[],
      this as unknown as ResizeObserver,
    )
  }
}

const SAMPLE = [
  { label: '周一', value: 10 },
  { label: '周二', value: 20 },
  { label: '周三', value: 15 },
  { label: '周四', value: 30 },
  { label: '周五', value: 25 },
  { label: '周六', value: 35 },
  { label: '周日', value: 28 },
]

/** 取面积图折线（fill="none" 的 recharts-area-curve），区别于区域填充 path */
function getLinePath(container: HTMLElement): SVGPathElement {
  const svg = container.querySelector('svg.recharts-surface')
  expect(svg).not.toBeNull()
  const line = svg!.querySelector('path.recharts-area-curve') as SVGPathElement | null
  expect(line).not.toBeNull()
  return line!
}

/** 从 path 的 d 属性解析最大 x 坐标（作为路径横向铺满程度的代理） */
function getPathMaxX(d: string): number {
  let maxX = 0
  const re = /(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(d)) !== null) maxX = Math.max(maxX, parseFloat(m[1]))
  return maxX
}

/** 折线是否完整可见：无 dash（v4.2 起已移除描边入场动画） */
function isFullyDrawn(line: SVGPathElement): boolean {
  const dash = line.style.strokeDasharray || line.getAttribute('stroke-dasharray')
  return !dash || dash === 'none'
}

function installDomMocks() {
  ;(HTMLElement.prototype as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect =
    function () {
      return {
        top: 0,
        left: 0,
        right: mockWidth,
        bottom: mockHeight,
        x: 0,
        y: 0,
        width: mockWidth,
        height: mockHeight,
        toJSON: () => ({}),
      } as DOMRect
    }
}

beforeEach(() => {
  ResizeObserverMock.instances = []
  mockWidth = 600
  mockHeight = 220
  // 覆盖 setup.ts 的 ResizeObserver 桩，改为可手动触发的 mock（Recharts 以此响应容器尺寸变化）
  ;(globalThis as unknown as { ResizeObserver: typeof ResizeObserverMock }).ResizeObserver =
    ResizeObserverMock
  installDomMocks()
})

describe('issue #193 运行走势折线图 宽度测量缺陷', () => {
  it('a) 首次进入宽度未就绪(0)时等待测量；真实宽度上报后折线铺满且无缺口', () => {
    mockWidth = 0
    mockHeight = 0

    const { container } = render(<TrendLineChart data={SAMPLE} height={220} unit="次" />)
    // 容器尺寸为 0 时 ResponsiveContainer 拒绝以错误尺寸渲染（不再用半宽假数据糊弄）
    expect(container.querySelector('svg.recharts-surface')).toBeNull()

    // 模拟浏览器布局稳定后 ResizeObserver 上报真实容器宽度（≈1487）
    act(() => {
      ResizeObserverMock.instances.forEach((r) => r.trigger(1487, 220))
    })

    const line = getLinePath(container)
    const maxX = getPathMaxX(line.getAttribute('d')!)

    // 几何上应铺满真实宽度（≈1479），不再停在 600/320 的半宽
    expect(maxX).toBeGreaterThan(1000)
    expect(isFullyDrawn(line)).toBe(true)
  })

  it('b) 容器宽度变化（600→1487）后折线随新宽度更新，不残留旧宽度 dash', () => {
    mockWidth = 600
    mockHeight = 220

    const { container } = render(<TrendLineChart data={SAMPLE} height={220} unit="次" />)
    const lineInitial = getLinePath(container)
    expect(getPathMaxX(lineInitial.getAttribute('d')!)).toBeLessThanOrEqual(600)
    expect(isFullyDrawn(lineInitial)).toBe(true)

    // 容器宽度变化到 1487（真实场景：窗口/布局变化）
    act(() => {
      ResizeObserverMock.instances.forEach((r) => r.trigger(1487, 220))
    })

    const lineAfter = getLinePath(container)
    const maxX = getPathMaxX(lineAfter.getAttribute('d')!)
    expect(maxX).toBeGreaterThan(1000)
    expect(isFullyDrawn(lineAfter)).toBe(true)
  })

  it('c) 首次挂载空数据→数据到达 rerender 后必须按真实宽度挂载并铺满，不应停在默认 600 半宽', () => {
    mockWidth = 1000
    mockHeight = 220

    // 首次挂载：异步 hook 尚未拿到数据 → 渲染“暂无数据”占位（无图表 svg）
    const { container, rerender } = render(<TrendLineChart data={[]} height={220} unit="次" />)
    expect(container.querySelector('svg.recharts-surface')).toBeNull()
    expect(container.querySelector('[data-slot="empty"]')).not.toBeNull()

    // 数据到达（React Query 缓存同步可用），组件 rerender 出 ChartContainer + Recharts
    rerender(<TrendLineChart data={SAMPLE} height={220} unit="次" />)

    const line = getLinePath(container)
    const maxX = getPathMaxX(line.getAttribute('d')!)
    // 铺满 1000 宽（绘图区≈40..992 → maxX≈992）
    expect(maxX).toBeGreaterThan(900)
    expect(maxX).toBeGreaterThan(600)
  })
})
