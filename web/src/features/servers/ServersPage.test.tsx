import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, waitFor, fireEvent, userEvent } from '@/test/render'
import ServersPage from './ServersPage'
import type { AgentWithConfig } from '@/types'

/** Mock api/agents 的 useAgentsWithConfig hook */
const mockUseAgentsWithConfig = vi.fn()
const mockDeleteAgentMutate = vi.fn()
vi.mock('@/api/agents', () => ({
  useAgentsWithConfig: () => mockUseAgentsWithConfig(),
  useAgentHostInfo: () => ({ data: null, isLoading: false, isError: false, error: null, refetch: vi.fn(), isRefetching: false }),
  useDeployAgent: () => ({ mutate: vi.fn(), isPending: false, variables: null }),
  useUpdateDeployAgent: () => ({ mutate: vi.fn(), isPending: false, variables: null }),
  usePendingCommands: () => ({ data: [] }),
  useAgentStatus: () => ({ data: undefined, isLoading: false, isFetching: false, dataUpdatedAt: 0 }),
  // 管理端 hooks：ServersPage 始终渲染新增/编辑弹窗，需要这些导出存在
  useCreateAgent: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateAgent: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteAgent: () => ({ mutate: mockDeleteAgentMutate, mutateAsync: vi.fn(), isPending: false }),
  useTryConnectAgent: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

/** Mock 权限 hook：默认非管理员，管理员用例单独打开 */
const mockUseIsAdmin = vi.fn()
vi.mock('@/hooks/useIsAdmin', () => ({
  useIsAdmin: () => mockUseIsAdmin(),
}))

/** Mock 凭据 hooks（弹窗未打开时不发请求，这里只保证导出存在） */
vi.mock('@/api/credentials', () => ({
  useCredentials: () => ({ data: [], isLoading: false, isError: false, error: null }),
  useCreateCredential: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateCredential: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteCredential: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

/** Mock api/client */
vi.mock('@/api/client', () => ({
  default: { post: vi.fn(async () => ({ data: { results: [] } })) },
}))

/** Mock api/projects 的 useProjects hook（空配置引导需要展示项目的 agents 目录） */
const mockUseProjects = vi.fn()
vi.mock('@/api/projects', () => ({
  useProjects: () => mockUseProjects(),
}))

/** 构造测试用 agent 数据 */
function makeAgent(overrides: Partial<AgentWithConfig> = {}): AgentWithConfig {
  return {
    agent_id: 'agent-1',
    name: 'Test Agent',
    type: 'ssh-linux',
    host: '10.0.0.1',
    port: 22,
    source_file: 'test.yaml',
    connected: true,
    project_id: '',
    project_name: '',
    hostname: 'test-host',
    platform: 'linux',
    system: 'Ubuntu 22.04',
    arch: 'x86_64',
    ip: '10.0.0.1',
    agent_version: '1.0.0',
    agent_pid: 1234,
    connected_at: 1700000000,
    last_heartbeat: 1700000000,
    running_commands: 0,
    net_status: 'reachable',
    queue_timeout: 21600,
    offline_timeout: 300,
    default_timeout: 3600,
    queue_timeout_overridden: false,
    offline_timeout_overridden: false,
    default_timeout_overridden: false,
    ...overrides,
  }
}

describe('<ServersPage />', () => {
  beforeEach(() => {
    mockUseAgentsWithConfig.mockReset()
    mockUseProjects.mockReset()
    mockUseIsAdmin.mockReset()
    mockDeleteAgentMutate.mockReset()
    // 默认非管理员：保持原有用例的界面（不出现写入口）
    mockUseIsAdmin.mockReturnValue(false)
    // 默认：无已注册项目（多数用例走通用引导文案）
    mockUseProjects.mockReturnValue({ data: [], isLoading: false })
  })

  it('正常渲染 agent 列表', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({ agent_id: 'a1', system: 'Ubuntu' })],
      isLoading: false,
      refetch: vi.fn(),
      isFetching: false,
      error: null,
      dataUpdatedAt: Date.now() - 2000,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => {
      expect(screen.getByText('服务器列表')).toBeInTheDocument()
    })
    // 顶部展示"更新于 X秒前"
    expect(screen.getByText(/^更新于 \d+秒前$/)).toBeInTheDocument()
  })

  it('P0-9 回归：system/arch/hostname 为 null 时过滤不崩溃', async () => {
    // 模拟离线 agent 配置（yaml 中只配了 type，未连过，所有字段为 null/undefined）
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({ agent_id: 'offline-1', system: '', arch: '', hostname: '', ip: '' })],
      isLoading: false,
      refetch: vi.fn(),
      isFetching: false,
      error: null,
    })
    // 渲染不应抛错
    expect(() => renderWithProviders(<ServersPage />)).not.toThrow()
    await waitFor(() => {
      expect(screen.getByText('服务器列表')).toBeInTheDocument()
    })
  })

  it('P0-9 回归：所有字段为 undefined 时过滤不崩溃', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({
        agent_id: 'bare',
        system: undefined as unknown as string,
        arch: undefined as unknown as string,
        hostname: undefined as unknown as string,
        ip: undefined as unknown as string,
        host: undefined as unknown as string,
        name: undefined as unknown as string,
        type: undefined as unknown as string,
      })],
      isLoading: false,
      refetch: vi.fn(),
      isFetching: false,
      error: null,
    })
    expect(() => renderWithProviders(<ServersPage />)).not.toThrow()
    await waitFor(() => {
      expect(screen.getByText('服务器列表')).toBeInTheDocument()
    })
  })

  // ─── P0-9 边界条件：逐字段隔离 null ───

  it('仅 system 为 null — 其他字段有效时搜索不崩溃', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({
        agent_id: 'srv-1',
        system: undefined as unknown as string,
        arch: 'arm64',
        hostname: 'myhost',
        ip: '10.0.0.5',
        name: 'My Server',
        type: 'ssh-linux',
      })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    // 搜索 arm 不应崩溃
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'arm' } })
    await waitFor(() => expect(input.value).toBe('arm'))
  })

  it('仅 arch 为 null — 搜索其他字段不崩溃', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({
        agent_id: 'srv-2',
        arch: undefined as unknown as string,
        system: 'Debian 12',
        hostname: 'debian-box',
      })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'debian' } })
    await waitFor(() => expect(input.value).toBe('debian'))
  })

  it('仅 ip 为 null — 搜索 host 不崩溃', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({
        agent_id: 'srv-3',
        ip: undefined as unknown as string,
        host: '192.168.1.100',
      })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: '192' } })
    await waitFor(() => expect(input.value).toBe('192'))
  })

  it('仅 hostname 为 null — 搜索 agent_id 不崩溃', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({
        agent_id: 'edge-node-7',
        hostname: undefined as unknown as string,
      })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'edge' } })
    await waitFor(() => expect(input.value).toBe('edge'))
  })

  it('仅 name 为 null — 搜索 agent_id 不崩溃', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({
        agent_id: 'prod-db-1',
        name: undefined as unknown as string,
      })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'prod' } })
    await waitFor(() => expect(input.value).toBe('prod'))
  })

  it('仅 type 为 null — 搜索其他字段不崩溃', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({
        agent_id: 'local-1',
        type: undefined as unknown as string,
        system: 'macOS 14',
      })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'macos' } })
    await waitFor(() => expect(input.value).toBe('macos'))
  })

  // ─── P0-9 边界条件：特殊值 ───

  it('IPv6 地址 — 搜索不崩溃', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({
        agent_id: 'ip6-node',
        ip: 'fe80::1',
        host: '::1',
        system: undefined as unknown as string,
      })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'fe80' } })
    await waitFor(() => expect(input.value).toBe('fe80'))
  })

  it('agent_id 含正则特殊字符（. * + $）— 不崩溃', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({
        agent_id: 'node.test+prod$',
        system: undefined as unknown as string,
      })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    // 搜索含特殊字符的子串
    fireEvent.change(input, { target: { value: '+prod$' } })
    await waitFor(() => expect(input.value).toBe('+prod$'))
  })

  it('中文名称 — 搜索不崩溃（toLowerCase 对中文为 no-op）', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({
        agent_id: 'cn-srv',
        name: '生产数据库服务器',
        system: undefined as unknown as string,
        arch: undefined as unknown as string,
      })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: '数据库' } })
    await waitFor(() => expect(input.value).toBe('数据库'))
  })

  it('混合 null + 有效值：搜索有效值能命中，null 字段不崩溃', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [
        makeAgent({ agent_id: 'healthy', system: 'Ubuntu', name: 'Healthy Node' }),
        makeAgent({ agent_id: 'partial', system: undefined as unknown as string, name: 'Partial Node' }),
      ],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    // 搜索 'partial' 时，healthy 的 system 有效，partial 的 system 为 null — 都不能崩溃
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'partial' } })
    await waitFor(() => expect(input.value).toBe('partial'))
  })

  it('大小写不敏感：搜索 "ubuntu" 应能匹配 "Ubuntu"', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({ agent_id: 'case-test', system: 'Ubuntu', name: 'Case Test' })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    // 搜索小写 "ubuntu" — 应匹配 system 大写 "Ubuntu"
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'ubuntu' } })
    await waitFor(() => expect(input.value).toBe('ubuntu'))
    // agent 卡片仍应可见（未崩溃）
    expect(screen.getByText('Case Test')).toBeInTheDocument()
  })

  it('搜索无匹配结果时不崩溃（空列表 + null 字段）', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({ agent_id: 'orphan', system: undefined as unknown as string, name: undefined as unknown as string })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'zzz_nonexistent' } })
    await waitFor(() => {
      expect(screen.getByText('无匹配的服务器')).toBeInTheDocument()
    })
  })

  // ─── 新功能：项目分组 ───

  it('按项目分组：默认项目 + 命名项目分别展示', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [
        makeAgent({ agent_id: 'a-default', project_id: '', project_name: '' }),
        makeAgent({ agent_id: 'a-prod', project_id: 'prod', project_name: '生产环境' }),
        makeAgent({ agent_id: 'a-prod-2', project_id: 'prod', project_name: '生产环境' }),
      ],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    // 默认项目组
    expect(screen.getByText('默认项目')).toBeInTheDocument()
    // 命名项目组
    expect(screen.getByText('生产环境')).toBeInTheDocument()
  })

  it('项目分组头显示该组在线/离线计数', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [
        makeAgent({ agent_id: 'online-1', project_id: 'prod', project_name: '生产', connected: true }),
        makeAgent({ agent_id: 'offline-1', project_id: 'prod', project_name: '生产', connected: false }),
      ],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('生产')).toBeInTheDocument())
    // 2 台 + 1 在线 + 1 离线
    expect(screen.getByText('2 台')).toBeInTheDocument()
    expect(screen.getByText('1 在线')).toBeInTheDocument()
    expect(screen.getByText('1 离线')).toBeInTheDocument()
  })

  // ─── 新功能：状态过滤 ───

  it('状态过滤：选择"在线"仅展示在线 agent', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [
        makeAgent({ agent_id: 'online-x', name: 'OnlineNode', connected: true }),
        makeAgent({ agent_id: 'offline-x', name: 'OfflineNode', connected: false }),
      ],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    // 初始两个都可见
    expect(screen.getByText('OnlineNode')).toBeInTheDocument()
    expect(screen.getByText('OfflineNode')).toBeInTheDocument()
    // 点击"在线"（Radix ToggleGroup single 项 role=radio）
    fireEvent.click(screen.getByRole('radio', { name: '在线' }))
    await waitFor(() => {
      expect(screen.getByText('OnlineNode')).toBeInTheDocument()
      expect(screen.queryByText('OfflineNode')).not.toBeInTheDocument()
    })
  })

  it('状态过滤：选择"离线"仅展示离线 agent', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [
        makeAgent({ agent_id: 'online-y', name: 'OnlineY', connected: true }),
        makeAgent({ agent_id: 'offline-y', name: 'OfflineY', connected: false }),
      ],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('radio', { name: '离线' }))
    await waitFor(() => {
      expect(screen.queryByText('OnlineY')).not.toBeInTheDocument()
      expect(screen.getByText('OfflineY')).toBeInTheDocument()
    })
  })

  // ─── 新功能：项目折叠 ───

  it('点击项目分组头可折叠/展开卡片', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [
        makeAgent({ agent_id: 'fold-1', name: 'FoldableNode', project_id: 'prod', project_name: '生产' }),
      ],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('生产')).toBeInTheDocument())
    // 初始展开
    expect(screen.getByText('FoldableNode')).toBeInTheDocument()
    // 点击分组头折叠
    fireEvent.click(screen.getByText('生产'))
    await waitFor(() => {
      expect(screen.queryByText('FoldableNode')).not.toBeInTheDocument()
    })
    // 再次点击展开
    fireEvent.click(screen.getByText('生产'))
    await waitFor(() => {
      expect(screen.getByText('FoldableNode')).toBeInTheDocument()
    })
  })

  // ─── 空配置 / 请求失败：区分真实原因，不再展示猜测性诊断面板 ───

  it('API 成功返回空数组：展示配置引导，不展示猜测性"可能原因"与手动检测按钮', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [], isLoading: false, refetch: vi.fn(), isFetching: false, error: null, dataUpdatedAt: Date.now(),
    })
    mockUseProjects.mockReturnValue({ data: [], isLoading: false })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('暂无 agent 配置')).toBeInTheDocument())
    // 明确说明配置位置（agents/*.yaml）
    expect(screen.getByText('agents/*.yaml')).toBeInTheDocument()
    // 旧的猜测性诊断 UI 必须消失
    expect(screen.queryByText('诊断信息')).not.toBeInTheDocument()
    expect(screen.queryByText('可能原因：')).not.toBeInTheDocument()
    expect(screen.queryByText('检测 API 响应')).not.toBeInTheDocument()
  })

  it('已注册项目但无 agent 配置：列出各项目 workdir 下的 agents 目录', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [], isLoading: false, refetch: vi.fn(), isFetching: false, error: null, dataUpdatedAt: Date.now(),
    })
    mockUseProjects.mockReturnValue({
      data: [
        { id: 'p1', name: '项目甲', workdir: '/srv/proj-a', registered_at: '', last_used_at: null, active: true },
        { id: 'p2', name: '', workdir: '/srv/proj-b', registered_at: '', last_used_at: null, active: true },
      ],
      isLoading: false,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('/srv/proj-a/agents')).toBeInTheDocument())
    expect(screen.getByText('/srv/proj-b/agents')).toBeInTheDocument()
    // name 为空时回退展示项目 id
    expect(screen.getByText('p2')).toBeInTheDocument()
  })

  it('项目列表获取失败：明确提示失败，不谎称"未注册项目"', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [], isLoading: false, refetch: vi.fn(), isFetching: false, error: null, dataUpdatedAt: Date.now(),
    })
    mockUseProjects.mockReturnValue({ data: undefined, isLoading: false, isError: true })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText(/项目列表获取失败/)).toBeInTheDocument())
    expect(screen.queryByText(/当前未注册项目/)).not.toBeInTheDocument()
  })

  it('请求失败：展示真实错误与重试按钮，不展示猜测性原因', async () => {
    const refetch = vi.fn()
    mockUseAgentsWithConfig.mockReturnValue({
      data: [], isLoading: false, refetch, isFetching: false,
      error: new Error('Request failed with status code 404'), dataUpdatedAt: 0,
    })
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('无法获取服务器列表')).toBeInTheDocument())
    expect(screen.getByText(/Request failed with status code 404/)).toBeInTheDocument()
    expect(screen.queryByText('可能原因：')).not.toBeInTheDocument()
    expect(screen.queryByText('检测 API 响应')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
    expect(refetch).toHaveBeenCalled()
  })

  // ─── 权限：管理端写入口仅管理员可见 ───

  it('非管理员：不展示新增服务器/凭据管理与卡片编辑删除入口', async () => {
    mockUseIsAdmin.mockReturnValue(false)
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({ agent_id: 'plain-1' })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    const user = userEvent.setup()
    renderWithProviders(<ServersPage />)
    await waitFor(() => expect(screen.getByText('服务器列表')).toBeInTheDocument())
    expect(screen.queryByText('新增服务器')).not.toBeInTheDocument()
    expect(screen.queryByText('凭据管理')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('编辑服务器配置')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('删除服务器配置')).not.toBeInTheDocument()
    // v8 (2026-12): 卡片菜单对非管理员只保留部署/更新类动作，不出现编辑/删除项
    await user.click(screen.getByRole('button', { name: /服务器操作/ }))
    expect(await screen.findByRole('menuitem', { name: '更新部署（重新上传二进制并重启）' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: '编辑服务器配置' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: '删除服务器配置' })).not.toBeInTheDocument()
  })

  it('管理员：卡片展示编辑/删除入口', async () => {
    mockUseIsAdmin.mockReturnValue(true)
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({ agent_id: 'adm-1', project_id: 'p1', project_name: '项目甲' })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    const user = userEvent.setup()
    renderWithProviders(<ServersPage />)
    // v8 (2026-12): 低频管理动作收进卡片 CardAction 的官方 DropdownMenu
    await user.click(await screen.findByRole('button', { name: /服务器操作/ }))
    expect(await screen.findByRole('menuitem', { name: '编辑服务器配置' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: '删除服务器配置' })).toBeInTheDocument()
  })

  it('客户端设置弹窗：列表刷新后重新打开展示最新值（不留旧快照）', async () => {
    mockUseIsAdmin.mockReturnValue(true)
    const base = { isLoading: false, refetch: vi.fn(), isFetching: false, error: null }
    mockUseAgentsWithConfig.mockReturnValue({
      ...base,
      data: [makeAgent({ agent_id: 'env-live', project_id: 'p1', shell: '/bin/bash', env: { A: '1' } })],
    })
    const { rerender } = renderWithProviders(<ServersPage />)

    fireEvent.click(await screen.findByRole('button', { name: '客户端设置' }))
    await waitFor(() => expect(screen.getByDisplayValue('/bin/bash')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }))
    await waitFor(() => expect(screen.queryByDisplayValue('/bin/bash')).not.toBeInTheDocument())

    // 模拟保存后后台刷新拿到新值（弹窗此前存的是旧快照）
    mockUseAgentsWithConfig.mockReturnValue({
      ...base,
      data: [makeAgent({ agent_id: 'env-live', project_id: 'p1', shell: '/bin/zsh', env: { A: '2' } })],
    })
    rerender(<ServersPage />)

    fireEvent.click(screen.getByRole('button', { name: '客户端设置' }))
    await waitFor(() => expect(screen.getByDisplayValue('/bin/zsh')).toBeInTheDocument())
  })

  it('非管理员也能保存客户端执行设置（登录用户均可编辑）', async () => {
    mockUseIsAdmin.mockReturnValue(false)
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({ agent_id: 'plain-edit', project_id: 'p1', project_name: '项目甲' })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)

    fireEvent.click(await screen.findByRole('button', { name: '客户端设置' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /保\s*存/ })).toBeInTheDocument())
  })

  it('管理员：点击新增服务器打开表单弹窗', async () => {
    mockUseIsAdmin.mockReturnValue(true)
    mockUseAgentsWithConfig.mockReturnValue({
      data: [], isLoading: false, refetch: vi.fn(), isFetching: false, error: null, dataUpdatedAt: Date.now(),
    })
    mockUseProjects.mockReturnValue({
      data: [
        { id: 'p1', name: '项目甲', workdir: '/srv/p1', registered_at: '', last_used_at: null, active: true },
      ],
      isLoading: false,
    })
    renderWithProviders(<ServersPage />)
    // 工具栏与空态引导各有一个入口，点第一个即可
    const addButtons = await screen.findAllByRole('button', { name: /新增服务器/ })
    fireEvent.click(addButtons[0])
    await waitFor(() => expect(screen.getByText('服务器 ID')).toBeInTheDocument())
  })

  it('管理员：删除服务器需二次确认，成功/失败由页面 toast 提示', async () => {
    mockUseIsAdmin.mockReturnValue(true)
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({ agent_id: 'del-1', project_id: 'p1', project_name: '项目甲' })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    const user = userEvent.setup()
    mockDeleteAgentMutate.mockImplementationOnce((_vars: unknown, opts?: { onSuccess?: () => void }) => {
      opts?.onSuccess?.()
    })
    renderWithProviders(<ServersPage />)

    await user.click(await screen.findByRole('button', { name: /服务器操作/ }))
    await user.click(await screen.findByRole('menuitem', { name: '删除服务器配置' }))
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '删除' }))

    await waitFor(() =>
      expect(mockDeleteAgentMutate).toHaveBeenCalledWith(
        { projectId: 'p1', agentId: 'del-1' },
        expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
      ),
    )
    expect(await screen.findByText('服务器 del-1 已删除')).toBeInTheDocument()

    mockDeleteAgentMutate.mockImplementationOnce((_vars: unknown, opts?: { onError?: (e: Error) => void }) => {
      opts?.onError?.(new Error('被流水线引用，无法删除'))
    })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /服务器操作/ }))
    await user.click(await screen.findByRole('menuitem', { name: '删除服务器配置' }))
    await user.click(await screen.findByRole('button', { name: '删除' }))
    expect(await screen.findByText('被流水线引用，无法删除')).toBeInTheDocument()
  })

  it('搜索支持清除按钮，清除后恢复展示全部卡片', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [
        makeAgent({ agent_id: 'a1', name: 'Alpha' }),
        makeAgent({ agent_id: 'b1', name: 'Beta' }),
      ],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)

    const input = screen.getByPlaceholderText(/搜索/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Alpha' } })
    await waitFor(() => {
      expect(screen.getByText('Alpha')).toBeInTheDocument()
      expect(screen.queryByText('Beta')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '清除搜索' }))
    await waitFor(() => {
      expect(input.value).toBe('')
      expect(screen.getByText('Beta')).toBeInTheDocument()
    })
  })

  it('无匹配结果时提供清除筛选操作', async () => {
    mockUseAgentsWithConfig.mockReturnValue({
      data: [makeAgent({ agent_id: 'only-online', name: 'OnlyOnline', connected: true })],
      isLoading: false, refetch: vi.fn(), isFetching: false, error: null,
    })
    renderWithProviders(<ServersPage />)

    fireEvent.click(screen.getByRole('radio', { name: '离线' }))
    expect(await screen.findByText('无匹配的服务器')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '清除筛选' }))
    await waitFor(() => expect(screen.getByText('OnlyOnline')).toBeInTheDocument())
    expect(screen.getByRole('radio', { name: '全部' })).toHaveAttribute('aria-checked', 'true')
  })
})
