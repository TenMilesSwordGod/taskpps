/**
 * 登录页可访问性与密码管理器兼容测试（v2 2026-12 重写，适配 shadcn Input/Field）
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, renderWithProviders } from '@/test/render'
import LoginPage from '@/pages/LoginPage'

vi.mock('@/api/client', () => ({
  default: { post: vi.fn(), get: vi.fn() },
  getToken: vi.fn(() => null),
  setToken: vi.fn(),
  clearToken: vi.fn(),
}))

beforeEach(() => {
  localStorage.clear()
})

describe('LoginPage — 表单可访问性与文案', () => {
  it('用户名输入框设置 autoComplete="username" 并有关联 label', () => {
    renderWithProviders(<LoginPage />, { route: '/login' })
    const input = screen.getByLabelText(/用户名/)
    expect(input).toHaveAttribute('autocomplete', 'username')
  })

  it('密码输入框设置 autoComplete="current-password" 且类型为 password', () => {
    renderWithProviders(<LoginPage />, { route: '/login' })
    const input = screen.getByLabelText(/密码/)
    expect(input).toHaveAttribute('autocomplete', 'current-password')
    expect(input).toHaveAttribute('type', 'password')
  })

  it('不阻止浏览器密码管理器（表单与输入都没有 autoComplete="off"）', () => {
    const { container } = renderWithProviders(<LoginPage />, { route: '/login' })
    const form = container.querySelector('form')
    expect(form).not.toHaveAttribute('autocomplete', 'off')
    for (const input of container.querySelectorAll('input')) {
      expect(input.getAttribute('autocomplete')).not.toBe('off')
    }
  })

  it('“30天内免登录”复选框有可点击文案且 label 关联控件', () => {
    renderWithProviders(<LoginPage />, { route: '/login' })
    const checkbox = screen.getByRole('checkbox', { name: '30天内免登录' })
    expect(checkbox).toBeInTheDocument()
  })
})
