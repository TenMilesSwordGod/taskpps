import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, renderWithProviders, userEvent } from '@/test/render'
import { useLocation } from 'react-router-dom'
import LoginPage from '@/pages/LoginPage'

/**
 * 登录/注册页行为测试（v2 2026-12 重写，适配 shadcn + RHF + sonner）
 *
 * 为什么改用 mock '@/api/client' 而不是直接 mock useLogin：
 * - useLogin 的 isPending 是“提交中禁止重复提交”真实依赖；直接 mock hook 会让 pending 状态失真。
 *   这里保留真实 React Query mutation 流程，仅拦截最底层 HTTP client 与 token 存取。
 */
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

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

function renderLogin(initial = '/login') {
  return renderWithProviders(
    <>
      <LoginPage />
      <LocationProbe />
    </>,
    { route: initial },
  )
}

function mockLoginSuccess() {
  client.post.mockImplementation((url: string) => {
    if (url === '/api/v1/auth/login') {
      return Promise.resolve({
        data: { access_token: 'tok-123', token_type: 'bearer', user: fakeUser },
      })
    }
    return Promise.reject(new Error(`unexpected post: ${url}`))
  })
}

beforeEach(() => {
  client.post.mockReset()
  client.get.mockReset()
  client.getToken.mockReset().mockReturnValue(null)
  client.setToken.mockReset()
  client.clearToken.mockReset()
  localStorage.clear()
})

describe('LoginPage 登录与注册流程', () => {
  // v8 (2026-12): 登录页改为官方 login-03 Card 模式，卡片标题随 Tab 切换为
  // 「欢迎回到 Taskpps / 创建你的 Taskpps 账号」；断言同步新标题，Tab 切换与流程不变。
  it('TC-W171: 登录/注册 Tab 可切换，标题描述随 Tab 变化', async () => {
    const user = userEvent.setup()
    renderLogin()
    expect(screen.getByText('欢迎回到 Taskpps')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: '注册' }))
    expect(screen.getByText('创建你的 Taskpps 账号')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: '登录' }))
    expect(screen.getByText('欢迎回到 Taskpps')).toBeInTheDocument()
  })

  // v11 (2026-12-23): 品牌定稿 S1 后页脚改为中英双语 slogan，锁定文案避免回退到旧的品类描述
  it('登录页展示品牌 slogan（中英双语）', () => {
    renderLogin()
    expect(screen.getByText('编排，不必大费周章。')).toBeInTheDocument()
    expect(screen.getByText('Orchestration without ceremony.')).toBeInTheDocument()
  })

  it('TC-W172: 登录成功后保存 token 并跳转 dashboard', async () => {
    const user = userEvent.setup()
    mockLoginSuccess()
    renderLogin()
    await user.type(screen.getByLabelText(/用户名/), 'alice')
    await user.type(screen.getByLabelText(/密码/), 'secret123')
    await user.click(screen.getByRole('button', { name: '登录' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/dashboard'))
    expect(client.post).toHaveBeenCalledWith('/api/v1/auth/login', {
      username: 'alice',
      password: 'secret123',
      remember_me: false,
    })
    expect(client.setToken).toHaveBeenCalledWith('tok-123')
  })

  it('TC-W173: 注册成功后切回登录 Tab 并预填用户名', async () => {
    const user = userEvent.setup()
    client.post.mockResolvedValueOnce({ data: fakeUser })
    renderLogin()
    await user.click(screen.getByRole('tab', { name: '注册' }))
    await user.type(screen.getByLabelText(/用户名/), 'new_user')
    await user.type(screen.getByLabelText(/昵称/), '新用户')
    await user.type(screen.getByLabelText(/密码/), 'secret123')
    await user.click(screen.getByRole('button', { name: '注册' }))

    expect(await screen.findByText('欢迎回到 Taskpps')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '登录' })).toHaveAttribute('data-state', 'active')
    expect(screen.getByLabelText(/用户名/)).toHaveValue('new_user')
    expect(client.post).toHaveBeenCalledWith('/api/v1/auth/register', {
      username: 'new_user',
      nickname: '新用户',
      password: 'secret123',
    })
  })

  it('TC-W174: 空提交与非法格式展示 zod 校验错误且不发请求', async () => {
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: '登录' }))
    expect(await screen.findByText('请输入用户名')).toBeInTheDocument()
    expect(await screen.findByText('请输入密码')).toBeInTheDocument()

    await user.type(screen.getByLabelText(/用户名/), 'ab')
    await user.type(screen.getByLabelText(/密码/), '123')
    await user.click(screen.getByRole('button', { name: '登录' }))
    expect(await screen.findByText('长度 3-32 位')).toBeInTheDocument()
    expect(await screen.findByText('长度 6-64 位')).toBeInTheDocument()
    expect(client.post).not.toHaveBeenCalled()
  })

  it('用户名字符非法时提示规则文案', async () => {
    const user = userEvent.setup()
    renderLogin()
    await user.type(screen.getByLabelText(/用户名/), 'bad user!')
    await user.type(screen.getByLabelText(/密码/), 'secret123')
    await user.click(screen.getByRole('button', { name: '登录' }))
    expect(await screen.findByText('仅支持字母、数字、下划线、连字符')).toBeInTheDocument()
    expect(client.post).not.toHaveBeenCalled()
  })

  it('TC-W175: 登录 401 统一提示“用户名或密码错误”', async () => {
    const user = userEvent.setup()
    client.post.mockRejectedValueOnce({ response: { status: 401 } })
    renderLogin()
    await user.type(screen.getByLabelText(/用户名/), 'alice')
    await user.type(screen.getByLabelText(/密码/), 'wrongpass')
    await user.click(screen.getByRole('button', { name: '登录' }))
    expect(await screen.findByText('用户名或密码错误')).toBeInTheDocument()
    expect(client.setToken).not.toHaveBeenCalled()
  })

  it('TC-W176: 注册 409 提示“该用户名已被注册”', async () => {
    const user = userEvent.setup()
    client.post.mockRejectedValueOnce({ response: { status: 409 } })
    renderLogin()
    await user.click(screen.getByRole('tab', { name: '注册' }))
    await user.type(screen.getByLabelText(/用户名/), 'taken')
    await user.type(screen.getByLabelText(/昵称/), '占用')
    await user.type(screen.getByLabelText(/密码/), 'secret123')
    await user.click(screen.getByRole('button', { name: '注册' }))
    expect(await screen.findByText('该用户名已被注册')).toBeInTheDocument()
  })

  it('勾选“30天内免登录”后登录请求携带 remember_me=true', async () => {
    const user = userEvent.setup()
    mockLoginSuccess()
    renderLogin()
    await user.type(screen.getByLabelText(/用户名/), 'alice')
    await user.type(screen.getByLabelText(/密码/), 'secret123')
    await user.click(screen.getByRole('checkbox', { name: '30天内免登录' }))
    await user.click(screen.getByRole('button', { name: '登录' }))
    await waitFor(() =>
      expect(client.post).toHaveBeenCalledWith('/api/v1/auth/login', {
        username: 'alice',
        password: 'secret123',
        remember_me: true,
      }),
    )
  })

  it('TC-W177: 登录后跳回 redirect 指定的站内页面', async () => {
    const user = userEvent.setup()
    mockLoginSuccess()
    renderLogin('/login?redirect=%2Fruns')
    await user.type(screen.getByLabelText(/用户名/), 'alice')
    await user.type(screen.getByLabelText(/密码/), 'secret123')
    await user.click(screen.getByRole('button', { name: '登录' }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/runs'))
  })

  it('拒绝协议相对 redirect（//host）防开放重定向，回到 dashboard', async () => {
    const user = userEvent.setup()
    mockLoginSuccess()
    renderLogin('/login?redirect=%2F%2Fevil.example')
    await user.type(screen.getByLabelText(/用户名/), 'alice')
    await user.type(screen.getByLabelText(/密码/), 'secret123')
    await user.click(screen.getByRole('button', { name: '登录' }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/dashboard'))
  })
})
