import { describe, it, expect, vi, beforeEach } from 'vitest'
import { toast } from 'sonner'
import { renderWithProviders, screen, waitFor, userEvent } from '@/test/render'
import AgentFormModal from '../AgentFormModal'
import type { AgentWithConfig, ProjectResponse } from '@/types'

const mockCreate = vi.fn()
const mockUpdate = vi.fn()
const mockTry = vi.fn()

vi.mock('@/api/agents', () => ({
  useCreateAgent: () => ({ mutateAsync: mockCreate, isPending: false }),
  useUpdateAgent: () => ({ mutateAsync: mockUpdate, isPending: false }),
  useTryConnectAgent: () => ({ mutateAsync: mockTry, isPending: false }),
}))

vi.mock('@/api/credentials', () => ({
  useCredentials: () => ({
    data: [{ id: 'cred-1', name: '生产 SSH', username: 'deploy', has_password: true, type: 'ssh-username-password' }],
  }),
  useCreateCredential: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateCredential: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const projects: ProjectResponse[] = [
  { id: 'p1', name: '项目甲', workdir: '/srv/p1', registered_at: '', last_used_at: null, active: true },
]

const editAgent: AgentWithConfig = {
  agent_id: 'old-01',
  name: '旧名字',
  description: '原描述',
  type: 'ssh-username-password',
  host: '10.0.0.1',
  port: 22,
  source_file: 'agents/old-01.yaml',
  connected: false,
  project_id: 'p1',
  project_name: '项目甲',
  username: 'deploy',
  credential_id: 'cred-1',
  execution_agent: false,
  agent_auto_bootstrap: true,
  hostname: '',
  platform: '',
  system: '',
  arch: '',
  ip: '',
  agent_version: '',
  agent_pid: 0,
  connected_at: 0,
  last_heartbeat: 0,
  running_commands: 0,
  queued_commands: 0,
  max_parallel: 2,
  net_status: 'unknown',
  last_execution_time: 0,
}

describe('<AgentFormModal />', () => {
  beforeEach(() => {
    mockCreate.mockReset()
    mockUpdate.mockReset()
    mockTry.mockReset()
    // sonner 的 toast store 是模块级全局状态，跨用例清理避免同文案命中多个旧 toast
    toast.dismiss()
  })

  it('新增：提交项目/ID/host 等表单字段并关闭', async () => {
    mockCreate.mockResolvedValue({ agent_id: 'web-9' })
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(
      <AgentFormModal open agent={null} projects={projects} defaultProjectId="p1" onClose={onClose} />,
    )

    await user.type(screen.getByPlaceholderText('web-01'), 'web-9')
    await user.type(screen.getByPlaceholderText('10.0.0.1'), '10.1.1.1')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        project_id: 'p1',
        id: 'web-9',
        host: '10.1.1.1',
        port: 22,
        execution_agent: true,
      }),
    )
    expect(onClose).toHaveBeenCalled()
  })

  it('新增：非法 ID 阻止提交并提示规则', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <AgentFormModal open agent={null} projects={projects} defaultProjectId="p1" onClose={vi.fn()} />,
    )

    await user.type(screen.getByPlaceholderText('web-01'), '..bad')
    await user.type(screen.getByPlaceholderText('10.0.0.1'), '10.1.1.1')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() =>
      expect(screen.getByText(/只能包含字母、数字、下划线、点和短横线/)).toBeInTheDocument(),
    )
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('新增：空主机地址由 zod 阻止提交并提示', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <AgentFormModal open agent={null} projects={projects} defaultProjectId="p1" onClose={vi.fn()} />,
    )

    await user.type(screen.getByPlaceholderText('web-01'), 'web-9')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(screen.getByText('请输入主机 IP 或域名')).toBeInTheDocument())
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('新增：切换为非 SSH 类型后隐藏 SSH 字段，并按非 SSH 提交', async () => {
    mockCreate.mockResolvedValue({ agent_id: 'local-1' })
    const user = userEvent.setup()
    renderWithProviders(
      <AgentFormModal open agent={null} projects={projects} defaultProjectId="p1" onClose={vi.fn()} />,
    )

    await user.click(screen.getByRole('combobox', { name: '连接方式' }))
    await user.click(await screen.findByRole('option', { name: 'Local（本机）' }))
    expect(screen.queryByPlaceholderText('10.0.0.1')).not.toBeInTheDocument()

    await user.type(screen.getByPlaceholderText('web-01'), 'local-1')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate.mock.calls[0][0]).toMatchObject({
      id: 'local-1',
      type: 'local',
      host: '',
      username: '',
      credential_id: '',
    })
  })

  it('新增：ID 创建后不可编辑，编辑态回填且 ID 输入禁用', async () => {
    renderWithProviders(
      <AgentFormModal open agent={editAgent} projects={projects} onClose={vi.fn()} />,
    )

    expect(screen.getByDisplayValue('old-01')).toBeDisabled()
    expect(screen.getByDisplayValue('旧名字')).toBeInTheDocument()
    expect(screen.getByDisplayValue('10.0.0.1')).toBeInTheDocument()
  })

  it('编辑：只提交可改字段（不含 project_id/id）', async () => {
    mockUpdate.mockResolvedValue({})
    const user = userEvent.setup()
    renderWithProviders(
      <AgentFormModal open agent={editAgent} projects={projects} onClose={vi.fn()} />,
    )

    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    const call = mockUpdate.mock.calls[0][0]
    expect(call.projectId).toBe('p1')
    expect(call.agentId).toBe('old-01')
    expect(call.payload).not.toHaveProperty('project_id')
    expect(call.payload).not.toHaveProperty('id')
    expect(call.payload.execution_agent).toBe(false)
  })

  it('编辑：回填并提交 server_ws_host（远端不可达时指定回连地址）', async () => {
    mockUpdate.mockResolvedValue({})
    const user = userEvent.setup()
    renderWithProviders(
      <AgentFormModal
        open
        agent={{ ...editAgent, server_ws_host: 'vpn.example.com' }}
        projects={projects}
        onClose={vi.fn()}
      />,
    )

    const input = screen.getByPlaceholderText('203.0.113.9（留空自动探测）')
    expect(input).toHaveValue('vpn.example.com')

    await user.clear(input)
    await user.type(input, '203.0.113.9')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate.mock.calls[0][0].payload.server_ws_host).toBe('203.0.113.9')
  })

  it('编辑：测试连接成功给出结果反馈', async () => {
    mockTry.mockResolvedValue({ status: 'connected', latency_ms: 12, error: null })
    const user = userEvent.setup()
    renderWithProviders(
      <AgentFormModal open agent={editAgent} projects={projects} onClose={vi.fn()} />,
    )

    await user.click(screen.getByRole('button', { name: /测试连接/ }))
    await waitFor(() => expect(mockTry).toHaveBeenCalledWith('old-01'))
    expect(await screen.findByText('连接成功（12ms）')).toBeInTheDocument()
  })

  it('编辑：测试连接失败给出警告反馈', async () => {
    mockTry.mockResolvedValue({ status: 'failed', latency_ms: 0, error: 'auth failed' })
    const user = userEvent.setup()
    renderWithProviders(
      <AgentFormModal open agent={editAgent} projects={projects} onClose={vi.fn()} />,
    )

    await user.click(screen.getByRole('button', { name: /测试连接/ }))
    expect(await screen.findByText('连接失败：auth failed')).toBeInTheDocument()
  })

  it('新增：测试连接按钮禁用（需先保存）', () => {
    renderWithProviders(
      <AgentFormModal open agent={null} projects={projects} defaultProjectId="p1" onClose={vi.fn()} />,
    )
    expect(screen.getByRole('button', { name: /测试连接/ })).toBeDisabled()
  })

  it('编辑：凭据选择器展示已绑定凭据并可从表单内打开新建凭据', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <AgentFormModal open agent={editAgent} projects={projects} onClose={vi.fn()} />,
    )

    // 已绑定凭据在 Combobox 触发器上展示
    expect(screen.getByRole('combobox', { name: '凭据' })).toHaveTextContent(/cred-1/)
    await user.click(screen.getByRole('button', { name: /新建凭据/ }))
    expect(await screen.findByPlaceholderText('prod-ssh')).toBeInTheDocument()
  })

  it('编辑：保存失败时展示表单级错误并保留弹窗', async () => {
    mockUpdate.mockRejectedValue(new Error('写入 YAML 失败'))
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(
      <AgentFormModal open agent={editAgent} projects={projects} onClose={onClose} />,
    )

    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    expect((await screen.findAllByText('写入 YAML 失败')).length).toBeGreaterThan(0)
    expect(onClose).not.toHaveBeenCalled()
  })
})
