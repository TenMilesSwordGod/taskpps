import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

// 静默 jsdom "Not implemented: navigation" 警告（点击 <a download> 触发）
const originalError = console.error
console.error = (...args: unknown[]) => {
  const msg = typeof args[0] === 'string' ? args[0] : ''
  if (msg.includes('Not implemented: navigation')) return
  // v2 (2026-12): 迁移到 Radix/shadcn 后，Dialog/Sheet 在缺少 Description 时的告警由组件层保证不出现，
  // 这里只保留原过滤，不放宽其他错误，避免掩盖真实问题。
  originalError(...(args as Parameters<typeof originalError>))
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  document.documentElement.classList.remove('dark', 'light')
  document.documentElement.removeAttribute('style')
})

// jsdom 无 matchMedia。next-themes / 响应式 hook / Radix 都会访问：
// 提供可监听 change 的桩，测试中可通过 window.__setPrefersDark 切换系统主题。
type MediaListener = (event: MediaQueryListEvent) => void
const mediaListeners = new Set<MediaListener>()
let prefersDark = false
function buildMatchMedia(query: string) {
  return {
    get matches() {
      if (query.includes('prefers-color-scheme: dark')) return prefersDark
      if (query.includes('prefers-color-scheme: light')) return !prefersDark
      // 与旧测试行为对齐：宽度类媒体查询默认 false（桌面端不触发移动侧栏）
      return false
    },
    media: query,
    onchange: null,
    addListener: vi.fn((cb: MediaListener) => mediaListeners.add(cb)),
    removeListener: vi.fn((cb: MediaListener) => mediaListeners.delete(cb)),
    addEventListener: vi.fn((_type: string, cb: MediaListener) => mediaListeners.add(cb)),
    removeEventListener: vi.fn((_type: string, cb: MediaListener) => mediaListeners.delete(cb)),
    dispatchEvent: vi.fn(),
  }
}
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn((query: string) => buildMatchMedia(query)),
})
;(window as unknown as { __setPrefersDark?: (value: boolean) => void }).__setPrefersDark = (
  value: boolean,
) => {
  prefersDark = value
  const event = { matches: value, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent
  mediaListeners.forEach((cb) => cb(event))
}

// jsdom 不实现 ResizeObserver，Radix/cmdk/React Flow 等依赖
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
;(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver =
  ResizeObserverStub
if (typeof window !== 'undefined') {
  ;(window as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver =
    ResizeObserverStub
}

// jsdom 不实现 IntersectionObserver，Sidebar/懒加载场景可能访问
class IntersectionObserverStub {
  root = null
  rootMargin = ''
  thresholds = []
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
}
;(globalThis as unknown as { IntersectionObserver: typeof IntersectionObserverStub }).IntersectionObserver =
  IntersectionObserverStub

// jsdom 缺失元素滚动/指针捕获 API（Radix Select、cmdk、Tooltip 等会调用）
if (typeof Element !== 'undefined') {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn()
  }
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = vi.fn(() => false)
  }
  if (!Element.prototype.setPointerCapture) {
    Element.prototype.setPointerCapture = vi.fn()
  }
  if (!Element.prototype.releasePointerCapture) {
    Element.prototype.releasePointerCapture = vi.fn()
  }
}

// jsdom 不实现 getBoundingClientRect 真实尺寸：使用默认值（部分组件读取 DOMRect）
if (typeof HTMLElement !== 'undefined' && !('getBoundingClientRect' in HTMLElement.prototype)) {
  // @ts-expect-error jsdom fallback
  HTMLElement.prototype.getBoundingClientRect = function () {
    return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }
  }
}

// jsdom 未实现 Range 的几何测量接口；CodeMirror 6 在 measure 阶段会调用 getClientRects，
// 属性弹窗里的命令/步骤代码编辑器需要该桩，否则会打印未捕获的 TypeError。
if (typeof Range !== 'undefined') {
  if (!Range.prototype.getClientRects) {
    // @ts-expect-error jsdom fallback
    Range.prototype.getClientRects = function () {
      return [] as unknown as DOMRectList
    }
  }
  if (!Range.prototype.getBoundingClientRect) {
    // @ts-expect-error jsdom fallback
    Range.prototype.getBoundingClientRect = function () {
      return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) }
    }
  }
}

// jsdom 不实现 SVG 几何接口（SVGPathElement/SVGGeometryElement）
if (typeof SVGElement !== 'undefined' && typeof SVGElement.prototype.getTotalLength !== 'function') {
  Object.defineProperty(SVGElement.prototype, 'getTotalLength', {
    value: () => 0,
    configurable: true,
    writable: true,
  })
}

// jsdom 不实现 ClipboardItem，仅测试需要
class ClipboardItemStub {
  private readonly types: Record<string, Blob>
  constructor(items: Record<string, Blob>) {
    this.types = items
  }
  get types_list(): string[] {
    return Object.keys(this.types)
  }
}
;(globalThis as unknown as { ClipboardItem: typeof ClipboardItemStub }).ClipboardItem =
  ClipboardItemStub

// jsdom 不实现 DataTransfer，拖拽测试需要
class DataTransferStub {
  private _data: Map<string, string> = new Map()
  dropEffect = 'none'
  effectAllowed = 'none'

  getData(format: string): string {
    return this._data.get(format) || ''
  }
  setData(format: string, data: string): void {
    this._data.set(format, data)
  }
  clearData(): void {
    this._data.clear()
  }
  get types(): string[] {
    return Array.from(this._data.keys())
  }
  get files(): File[] {
    return []
  }
  get items(): unknown[] {
    return []
  }
}
// @ts-expect-error jsdom fallback for DataTransfer
globalThis.DataTransfer = DataTransferStub

// jsdom 不实现 DOMMatrixReadOnly/DOMMatrix，ReactFlow updateNodeInternals 在解析
// CSS transform 时需要用到（commit 阶段的 passive effect 中调用）。
// 这里提供一个最小桩，让 new DOMMatrixReadOnly(transformString) 不抛错。
if (typeof window.DOMMatrixReadOnly !== 'function') {
  class DOMMatrixReadOnlyStub {
    a = 1
    b = 0
    c = 0
    d = 1
    e = 0
    f = 0
    static fromMatrix() {
      return new DOMMatrixReadOnlyStub()
    }
    static fromFloat64Array() {
      return new DOMMatrixReadOnlyStub()
    }
    static fromFloat32Array() {
      return new DOMMatrixReadOnlyStub()
    }
    inverse() {
      return new DOMMatrixReadOnlyStub()
    }
    multiply() {
      return new DOMMatrixReadOnlyStub()
    }
    translate() {
      return new DOMMatrixReadOnlyStub()
    }
    scale() {
      return new DOMMatrixReadOnlyStub()
    }
    rotate() {
      return new DOMMatrixReadOnlyStub()
    }
    flipX() {
      return new DOMMatrixReadOnlyStub()
    }
    flipY() {
      return new DOMMatrixReadOnlyStub()
    }
    toJSON() {
      return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
    }
    toString() {
      return 'matrix(1, 0, 0, 1, 0, 0)'
    }
  }
  // @ts-expect-error jsdom fallback
  window.DOMMatrixReadOnly = DOMMatrixReadOnlyStub
}
if (typeof window.DOMMatrix !== 'function') {
  class DOMMatrixStub extends (window.DOMMatrixReadOnly as unknown as new () => unknown) {
    constructor() {
      super()
    }
    static fromMatrix() {
      return new DOMMatrixStub()
    }
    static fromFloat64Array() {
      return new DOMMatrixStub()
    }
    static fromFloat32Array() {
      return new DOMMatrixStub()
    }
  }
  // @ts-expect-error jsdom fallback
  window.DOMMatrix = DOMMatrixStub
  // @ts-expect-error jsdom fallback
  globalThis.DOMMatrix = DOMMatrixStub
}
