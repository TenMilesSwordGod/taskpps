import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, renderWithProviders, userEvent } from '@/test/render'

/**
 * 侧栏用户区测试（TC-W182 ~ TC-W185，v2 2026-12 适配 shadcn Sidebar/DropdownMenu）
 *
 * 真实渲染 Radix DropdownMenu（不再 mock AntD portal）：用 userEvent 打开菜单后
 * 通过 menuitem 语义查询“退出登录”，覆盖打开、退出导航与未登录不渲染用户区。
 */
const authMocks = vi.hoisted(() => ({
  useMe: vi.fn(),
  logoutMutateAsync: vi.fn(),
}))
const navigateMock = vi.hoisted(() => vi.fn())

vi.mock('@/api/auth', () => ({
  useMe: () => authMocks.useMe(),
  useLogout: () => ({ mutateAsync: authMocks.logoutMutateAsync, isPending: false }),
  clearToken: vi.fn(),
  getToken: vi.fn(() => 'token'),
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigateMock }
})

vi.mock('@/components/TaskPpsLogo', () => ({
  default: () => <span data-testid="logo">logo</span>,
}))

const fakeUser = {
  id: 1,
  username: 'alice',
  nickname: 'Alice',
  role: 'user',
  avatar: '',
  is_active: true,
}

async function renderLayout() {
  const AppLayout = (await import('@/layouts/AppLayout')).default
  return renderWithProviders(
    <AppLayout>
      <div>page content</div>
    </AppLayout>,
  )
}

describe('SidebarAvatar / 用户菜单 (issue #204)', () => {
  beforeEach(() => {
    authMocks.useMe.mockReset()
    authMocks.logoutMutateAsync.mockReset()
    navigateMock.mockReset()
    localStorage.clear()
  })

  it('TC-W182: 已登录时侧栏底部渲染头像与昵称', async () => {
    authMocks.useMe.mockReturnValue({ data: fakeUser })
    await renderLayout()
    const trigger = screen.getByRole('button', { name: '用户菜单：Alice' })
    expect(trigger).toBeInTheDocument()
    expect(screen.getAllByText('Alice').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('alice · user')).toBeInTheDocument()
  })

  it('TC-W183: 打开用户菜单可见“退出登录”', async () => {
    const user = userEvent.setup()
    authMocks.useMe.mockReturnValue({ data: fakeUser })
    await renderLayout()
    await user.click(screen.getByRole('button', { name: '用户菜单：Alice' }))
    expect(await screen.findByRole('menuitem', { name: /退出登录/ })).toBeInTheDocument()
  })

  it('TC-W184: 点击退出登录调用 logout 并跳转 /login', async () => {
    const user = userEvent.setup()
    authMocks.useMe.mockReturnValue({ data: fakeUser })
    authMocks.logoutMutateAsync.mockResolvedValueOnce({})
    await renderLayout()
    await user.click(screen.getByRole('button', { name: '用户菜单：Alice' }))
    await user.click(await screen.findByRole('menuitem', { name: /退出登录/ }))
    await waitFor(() => expect(authMocks.logoutMutateAsync).toHaveBeenCalled())
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/login', { replace: true }))
  })

  it('TC-W185: 未登录不渲染用户菜单与头像', async () => {
    authMocks.useMe.mockReturnValue({ data: undefined })
    await renderLayout()
    expect(screen.queryByRole('button', { name: /用户菜单/ })).not.toBeInTheDocument()
    expect(screen.getByText('page content')).toBeInTheDocument()
  })
})
