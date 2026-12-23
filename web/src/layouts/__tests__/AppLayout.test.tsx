import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, renderWithProviders, userEvent } from '@/test/render'

/**
 * AppLayout 新壳层测试（2026-12 迁移新增）
 *
 * 覆盖：导航路径/当前页 aria-current、侧栏折叠开关文案变化、主题切换入口存在、
 * 移动端不受影响（jsdom 默认桌面宽度），以及导航链接可用键盘/点击访问。
 */
const authMocks = vi.hoisted(() => ({
  useMe: vi.fn(),
}))

vi.mock('@/api/auth', () => ({
  useMe: () => authMocks.useMe(),
  useLogout: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('@/components/TaskPpsLogo', () => ({
  default: () => <span data-testid="logo">logo</span>,
}))

async function renderLayout(route = '/pipelines') {
  const AppLayout = (await import('@/layouts/AppLayout')).default
  return renderWithProviders(
    <AppLayout>
      <div>content-area</div>
    </AppLayout>,
    { route },
  )
}

describe('AppLayout shell', () => {
  beforeEach(() => {
    authMocks.useMe.mockReset().mockReturnValue({ data: undefined })
  })

  it('渲染全部主导航与当前页 aria-current 状态', async () => {
    await renderLayout('/pipelines')
    for (const name of ['仪表盘', '流水线', '运行历史', '服务器', '插件']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument()
    }
    expect(screen.getByRole('link', { name: '流水线' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: '仪表盘' })).not.toHaveAttribute('aria-current')
    // v6 (2026-12): 品牌名大小写全站统一为 PRODUCT.md 的 Taskpps，链接可访问名同步更新
    expect(screen.getByRole('link', { name: 'Taskpps 首页' })).toHaveAttribute('href', '/dashboard')
    // v8 (2026-12): 顶栏采用官方 Breadcrumb；列表页当前页写「流水线列表」，避免与侧栏「流水线」链接重名
    expect(screen.getByText('流水线列表')).toHaveAttribute('aria-current', 'page')
  })

  it('项目目录子路由仍高亮所属导航，顶栏标题为流水线目录（/projects/demo）', async () => {
    await renderLayout('/projects/demo')
    expect(screen.getByRole('link', { name: '流水线' })).toHaveAttribute('aria-current', 'page')
    // v14 (2026-12): /projects/:projectId 是项目目录，侧栏仍高亮「流水线」
    expect(screen.getByText('流水线目录')).toHaveAttribute('aria-current', 'page')
  })

  it('文件夹子路由顶栏标题为流水线目录，详情路由才显示流水线详情', async () => {
    const folderView = await renderLayout('/projects/demo/folders/ci/deep')
    expect(screen.getByText('流水线目录')).toHaveAttribute('aria-current', 'page')
    folderView.unmount()

    await renderLayout('/projects/demo/pipelines/def-1')
    expect(screen.getByText('流水线详情')).toHaveAttribute('aria-current', 'page')
  })

  it('侧栏品牌行提供可切换名称的折叠按钮，顶栏保留主题切换', async () => {
    const user = userEvent.setup()
    await renderLayout('/dashboard')
    expect(screen.getByRole('button', { name: '切换主题' })).toBeInTheDocument()

    const collapse = screen.getByRole('button', { name: '收起侧栏' })
    // v14 (2026-12-21): 用户指定桌面端折叠按钮位于侧栏顶部品牌行，不再放在顶栏
    expect(collapse.closest('[data-slot="sidebar-header"]')).not.toBeNull()
    expect(collapse.closest('header')).toBeNull()
    await user.click(collapse)
    expect(
      await screen.findByRole('button', { name: '展开侧栏' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '展开侧栏' }).closest('[data-slot="sidebar-header"]'),
    ).not.toBeNull()

    // v8 (2026-12): 顶栏官方 Breadcrumb（Taskpps / 当前页）与等宽当前时间保持可访问
    expect(screen.getByRole('link', { name: 'Taskpps' })).toHaveAttribute('href', '/dashboard')
    // v10 (2026-12-18): 移除数字时钟（Apple/Linear/Vercel 产品顶栏不展示当前时间），顶栏只保留折叠 + 面包屑 + 主题
    // v14 (2026-12-21): 顶栏折叠按钮移到侧栏品牌行，顶栏只剩面包屑 + 主题
    expect(
      screen.getByText('仪表盘', { selector: '[data-slot="breadcrumb-page"]' }),
    ).toBeInTheDocument()
  })

  it('渲染页面内容插槽', async () => {
    await renderLayout('/dashboard')
    expect(screen.getByText('content-area')).toBeInTheDocument()
  })
})
