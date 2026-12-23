import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, renderWithProviders } from '@/test/render'
import type { ReactNode } from 'react'

/**
 * issue #204 路由守卫测试（TC-W178 ~ TC-W181）
 *
 * v3 (2026-12): 适配 shadcn 主题与测试渲染器；仍渲染真实 routes.tsx + App 组件，
 * 只 mock 懒加载页面与 token，保证测的是真实路由配置。
 */
const mocks = vi.hoisted(() => ({
  getToken: vi.fn<() => string | null>(() => null),
}))

vi.mock('@/api/client', () => ({
  getToken: () => mocks.getToken(),
  setToken: vi.fn(),
  clearToken: vi.fn(),
  default: { get: vi.fn(), post: vi.fn() },
}))

vi.mock('@/features/dashboard/DashboardPage', () => ({
  default: () => <div data-testid="dashboard-page">Dashboard</div>,
}))
vi.mock('@/features/pipelines/PipelineListPage', () => ({
  default: () => <div data-testid="pipelines-page">Pipelines</div>,
}))
vi.mock('@/features/pipelines/PipelineDetailPage', () => ({
  default: () => <div data-testid="pipeline-detail-page">PipelineDetail</div>,
}))
vi.mock('@/features/runs/RunListPage', () => ({
  default: () => <div data-testid="runs-page">Runs</div>,
}))
vi.mock('@/features/runs/RunDetailPage', () => ({
  default: () => <div data-testid="run-detail-page">RunDetail</div>,
}))
vi.mock('@/features/servers/ServersPage', () => ({
  default: () => <div data-testid="servers-page">Servers</div>,
}))
vi.mock('@/features/plugins/PluginListPage', () => ({
  default: () => <div data-testid="plugins-page">Plugins</div>,
}))
vi.mock('@/pages/LoginPage', async () => {
  const React = await import('react')
  const { useLocation } = await import('react-router-dom')
  // 大驼峰命名，满足 react-hooks 规则识别为组件
  const LoginPageMock = () => {
    const loc = useLocation()
    return React.createElement(
      'div',
      { 'data-testid': 'login-page', 'data-search': loc.search },
      'Login',
    )
  }
  return { default: LoginPageMock }
})
vi.mock('@/layouts/AppLayout', () => ({
  default: ({ children }: { children: ReactNode }) => (
    <div data-testid="app-layout">{children}</div>
  ),
}))

const App = (await import('@/App')).default

function renderApp(initialEntry: string) {
  return renderWithProviders(<App />, { route: initialEntry })
}

describe('RouteGuard (issue #204)', () => {
  beforeEach(() => {
    mocks.getToken.mockReset()
    localStorage.clear()
  })

  it('TC-W178: 未登录访问受保护路由 /pipelines 跳 /login 且携带 redirect', async () => {
    mocks.getToken.mockReturnValue(null)
    renderApp('/pipelines')
    const login = await screen.findByTestId('login-page')
    expect(login.getAttribute('data-search')).toContain('redirect=%2Fpipelines')
    expect(screen.queryByTestId('pipelines-page')).not.toBeInTheDocument()
  })

  it('TC-W180: 根路径 / 重定向到 /dashboard', async () => {
    mocks.getToken.mockReturnValue(null)
    renderApp('/')
    expect(await screen.findByTestId('dashboard-page')).toBeInTheDocument()
  })

  it('TC-W181: dashboard 公开无需登录', async () => {
    mocks.getToken.mockReturnValue(null)
    renderApp('/dashboard')
    expect(await screen.findByTestId('dashboard-page')).toBeInTheDocument()
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
  })

  it('TC-W178b: 已登录访问 /pipelines 正常显示', async () => {
    mocks.getToken.mockReturnValue('valid-token')
    renderApp('/pipelines')
    expect(await screen.findByTestId('pipelines-page')).toBeInTheDocument()
    expect(screen.queryByTestId('login-page')).not.toBeInTheDocument()
  })

  it('显式资源路由：项目页/文件夹页匹配目录浏览页，流水线/文件详情匹配详情页', async () => {
    mocks.getToken.mockReturnValue('valid-token')
    const projectView = renderApp('/projects/demo')
    expect(await screen.findByTestId('pipelines-page')).toBeInTheDocument()
    projectView.unmount()

    const folderView = renderApp('/projects/demo/folders/ci/deep')
    expect(await screen.findByTestId('pipelines-page')).toBeInTheDocument()
    folderView.unmount()

    const detailView = renderApp('/projects/demo/pipelines/def-1')
    expect(await screen.findByTestId('pipeline-detail-page')).toBeInTheDocument()
    detailView.unmount()

    renderApp('/projects/demo/files/ci/broken.yaml')
    expect(await screen.findByTestId('pipeline-detail-page')).toBeInTheDocument()
  })

  it('旧 /pipelines/... 地址仍可访问，并重定向到新的资源路由', async () => {
    mocks.getToken.mockReturnValue('valid-token')
    const legacyProject = renderApp('/pipelines/demo')
    expect(await screen.findByTestId('pipelines-page')).toBeInTheDocument()
    legacyProject.unmount()

    const legacyFolder = renderApp('/pipelines/demo/folder/ci')
    expect(await screen.findByTestId('pipelines-page')).toBeInTheDocument()
    legacyFolder.unmount()

    const legacyDetail = renderApp('/pipelines/demo/def-1')
    expect(await screen.findByTestId('pipeline-detail-page')).toBeInTheDocument()
    legacyDetail.unmount()

    renderApp('/pipelines/demo/_file_/ci/broken.yaml')
    expect(await screen.findByTestId('pipeline-detail-page')).toBeInTheDocument()
  })

  it('已登录访问动态详情路由按真实路由表匹配，不再暴露 /e2e 测试路由', async () => {
    mocks.getToken.mockReturnValue('valid-token')
    renderApp('/projects/demo/pipelines/deploy')
    expect(await screen.findByTestId('pipeline-detail-page')).toBeInTheDocument()

    renderApp('/e2e/workflow-editor')
    // 旧 e2e 专用路由已移除：受保护路由守卫接管并跳登录（无 token 情况见下）；
    // 这里 token 有效但没有匹配 /e2e，React Router 回退到根布局，不渲染旧测试页
    expect(screen.queryByText('WorkflowEditor')).not.toBeInTheDocument()
  })
})
