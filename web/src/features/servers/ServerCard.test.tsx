import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, fireEvent, waitFor, act, userEvent } from '@/test/render'
import ServerCard from './ServerCard'
import type { AgentWithConfig, PendingCommandItem } from '@/types'

/** Mock api/agents 的 hooks */
const mockUsePendingCommands = vi.fn()
const mockUseDeployAgent = vi.fn()
const mockUseUpdateDeployAgent = vi.fn()
const mockUseAgentStatus = vi.fn()

vi.mock('@/api/agents', () => ({
  useDeployAgent: () => mockUseDeployAgent(),
  useUpdateDeployAgent: () => mockUseUpdateDeployAgent(),
  usePendingCommands: (agentId: string | undefined, enabled: boolean) => mockUsePendingCommands(agentId, enabled),
  useAgentStatus: (agentId: string | undefined) => mockUseAgentStatus(agentId),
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
    queued_commands: 0,
    max_parallel: 4,
    net_status: 'reachable',
    last_execution_time: 0,
    queue_timeout: 21600,
    queue_timeout_overridden: false,
    ...overrides,
  }
}

describe('<ServerCard />', () => {
  beforeEach(() => {
    mockUsePendingCommands.mockReturnValue({ data: [] })
    mockUseDeployAgent.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      variables: null,
    })
    mockUseUpdateDeployAgent.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      variables: null,
    })
    // 默认：每卡实时状态尚未返回（syncing 态），回退到列表快照字段
    mockUseAgentStatus.mockReturnValue({
      data: undefined,
      isLoading: false,
      isFetching: false,
      dataUpdatedAt: 0,
    })
  })

  it('显示运行中、等待中数量和最大并发', () => {
    renderWithProviders(
      <ServerCard agent={makeAgent({ running_commands: 2, queued_commands: 3, max_parallel: 4 })} />,
    )
    expect(screen.getByText('运行中 2 / 等待中 3 / 并发 4')).toBeInTheDocument()
  })

  it('max_parallel 缺失时默认显示为 1', () => {
    renderWithProviders(
      <ServerCard
        agent={makeAgent({ running_commands: 0, queued_commands: 0, max_parallel: undefined as unknown as number })}
      />,
    )
    expect(screen.getByText('运行中 0 / 等待中 0 / 并发 1')).toBeInTheDocument()
  })

  it('信息区展示执行 shell 与环境变量数量', () => {
    renderWithProviders(
      <ServerCard agent={makeAgent({ shell: '/bin/zsh', env: { A: '1', B: '2' } })} />,
    )
    expect(screen.getByText('/bin/zsh')).toBeInTheDocument()
    expect(screen.getByText(/ENV 2/)).toBeInTheDocument()
  })

  it('未配置执行环境时展示默认提示', () => {
    renderWithProviders(<ServerCard agent={makeAgent({ shell: '', env: {} })} />)
    expect(screen.getByText('默认 shell')).toBeInTheDocument()
    expect(screen.getByText(/ENV 0/)).toBeInTheDocument()
  })

  it('已配置客户端排队等待超时时在信息区展示', () => {
    renderWithProviders(
      <ServerCard agent={makeAgent({ shell: '/bin/zsh', queue_timeout: 7200 })} />,
    )
    expect(screen.getByText('排队 2h 0m')).toBeInTheDocument()
  })

  it('未单独配置时信息区展示全局默认排队超时', () => {
    renderWithProviders(
      <ServerCard agent={makeAgent({ queue_timeout: 21600, queue_timeout_overridden: false })} />,
    )
    expect(screen.getByText('排队 6h 0m')).toBeInTheDocument()
  })

  it('点击客户端设置按钮回调 onShowExecEnv', async () => {
    const onShowExecEnv = vi.fn()
    renderWithProviders(
      <ServerCard agent={makeAgent()} onShowExecEnv={onShowExecEnv} />,
    )
    fireEvent.click(screen.getByRole('button', { name: '客户端设置' }))
    expect(onShowExecEnv).toHaveBeenCalledTimes(1)
  })

  // v10 (2026-12-18): 行内「主机详情」「Web REPL」改为安静图标/胶囊后仍保留可访问名称与回调；
  // e2e 依赖 getByRole('button', { name: '主机详情' | /Web REPL/ })，这里用单测固定语义。
  it('点击主机详情与 Web REPL 分别回调 onShowDetail / onShowRepl', () => {
    const onShowDetail = vi.fn()
    const onShowRepl = vi.fn()
    renderWithProviders(
      <ServerCard
        agent={makeAgent({ connected: true })}
        onShowDetail={onShowDetail}
        onShowRepl={onShowRepl}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '主机详情' }))
    expect(onShowDetail).toHaveBeenCalledTimes(1)
    const repl = screen.getByRole('button', { name: 'Web REPL' })
    expect(repl).toBeEnabled()
    fireEvent.click(repl)
    expect(onShowRepl).toHaveBeenCalledTimes(1)
  })

  it('离线服务器保留 Web REPL 禁用态与未连接/网络状态文案', () => {
    renderWithProviders(
      <ServerCard
        agent={makeAgent({ connected: false, net_status: 'unreachable' })}
        onShowRepl={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Web REPL' })).toBeDisabled()
    expect(screen.getByText('离线')).toBeInTheDocument()
    expect(screen.getByText('未连接')).toBeInTheDocument()
    expect(screen.getByText('网络不可达')).toBeInTheDocument()
  })

  // v8 (2026-12): 管理/部署动作收进 CardAction 菜单后，无任何可用动作时不渲染空触发器
  it('在线本地节点且非管理员时不渲染空操作菜单', () => {
    renderWithProviders(<ServerCard agent={makeAgent({ type: 'local' })} />)
    expect(screen.queryByRole('button', { name: '服务器操作 Test Agent' })).not.toBeInTheDocument()
  })

  it('点击信息区的执行环境行也能打开客户端设置', async () => {
    const onShowExecEnv = vi.fn()
    renderWithProviders(
      <ServerCard
        agent={makeAgent({ shell: '/bin/zsh', env: { A: '1' } })}
        onShowExecEnv={onShowExecEnv}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '编辑客户端设置' }))
    expect(onShowExecEnv).toHaveBeenCalledTimes(1)
  })

  it('无运行/等待命令时状态不可点击且不会弹出空队列', async () => {
    renderWithProviders(<ServerCard agent={makeAgent({ running_commands: 0, queued_commands: 0 })} />)
    const status = screen.getByText('运行中 0 / 等待中 0 / 并发 4')
    expect(status).toHaveAttribute('tabIndex', '-1')
    fireEvent.click(status)
    await waitFor(() => {
      expect(screen.queryByText('暂无运行中或等待中命令')).not.toBeInTheDocument()
    })
  })

  it('点击运行中状态展示按顺序编号的任务队列', async () => {
    const pending: PendingCommandItem[] = [
      {
        command_id: 'cmd-1',
        command: 'echo first',
        cwd: '/tmp',
        timeout: 60,
        run_id: 'run-abc',
        task_name: 'task-first',
        started_at: 1700000001,
        duration_s: 10,
        status: 'running',
      },
      {
        command_id: 'cmd-2',
        command: 'echo second',
        cwd: '/tmp',
        timeout: 60,
        run_id: 'run-def',
        task_name: 'task-second',
        started_at: 1700000002,
        duration_s: 5,
        status: 'running',
      },
    ]
    mockUsePendingCommands.mockReturnValue({ data: pending })

    renderWithProviders(<ServerCard agent={makeAgent({ running_commands: 2 })} />)
    fireEvent.click(screen.getByText('运行中 2 / 等待中 0 / 并发 4'))

    await waitFor(() => {
      expect(screen.getByText('执行队列（运行中 2 + 等待中 0 / 最大并发 4）')).toBeInTheDocument()
    })

    // 队列按传入顺序展示编号
    const first = screen.getByText('task-first')
    const second = screen.getByText('task-second')
    expect(first).toBeInTheDocument()
    expect(second).toBeInTheDocument()
    expect(first.previousElementSibling?.textContent).toBe('1')
    expect(second.previousElementSibling?.textContent).toBe('2')
  })

  it('队列中同时显示运行中和等待中任务分组', async () => {
    const pending: PendingCommandItem[] = [
      {
        command_id: 'cmd-running',
        command: 'echo running',
        cwd: '/tmp',
        timeout: 60,
        run_id: 'run-abc',
        task_name: 'task-running',
        started_at: 1700000001,
        duration_s: 10,
        status: 'running',
      },
      {
        command_id: 'cmd-queued',
        command: 'echo queued',
        cwd: '/tmp',
        timeout: 60,
        run_id: 'run-def',
        task_name: 'task-queued',
        started_at: 0,
        duration_s: 0,
        status: 'queued',
      },
    ]
    mockUsePendingCommands.mockReturnValue({ data: pending })

    renderWithProviders(
      <ServerCard agent={makeAgent({ running_commands: 1, queued_commands: 1 })} />,
    )
    fireEvent.click(screen.getByText('运行中 1 / 等待中 1 / 并发 4'))

    await waitFor(() => {
      expect(screen.getByText('执行队列（运行中 1 + 等待中 1 / 最大并发 4）')).toBeInTheDocument()
      expect(screen.getByText('运行中 (1)')).toBeInTheDocument()
      expect(screen.getByText('等待中 (1)')).toBeInTheDocument()
      expect(screen.getByText('task-running')).toBeInTheDocument()
      expect(screen.getByText('task-queued')).toBeInTheDocument()
    })
  })

  it('队列中显示可点击的 run_id 链接', async () => {
    const pending: PendingCommandItem[] = [
      {
        command_id: 'cmd-1',
        command: 'echo first',
        cwd: '/tmp',
        timeout: 60,
        run_id: 'run-abc',
        task_name: 'task-first',
        started_at: 1700000001,
        duration_s: 10,
        status: 'running',
      },
    ]
    mockUsePendingCommands.mockReturnValue({ data: pending })

    renderWithProviders(<ServerCard agent={makeAgent({ running_commands: 1 })} />)
    fireEvent.click(screen.getByText('运行中 1 / 等待中 0 / 并发 4'))

    await waitFor(() => {
      expect(screen.getByText('task-first')).toBeInTheDocument()
    })

    // run_id 前 8 位可点击
    const runLink = screen.getByText('run-abc'.slice(0, 8))
    expect(runLink).toBeInTheDocument()
    expect(() => fireEvent.click(runLink)).not.toThrow()
  })

  describe('LastExecTime', () => {
    it('无执行记录时显示"暂无执行记录"', () => {
      renderWithProviders(
        <ServerCard agent={makeAgent({ last_execution_time: 0 })} />,
      )
      expect(screen.getByText('暂无执行记录')).toBeInTheDocument()
    })

    it('有执行记录时显示绝对时间格式', () => {
      // 使用固定时间戳验证格式：2026-05-23 12:23:11 UTC = 1766186591
      const ts = 1766186591
      renderWithProviders(
        <ServerCard agent={makeAgent({ last_execution_time: ts })} />,
      )
      // 检查显示格式 YYYY-MM-DD HH:mm:ss
      const timeText = screen.getByText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
      expect(timeText).toBeInTheDocument()
    })

    it('点击时间切换为相对时间格式', async () => {
      // 使用一个已知的时间戳，方便验证相对时间
      const now = Math.floor(Date.now() / 1000)
      const ts = now - 125 // 2分钟前
      renderWithProviders(
        <ServerCard agent={makeAgent({ last_execution_time: ts })} />,
      )
      const timeEl = screen.getByText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
      fireEvent.click(timeEl)
      await waitFor(() => {
        expect(screen.getByText('2分钟前')).toBeInTheDocument()
      })
    })
  })

  describe('每卡独立状态（呼吸灯 + 更新时间）', () => {
    it('实时状态未回来时显示"获取中…"并回退到列表快照', () => {
      mockUseAgentStatus.mockReturnValue({
        data: undefined,
        isLoading: false,
        isFetching: true, // 后台刷新中
        dataUpdatedAt: 0,
      })
      renderWithProviders(
        <ServerCard agent={makeAgent({ connected: true, running_commands: 2, queued_commands: 3 })} />,
      )
      // 探测中：底部显示"获取中…"
      expect(screen.getByText('获取中…')).toBeInTheDocument()
      // 实时字段回退到列表快照
      expect(screen.getByText('运行中 2 / 等待中 3 / 并发 4')).toBeInTheDocument()
    })

    it('实时状态回来后覆盖列表快照（状态与并发取实时值）', () => {
      const updatedAt = Date.now() - 3000
      mockUseAgentStatus.mockReturnValue({
        data: {
          agent_id: 'agent-1',
          connected: false, // 实时显示离线，覆盖快照的在线
          hostname: 'live-host',
          platform: 'linux',
          system: 'Debian 12',
          arch: 'x86_64',
          ip: '10.9.9.9',
          agent_version: '9.9.9',
          agent_pid: 999,
          connected_at: 0,
          last_heartbeat: 0,
          running_commands: 1,
          queued_commands: 0,
          max_parallel: 2,
        },
        isLoading: false,
        isFetching: false,
        dataUpdatedAt: updatedAt,
      })
      renderWithProviders(
        <ServerCard agent={makeAgent({ connected: true, running_commands: 2, queued_commands: 3, max_parallel: 4 })} />,
      )
      // 实时状态覆盖：离线
      expect(screen.getByText('离线')).toBeInTheDocument()
      // 实时并发覆盖为 2
      expect(screen.getByText('运行中 1 / 等待中 0 / 并发 2')).toBeInTheDocument()
      // v2 (2026-12): 卡片内不再重复全局「更新于 X秒前」，只保留状态与连接信息
      expect(screen.queryByText(/^更新于 \d+秒前$/)).not.toBeInTheDocument()
      expect(screen.getByText('未连接')).toBeInTheDocument()
    })
  })

  describe('管理操作确认（AlertDialog）与通知', () => {
    it('管理员删除服务器需二次确认，确认后调用 onDelete', async () => {
      const onDelete = vi.fn()
      const user = userEvent.setup()
      renderWithProviders(
        <ServerCard agent={makeAgent()} isAdmin onDelete={onDelete} />,
      )
      // v8 (2026-12): 编辑/删除等低频管理动作移入 CardAction 的官方 DropdownMenu
      await user.click(screen.getByRole('button', { name: '服务器操作 Test Agent' }))
      await user.click(await screen.findByRole('menuitem', { name: '删除服务器配置' }))
      expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
      expect(screen.getByText('将从 agents/ 配置中移除；若仍被流水线引用会被拒绝。')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: '删除' }))
      await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1))
      expect(onDelete.mock.calls[0][0]).toMatchObject({ agent_id: 'agent-1' })
    })

    it('离线服务器部署需二次确认，成功结果由卡片 toast 展示', async () => {
      const mutate = vi.fn()
      mockUseDeployAgent.mockReturnValue({ mutate, isPending: false, variables: null })
      const user = userEvent.setup()
      renderWithProviders(
        <ServerCard agent={makeAgent({ connected: false, net_status: 'reachable' })} />,
      )
      await user.click(screen.getByRole('button', { name: '服务器操作 Test Agent' }))
      await user.click(await screen.findByRole('menuitem', { name: '部署 agent' }))
      expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
      expect(screen.getByText('将在该主机部署并启动 agent，耗时数分钟。')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: '部署' }))
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1))
      expect(mutate.mock.calls[0][0]).toBe('agent-1')

      act(() => {
        mutate.mock.calls[0][1].onSuccess({ success: true, agent_id: 'agent-1' })
      })
      expect(await screen.findByText('Agent agent-1 部署成功')).toBeInTheDocument()
    })

    it('部署未完成与失败时展示对应告警/错误提示', async () => {
      const mutate = vi.fn()
      mockUseDeployAgent.mockReturnValue({ mutate, isPending: false, variables: null })
      const user = userEvent.setup()
      renderWithProviders(
        <ServerCard agent={makeAgent({ connected: false, net_status: 'reachable' })} />,
      )
      await user.click(screen.getByRole('button', { name: '服务器操作 Test Agent' }))
      await user.click(await screen.findByRole('menuitem', { name: '部署 agent' }))
      await user.click(await screen.findByRole('button', { name: '部署' }))
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1))
      act(() => {
        mutate.mock.calls[0][1].onSuccess({ success: false, agent_id: 'agent-1', message: 'agent 端超时' })
      })
      expect(await screen.findByText('Agent agent-1 部署未完成：agent 端超时')).toBeInTheDocument()

      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      await user.click(screen.getByRole('button', { name: '服务器操作 Test Agent' }))
      await user.click(await screen.findByRole('menuitem', { name: '部署 agent' }))
      await user.click(await screen.findByRole('button', { name: '部署' }))
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2))
      act(() => {
        mutate.mock.calls[1][1].onError({ response: { data: { detail: 'SSH 连接失败' } } })
      })
      expect(await screen.findByText('Agent agent-1 部署失败：SSH 连接失败')).toBeInTheDocument()
    })

    it('TCP 不可达时部署按钮禁用并说明原因', async () => {
      const user = userEvent.setup()
      renderWithProviders(
        <ServerCard agent={makeAgent({ connected: false, net_status: 'unreachable' })} />,
      )
      await user.click(screen.getByRole('button', { name: '服务器操作 Test Agent' }))
      const deployItem = await screen.findByRole('menuitem', { name: 'TCP 不可达，无法部署' })
      expect(deployItem).toHaveAttribute('aria-disabled', 'true')
    })

    it('在线 SSH 服务器更新部署需二次确认', async () => {
      const mutate = vi.fn()
      mockUseUpdateDeployAgent.mockReturnValue({ mutate, isPending: false, variables: null })
      const user = userEvent.setup()
      renderWithProviders(
        <ServerCard agent={makeAgent({ type: 'ssh-username-password' })} />,
      )
      await user.click(screen.getByRole('button', { name: '服务器操作 Test Agent' }))
      await user.click(
        await screen.findByRole('menuitem', { name: '更新部署（重新上传二进制并重启）' }),
      )
      expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
      expect(screen.getByText('将重新上传最新二进制并重启 agent 进程，耗时数分钟。')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: '更新部署' }))
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1))
      expect(mutate.mock.calls[0][0]).toBe('agent-1')
      act(() => {
        mutate.mock.calls[0][1].onSuccess({ success: true, agent_id: 'agent-1' })
      })
      expect(await screen.findByText('Agent agent-1 更新部署成功')).toBeInTheDocument()
    })
  })
})
