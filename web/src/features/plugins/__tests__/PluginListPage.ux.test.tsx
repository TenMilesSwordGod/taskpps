/**
 * PluginListPage UX 补测（2026-09，QA 审计）。
 *
 * 覆盖维度：错误态 / 操作反馈 / 提交防重 / 无障碍 / 加载态。
 * 背景：功能用例（PluginListPage.issue148 / bug146）已覆盖列表与过滤，
 * 但「请求失败伪装空态」「开关静默失败」「无防重复」「图标按钮无可访问名称」
 * 四个体验缺口零覆盖，故新增本文件。
 *
 * 注意：文件内 `it.fails` 标记的是审计确认的已知 UX 缺陷（缺陷清单见
 * .debug/qa-audit/report-web-ux-gaps.md），修复后 vitest 会报 "unexpected pass"，
 * 届时把 it.fails 改回 it 即可。
 * v2 (2026-09, issue #214): 缺陷已修复，全部用例已转为常规断言（it）。
 * v3 (2026-12): 迁移到 shadcn/DataTable 后改用 renderWithProviders；
 *   加载态断言从 .ant-spin 改为 shadcn Skeleton（data-slot="skeleton"），
 *   开关反馈 toast 改由 sonner Toaster 承载（renderWithProviders 已内置）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, waitFor, userEvent } from '@/test/render'
import PluginListPage from '../PluginListPage'
import type { PluginResponse } from '@/types'

const mockUsePlugins = vi.fn()
const mockRefetch = vi.fn()
vi.mock('@/api/plugins', () => ({
  usePlugins: () => mockUsePlugins(),
}))

const mockPatch = vi.fn()
vi.mock('@/api/client', () => ({
  default: {
    patch: (...args: unknown[]) => mockPatch(...args),
    get: vi.fn(),
  },
}))

vi.mock('../PluginDetailModal', () => ({
  default: () => null,
}))

function makePlugin(overrides: Partial<PluginResponse> = {}): PluginResponse {
  return {
    id: '1',
    name: 'cron-trigger',
    type: 'TriggerPlugin',
    version: '1.0.0',
    enabled: true,
    status: 'loaded',
    help_msg: '',
    config: '{}',
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
    ...overrides,
  }
}

beforeEach(() => {
  mockUsePlugins.mockReset()
  mockPatch.mockReset()
  mockRefetch.mockReset()
})

describe('<PluginListPage /> UX-加载态', () => {
  it('UX-插件加载中展示 loading（不显示空态）', () => {
    mockUsePlugins.mockReturnValue({ data: undefined, isLoading: true, isFetching: true, refetch: mockRefetch })
    const { container } = renderWithProviders(<PluginListPage />)
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull()
    expect(screen.queryByText('暂无已注册插件')).not.toBeInTheDocument()
  })
})

describe('<PluginListPage /> UX-错误态', () => {
  it('UX-插件接口失败时展示错误提示与重试，而不是「暂无已注册插件」', async () => {
    mockUsePlugins.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      error: new Error('500 Internal Server Error'),
      refetch: mockRefetch,
    })
    renderWithProviders(<PluginListPage />)

    expect(await screen.findByText(/加载失败|无法获取|请求失败/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /重\s*试/ })).toBeInTheDocument()
    expect(screen.queryByText('暂无已注册插件')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
    expect(mockRefetch).toHaveBeenCalledTimes(1)
  })
})

describe('<PluginListPage /> UX-开关反馈与防重', () => {
  it('UX-插件启用开关成功后给出可见反馈', async () => {
    mockUsePlugins.mockReturnValue({ data: [makePlugin()], isLoading: false, isFetching: false, refetch: mockRefetch })
    mockPatch.mockResolvedValue({ data: {} })
    renderWithProviders(<PluginListPage />)

    await userEvent.click(screen.getByRole('switch'))
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/api/plugins/cron-trigger/toggle'))
    // v4 (2026-12): 页脚统计也包含「已启用 N 个」，断言收敛到切换成功的 toast 文案
    expect(await screen.findByText('插件「cron-trigger」已停用')).toBeInTheDocument()
  })

  it('UX-插件启用开关失败时提示错误，而不是仅 console.error', async () => {
    mockUsePlugins.mockReturnValue({ data: [makePlugin()], isLoading: false, isFetching: false, refetch: mockRefetch })
    mockPatch.mockRejectedValue(new Error('403 Forbidden'))
    renderWithProviders(<PluginListPage />)

    await userEvent.click(screen.getByRole('switch'))
    expect(await screen.findByText(/切换失败|操作失败|403/)).toBeInTheDocument()
  })

  it('UX-插件开关请求进行中禁止重复提交（双击只发一次 PATCH）', async () => {
    mockUsePlugins.mockReturnValue({ data: [makePlugin()], isLoading: false, isFetching: false, refetch: mockRefetch })
    // 永不 resolve：模拟慢请求
    mockPatch.mockReturnValue(new Promise(() => {}))
    renderWithProviders(<PluginListPage />)

    const switchEl = screen.getByRole('switch')
    await userEvent.click(switchEl)
    await userEvent.click(switchEl)

    expect(mockPatch).toHaveBeenCalledTimes(1)
    expect(switchEl).toBeDisabled()
  })
})

describe('<PluginListPage /> UX-无障碍', () => {
  it('UX-「查看详情」仅图标按钮具有可访问名称', () => {
    mockUsePlugins.mockReturnValue({ data: [makePlugin()], isLoading: false, isFetching: false, refetch: mockRefetch })
    renderWithProviders(<PluginListPage />)

    expect(screen.getByRole('button', { name: '查看详情' })).toBeInTheDocument()
  })
})
