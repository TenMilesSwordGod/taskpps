/**
 * PluginListPage Bug #146 回归测试（v3 2026-12 迁移适配）
 *
 * 为什么改写：
 * - 页面迁移到 shadcn ToggleGroup/DataTable 后，用 renderWithProviders 替代 AntD App 包装；
 * - 保留原「类型筛选项展示中文标签 / 不暴露英文枚举 / 空态文案」断言；
 * - v4 (2026-12): 真实后端数据里执行器类型为 `executor`、触发器为 `TriggerPlugin`，
 *   服务端按 DB type 过滤不可靠，改为一次拉全量后在客户端按归一化类型过滤；
 *   原「带 type 重新请求」断言同步改为验证筛选后的真实行。
 * - v8 (2026-12): 类型筛选从 ToggleGroup(radio) 改为官方下划线 Tabs（role=tab），断言同步改 tab 角色。
 * - v10 (2026-12-18): 用户要求参考 Apple/Vercel/Linear 去 AI 感；类型筛选改回 Apple 胶囊分段
 *   （共享 SegmentedControl，内部官方 ToggleGroup single → role=radio），断言同步改 radio 角色。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, userEvent, waitFor } from '@/test/render'
import PluginListPage from './PluginListPage'

const mockUsePlugins = vi.fn()

vi.mock('@/api/plugins', () => ({
  usePlugins: (type?: string) => mockUsePlugins(type),
}))

vi.mock('@/api/client', () => ({
  default: { patch: vi.fn() },
}))

describe('Bug #146: PluginListPage TYPE_FILTER_OPTIONS i18n', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUsePlugins.mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    })
  })

  it('should render Chinese labels for type filter segmented options', () => {
    renderWithProviders(<PluginListPage />)

    expect(screen.getByText('全部')).toBeInTheDocument()
    expect(screen.getByText('触发器')).toBeInTheDocument()
    expect(screen.getByText('通知器')).toBeInTheDocument()
    expect(screen.getByText('执行器')).toBeInTheDocument()
  })

  it('should NOT render English type names in the segmented filter', () => {
    renderWithProviders(<PluginListPage />)

    expect(screen.queryByText('TriggerPlugin')).toBeNull()
    expect(screen.queryByText('NotifierPlugin')).toBeNull()
    expect(screen.queryByText('ExecutorPlugin')).toBeNull()
  })

  it('should show empty state when no plugins registered', () => {
    renderWithProviders(<PluginListPage />)

    expect(screen.getByText('暂无已注册插件')).toBeInTheDocument()
  })

  it('切换类型筛选后按归一化类型过滤真实插件（TriggerPlugin / executor）', async () => {
    const user = userEvent.setup()
    mockUsePlugins.mockReturnValue({
      data: [
        {
          id: '1', name: 'cron_trigger', type: 'TriggerPlugin', version: '1.0.0',
          enabled: false, status: 'db_only', help_msg: '', config: '{}',
          created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
        },
        {
          id: '2', name: 'echo', type: 'executor', version: '1.0.0',
          enabled: true, status: 'loaded', help_msg: '', config: '{}',
          created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
        },
      ],
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    })
    renderWithProviders(<PluginListPage />)
    expect(screen.getByText('cron_trigger')).toBeInTheDocument()
    expect(screen.getByText('echo')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: '触发器' }))
    await waitFor(() => {
      expect(screen.getByText('cron_trigger')).toBeInTheDocument()
      expect(screen.queryByText('echo')).not.toBeInTheDocument()
    })

    await user.click(screen.getByRole('radio', { name: '执行器' }))
    await waitFor(() => {
      expect(screen.getByText('echo')).toBeInTheDocument()
      expect(screen.queryByText('cron_trigger')).not.toBeInTheDocument()
    })

    // 切回「全部」时恢复全部插件
    await user.click(screen.getByRole('radio', { name: '全部' }))
    await waitFor(() => {
      expect(screen.getByText('echo')).toBeInTheDocument()
      expect(screen.getByText('cron_trigger')).toBeInTheDocument()
    })
  })
})
