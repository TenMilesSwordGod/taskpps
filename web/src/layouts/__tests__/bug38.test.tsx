import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, renderWithProviders } from '@/test/render'

/**
 * Bug#38 回归测试（v2 2026-12 适配 shadcn Sidebar）
 *
 * 历史问题：/me 返回的 nickname 可能缺失（undefined/null），侧栏用户区直接调用
 * nickname.charAt 会抛 TypeError 导致整页白屏。迁移后仍要求所有展示字段容错，
 * 并在缺失时显示明确占位文案「未命名」，页面内容必须可见。
 */
const authMocks = vi.hoisted(() => ({
  useMe: vi.fn(),
  logoutMutateAsync: vi.fn(),
}))

vi.mock('@/api/auth', () => ({
  useMe: () => authMocks.useMe(),
  useLogout: () => ({ mutateAsync: authMocks.logoutMutateAsync, isPending: false }),
  clearToken: vi.fn(),
  getToken: vi.fn(() => 'token'),
}))

vi.mock('@/components/TaskPpsLogo', () => ({
  default: () => <span data-testid="logo">logo</span>,
}))

const baseUser = {
  id: 1,
  username: 'alice',
  nickname: 'Alice',
  role: 'user',
  avatar: '',
  is_active: true,
}

async function renderLayout(user: unknown) {
  authMocks.useMe.mockReturnValue({ data: user })
  const AppLayout = (await import('@/layouts/AppLayout')).default
  return renderWithProviders(
    <AppLayout>
      <div>page content</div>
    </AppLayout>,
  )
}

describe('Bug#38 — 用户昵称缺失不应白屏', () => {
  beforeEach(() => {
    authMocks.useMe.mockReset()
    authMocks.logoutMutateAsync.mockReset()
  })

  it('nickname=undefined 时页面内容可见，并以“未命名”占位', async () => {
    await renderLayout({ ...baseUser, nickname: undefined })
    expect(screen.getByText('page content')).toBeInTheDocument()
    expect(screen.getAllByText('未命名').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByRole('button', { name: '用户菜单：未命名' })).toBeInTheDocument()
  })

  it('nickname=null 时页面内容可见，不抛异常', async () => {
    await renderLayout({ ...baseUser, nickname: null })
    expect(screen.getByText('page content')).toBeInTheDocument()
    expect(screen.getAllByText('未命名').length).toBeGreaterThanOrEqual(1)
  })

  it('nickname 正常时展示真实昵称', async () => {
    await renderLayout(baseUser)
    expect(screen.getByText('page content')).toBeInTheDocument()
    expect(screen.getAllByText('Alice').length).toBeGreaterThanOrEqual(1)
  })
})
