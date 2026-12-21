import { describe, it, expect, vi, beforeEach } from 'vitest'
import { toast } from 'sonner'
import { renderWithProviders, screen, waitFor, userEvent } from '@/test/render'
import ExecEnvModal from '../ExecEnvModal'
import type { AgentWithConfig } from '@/types'

const mockUpdate = vi.fn()

vi.mock('@/api/agents', () => ({
  useUpdateAgent: () => ({ mutateAsync: mockUpdate, isPending: false }),
}))

function makeAgent(overrides: Partial<AgentWithConfig> = {}): AgentWithConfig {
  return {
    agent_id: 'env-1',
    name: '环境机',
    type: 'ssh-username-password',
    host: '10.0.0.1',
    port: 22,
    source_file: 'agents/env-1.yaml',
    connected: true,
    project_id: 'p1',
    project_name: '项目甲',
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
    max_parallel: 1,
    net_status: 'unknown',
    last_execution_time: 0,
    shell: '/bin/bash',
    env: { JAVA_HOME: '/opt/jdk', LANG: 'en_US.UTF-8' },
    queue_timeout: 21600,
    offline_timeout: 300,
    default_timeout: 3600,
    queue_timeout_overridden: false,
    offline_timeout_overridden: false,
    default_timeout_overridden: false,
    ...overrides,
  }
}

describe('<ExecEnvModal />', () => {
  beforeEach(() => {
    mockUpdate.mockReset()
    // sonner 的 toast store 是模块级全局状态，跨用例清理避免同文案命中多个旧 toast
    toast.dismiss()
  })

  it('编辑态：回填 shell/env，保存时提交 payload 到 YAML', async () => {
    mockUpdate.mockResolvedValue({})
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<ExecEnvModal open agent={makeAgent()} canEdit onClose={onClose} />)

    const shellInput = screen.getByPlaceholderText('/bin/bash（留空使用默认）')
    expect(shellInput).toHaveValue('/bin/bash')
    // EnvEditor 现有行回填
    expect(screen.getByDisplayValue('JAVA_HOME')).toBeInTheDocument()
    // 未单独配置时，弹窗直接展示当前生效的全局默认值，而不是空白/null
    expect(screen.getByLabelText('任务排队等待超时（秒）')).toHaveValue(21600)
    expect(screen.getByLabelText('断连等待重连超时（秒）')).toHaveValue(300)
    expect(screen.getByLabelText('默认任务超时（秒）')).toHaveValue(3600)

    await user.clear(shellInput)
    await user.type(shellInput, '/bin/zsh')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate).toHaveBeenCalledWith({
      projectId: 'p1',
      agentId: 'env-1',
      payload: {
        shell: '/bin/zsh',
        env: { JAVA_HOME: '/opt/jdk', LANG: 'en_US.UTF-8' },
        queue_timeout: null,
        offline_timeout: null,
        default_timeout: null,
        agent_work_dir: '',
      },
    })
    expect(onClose).toHaveBeenCalled()
  })

  it('编辑态：清空 shell 与环境变量表示恢复默认（提交空值清除）', async () => {
    mockUpdate.mockResolvedValue({})
    const user = userEvent.setup()
    renderWithProviders(<ExecEnvModal open agent={makeAgent()} canEdit onClose={vi.fn()} />)

    await user.clear(screen.getByPlaceholderText('/bin/bash（留空使用默认）'))
    // 删除两行环境变量（EnvEditor 行删除按钮 aria-label 为「删除环境变量」）；每删一行后重新查询
    await user.click(screen.getAllByRole('button', { name: '删除环境变量' })[0])
    await user.click(screen.getAllByRole('button', { name: '删除环境变量' })[0])
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate.mock.calls[0][0].payload).toEqual({
      shell: '',
      env: {},
      queue_timeout: null,
      offline_timeout: null,
      default_timeout: null,
      agent_work_dir: '',
    })
  })

  it('编辑态：回填并保存排队/断连/默认超时与默认工作目录', async () => {
    mockUpdate.mockResolvedValue({})
    const user = userEvent.setup()
    renderWithProviders(
      <ExecEnvModal
        open
        agent={makeAgent({
          queue_timeout: 0,
          offline_timeout: 15,
          default_timeout: 120,
          agent_work_dir: '/srv/app',
          offline_timeout_overridden: true,
          default_timeout_overridden: true,
          queue_timeout_overridden: true,
        })}
        canEdit
        onClose={vi.fn()}
      />,
    )

    const queueTimeout = screen.getByLabelText('任务排队等待超时（秒）')
    const offlineTimeout = screen.getByLabelText('断连等待重连超时（秒）')
    const defaultTimeout = screen.getByLabelText('默认任务超时（秒）')
    const workDir = screen.getByLabelText('默认工作目录')
    expect(queueTimeout).toHaveValue(0)
    expect(offlineTimeout).toHaveValue(15)
    expect(defaultTimeout).toHaveValue(120)
    expect(workDir).toHaveValue('/srv/app')

    await user.clear(queueTimeout)
    await user.type(queueTimeout, '30')
    await user.clear(offlineTimeout)
    await user.type(offlineTimeout, '20')
    await user.clear(defaultTimeout)
    await user.type(defaultTimeout, '60')
    await user.clear(workDir)
    await user.type(workDir, '/opt/client')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate.mock.calls[0][0].payload).toEqual({
      shell: '/bin/bash',
      env: { JAVA_HOME: '/opt/jdk', LANG: 'en_US.UTF-8' },
      queue_timeout: 30,
      offline_timeout: 20,
      default_timeout: 60,
      agent_work_dir: '/opt/client',
    })
  })

  it('编辑态：清空超时与工作目录提交 null/空串以恢复全局默认', async () => {
    mockUpdate.mockResolvedValue({})
    const user = userEvent.setup()
    renderWithProviders(
      <ExecEnvModal
        open
        agent={makeAgent({
          queue_timeout: 30,
          offline_timeout: 15,
          default_timeout: 120,
          agent_work_dir: '/srv/app',
          offline_timeout_overridden: true,
          default_timeout_overridden: true,
          queue_timeout_overridden: true,
        })}
        canEdit
        onClose={vi.fn()}
      />,
    )

    await user.clear(screen.getByLabelText('任务排队等待超时（秒）'))
    await user.clear(screen.getByLabelText('断连等待重连超时（秒）'))
    await user.clear(screen.getByLabelText('默认任务超时（秒）'))
    await user.clear(screen.getByLabelText('默认工作目录'))
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate.mock.calls[0][0].payload).toEqual({
      shell: '/bin/bash',
      env: { JAVA_HOME: '/opt/jdk', LANG: 'en_US.UTF-8' },
      queue_timeout: null,
      offline_timeout: null,
      default_timeout: null,
      agent_work_dir: '',
    })
  })

  it('编辑态：已覆盖但未修改时保存保留覆盖值（不会误清空）', async () => {
    mockUpdate.mockResolvedValue({})
    const user = userEvent.setup()
    renderWithProviders(
      <ExecEnvModal
        open
        agent={makeAgent({
          queue_timeout: 30,
          offline_timeout: 15,
          default_timeout: 120,
          agent_work_dir: '/srv/app',
          queue_timeout_overridden: true,
          offline_timeout_overridden: true,
          default_timeout_overridden: true,
        })}
        canEdit
        onClose={vi.fn()}
      />,
    )

    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate.mock.calls[0][0].payload).toEqual({
      shell: '/bin/bash',
      env: { JAVA_HOME: '/opt/jdk', LANG: 'en_US.UTF-8' },
      queue_timeout: 30,
      offline_timeout: 15,
      default_timeout: 120,
      agent_work_dir: '/srv/app',
    })
  })

  it('编辑态：非法环境变量名阻止保存并提示', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <ExecEnvModal open agent={makeAgent({ env: {} })} canEdit onClose={vi.fn()} />,
    )

    await user.type(screen.getByPlaceholderText('KEY'), '1BAD-KEY')
    await user.type(screen.getByPlaceholderText('VALUE'), 'x')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    // 内联错误常驻；保存被 zod 阻止
    await waitFor(() => expect(screen.getAllByText(/环境变量名非法/).length).toBeGreaterThan(0))
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('编辑态：非法 shell 路径与超时由 zod 阻止保存并展示字段错误', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <ExecEnvModal open agent={makeAgent()} canEdit onClose={vi.fn()} />,
    )

    const shellInput = screen.getByPlaceholderText('/bin/bash（留空使用默认）')
    await user.clear(shellInput)
    await user.type(shellInput, '/bin/bash -x')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    expect(
      await screen.findByText('只能包含字母、数字、下划线、点、斜杠、加号和短横线（不能含空格）'),
    ).toBeInTheDocument()
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('编辑态：保存失败展示错误提示、保留弹窗且不关闭', async () => {
    mockUpdate.mockRejectedValue(new Error('写入 YAML 失败'))
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<ExecEnvModal open agent={makeAgent()} canEdit onClose={onClose} />)

    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    // 表单级 Alert 与 sonner toast 都会展示该错误，这里只要求至少出现一次且弹窗未关闭
    expect((await screen.findAllByText('写入 YAML 失败')).length).toBeGreaterThan(0)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('打开期间 agent 引用更新（列表轮询）不覆盖未保存编辑', async () => {
    const user = userEvent.setup()
    const { rerender } = renderWithProviders(
      <ExecEnvModal open agent={makeAgent()} canEdit onClose={vi.fn()} />,
    )

    const shellInput = screen.getByPlaceholderText('/bin/bash（留空使用默认）')
    await user.clear(shellInput)
    await user.type(shellInput, '/bin/fish')

    // 5s 轮询会返回新的 agent 对象（引用变化但编辑应保留）
    rerender(<ExecEnvModal open agent={makeAgent({ shell: '/bin/bash' })} canEdit onClose={vi.fn()} />)
    expect(shellInput).toHaveValue('/bin/fish')
  })

  it('关闭后重新打开按最新 agent 值回填', () => {
    const { rerender } = renderWithProviders(
      <ExecEnvModal open agent={makeAgent()} canEdit onClose={vi.fn()} />,
    )
    expect(screen.getByPlaceholderText('/bin/bash（留空使用默认）')).toHaveValue('/bin/bash')

    rerender(<ExecEnvModal open={false} agent={makeAgent()} canEdit onClose={vi.fn()} />)
    rerender(<ExecEnvModal open agent={makeAgent({ shell: '/bin/zsh' })} canEdit onClose={vi.fn()} />)
    expect(screen.getByPlaceholderText('/bin/bash（留空使用默认）')).toHaveValue('/bin/zsh')
  })

  it('默认项目（无 project_id）保存时给出明确提示且不提交', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <ExecEnvModal open agent={makeAgent({ project_id: '' })} canEdit onClose={vi.fn()} />,
    )

    await user.click(screen.getByRole('button', { name: /保\s*存/ }))
    await waitFor(() => expect(screen.getAllByText(/已注册项目/).length).toBeGreaterThan(0))
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('只读态：展示全部客户端设置但不显示保存按钮', () => {
    renderWithProviders(
      <ExecEnvModal
        open
        agent={makeAgent({
          queue_timeout: 30,
          offline_timeout: 15,
          default_timeout: 120,
          agent_work_dir: '/srv/app',
          queue_timeout_overridden: true,
          offline_timeout_overridden: true,
          default_timeout_overridden: true,
        })}
        canEdit={false}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByText('/bin/bash')).toBeInTheDocument()
    expect(screen.getByText('JAVA_HOME')).toBeInTheDocument()
    expect(screen.getByText('30 秒')).toBeInTheDocument()
    expect(screen.getByText('15 秒')).toBeInTheDocument()
    expect(screen.getByText('120 秒')).toBeInTheDocument()
    expect(screen.getByText('/srv/app')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /保\s*存/ })).not.toBeInTheDocument()
  })

  it('未配置时展示默认提示', () => {
    renderWithProviders(
      <ExecEnvModal open agent={makeAgent({ shell: '', env: {} })} canEdit={false} onClose={vi.fn()} />,
    )
    expect(screen.getAllByText(/默认/).length).toBeGreaterThan(0)
    expect(screen.getByText(/未配置环境变量/)).toBeInTheDocument()
    // 默认生效值直接展示，不再只有"跟随全局默认"这类空语义
    expect(screen.getByText('21600 秒（全局默认）')).toBeInTheDocument()
    expect(screen.getByText('300 秒（全局默认）')).toBeInTheDocument()
    expect(screen.getByText('3600 秒（全局默认）')).toBeInTheDocument()
    expect(screen.getByText('默认（Agent 进程工作目录）')).toBeInTheDocument()
  })
})
