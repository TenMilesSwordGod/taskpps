/**
 * 登录页提交防重与网络异常 UX 测试（v2 2026-12 重写，真实 React Query pending 状态）
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, renderWithProviders, userEvent } from '@/test/render'
import LoginPage from '@/pages/LoginPage'

const client = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
  getToken: vi.fn<() => string | null>(() => null),
  setToken: vi.fn(),
  clearToken: vi.fn(),
}))

vi.mock('@/api/client', () => ({
  default: { post: client.post, get: client.get },
  getToken: client.getToken,
  setToken: client.setToken,
  clearToken: client.clearToken,
}))

const fakeUser = {
  id: 1,
  username: 'alice',
  nickname: 'Alice',
  role: 'user',
  avatar: '',
  is_active: true,
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/用户名/), 'alice')
  await user.type(screen.getByLabelText(/密码/), 'secret123')
  await user.click(screen.getByRole('button', { name: '登录' }))
}

beforeEach(() => {
  client.post.mockReset()
  client.getToken.mockReset().mockReturnValue(null)
  localStorage.clear()
})

describe('LoginPage UX — 提交防重反馈', () => {
  it('UX-登录请求进行中按钮进入 pending（禁用+文案变化），重复点击不会二次提交', async () => {
    const user = userEvent.setup()
    let resolveLogin!: (value: unknown) => void
    client.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLogin = resolve
        }),
    )
    renderWithProviders(<LoginPage />, { route: '/login' })
    await fillAndSubmit(user)

    const pendingButton = await screen.findByRole('button', { name: /登录中/ })
    expect(pendingButton).toBeDisabled()
    expect(pendingButton).toHaveAttribute('aria-busy', 'true')
    await user.click(pendingButton)
    expect(client.post).toHaveBeenCalledTimes(1)
    expect(client.setToken).not.toHaveBeenCalled()

    resolveLogin({
      data: { access_token: 'tok', token_type: 'bearer', user: fakeUser },
    })
    await waitFor(() => expect(client.setToken).toHaveBeenCalledWith('tok'))
  })
})

describe('LoginPage UX — 网络异常文案', () => {
  it('UX-网络层异常时展示可理解的中文提示，而不是原始 "Network Error"', async () => {
    const user = userEvent.setup()
    client.post.mockRejectedValueOnce(new Error('Network Error'))
    renderWithProviders(<LoginPage />, { route: '/login' })
    await fillAndSubmit(user)
    expect(await screen.findByText('网络连接失败，请检查网络后重试')).toBeInTheDocument()
    expect(screen.queryByText('Network Error')).not.toBeInTheDocument()
  })
})
