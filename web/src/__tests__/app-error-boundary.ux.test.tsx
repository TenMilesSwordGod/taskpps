/**
 * 全局错误边界 UX 测试（v2 2026-12 适配 shadcn ErrorBoundary）
 *
 * 背景：App 使用 useRoutes，页面渲染异常或懒加载 chunk 失败若无边界会整页白屏。
 * 本文件验证兜底 role="alert"、可读标题描述与「重新加载」恢复入口仍存在。
 */
import { describe, it, expect, vi } from 'vitest'
import { screen, renderWithProviders } from '@/test/render'
import type { ReactNode } from 'react'

vi.mock('@/layouts/AppLayout', () => ({
  default: ({ children }: { children: ReactNode }) => (
    <div data-testid="app-layout">{children}</div>
  ),
}))

// 模拟某业务页面在渲染期抛出异常（真实场景：后端字段缺失、第三方组件崩）
vi.mock('@/features/dashboard/DashboardPage', () => ({
  default: () => {
    throw new Error('boom: unexpected render error')
  },
}))

vi.mock('@/api/client', () => ({
  getToken: () => 'token',
  setToken: vi.fn(),
  clearToken: vi.fn(),
  default: { get: vi.fn(), post: vi.fn() },
}))

const App = (await import('@/App')).default

describe('全局错误边界 UX', () => {
  it('页面渲染异常时展示全局兜底提示而不是整页白屏', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      renderWithProviders(<App />, { route: '/dashboard' })
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('页面出错了')
      expect(alert).toHaveTextContent('页面渲染时发生异常')
      consoleError.mockRestore()
    } catch (err) {
      consoleError.mockRestore()
      throw err
    }
  })

  it('全局兜底提供「重新加载」恢复入口', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      renderWithProviders(<App />, { route: '/dashboard' })
      expect(await screen.findByRole('button', { name: '重新加载' })).toBeInTheDocument()
      consoleError.mockRestore()
    } catch (err) {
      consoleError.mockRestore()
      throw err
    }
  })
})
