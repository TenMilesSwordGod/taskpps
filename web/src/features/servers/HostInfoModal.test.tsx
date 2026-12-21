import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, fireEvent, waitFor } from '@/test/render'
import HostInfoModal from './HostInfoModal'
import type { AgentWithConfig, AgentHostInfo, DiskInfo } from '@/types'

/** Mock useAgentHostInfo */
const mockUseAgentHostInfo = vi.fn()
vi.mock('@/api/agents', () => ({
  useAgentHostInfo: (...args: unknown[]) => mockUseAgentHostInfo(...args),
}))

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
    ...overrides,
  }
}

function makeDisk(overrides: Partial<DiskInfo> = {}): DiskInfo {
  return {
    filesystem: '/dev/sda1',
    size: '63G',
    used: '49G',
    avail: '12G',
    percent: 78,
    mount: '/',
    ...overrides,
  }
}

function makeHostInfo(overrides: Partial<AgentHostInfo> = {}): AgentHostInfo {
  return {
    agent_id: 'agent-1',
    hostname: 'test-host',
    kernel: 'Linux test-host 5.15.0',
    os_release: 'PRETTY_NAME="Ubuntu 22.04"',
    uptime: 'up 3 days',
    cpu: { model: 'Intel Xeon', cores: 4, threads: 8 },
    memory: { total: '16Gi', used: '4Gi', free: '12Gi', percent: 25 },
    disks: [makeDisk()],
    source: 'ssh',
    ...overrides,
  }
}

describe('<HostInfoModal />', () => {
  beforeEach(() => {
    mockUseAgentHostInfo.mockReset()
  })

  it('正常渲染磁盘列表', async () => {
    mockUseAgentHostInfo.mockReturnValue({
      data: makeHostInfo({ disks: [makeDisk({ mount: '/' }), makeDisk({ mount: '/var', filesystem: '/dev/sda2' })] }),
      isLoading: false, isError: false, refetch: vi.fn(), isRefetching: false,
    })
    renderWithProviders(<HostInfoModal open={true} agent={makeAgent()} onClose={vi.fn()} />)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('主机详情')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByText('/')).toBeInTheDocument()
      expect(screen.getByText('/var')).toBeInTheDocument()
    })
  })

  it('issue #64：磁盘超过阈值时折叠，点击展开', async () => {
    // 8 个磁盘 > 阈值 6，默认只显示 5 个
    const disks = Array.from({ length: 8 }, (_, i) =>
      makeDisk({ mount: `/vol${i}`, filesystem: `/dev/sd${i}` }),
    )
    mockUseAgentHostInfo.mockReturnValue({
      data: makeHostInfo({ disks }),
      isLoading: false, isError: false, refetch: vi.fn(), isRefetching: false,
    })
    renderWithProviders(<HostInfoModal open={true} agent={makeAgent()} onClose={vi.fn()} />)

    await waitFor(() => {
      // 前 5 个可见
      expect(screen.getByText('/vol0')).toBeInTheDocument()
      expect(screen.getByText('/vol4')).toBeInTheDocument()
      // 第 6 个不可见
      expect(screen.queryByText('/vol5')).not.toBeInTheDocument()
    })
    // 展开按钮存在
    expect(screen.getByText(/展开剩余 3 个挂载点/)).toBeInTheDocument()

    // 点击展开
    fireEvent.click(screen.getByText(/展开剩余 3 个挂载点/))
    await waitFor(() => {
      expect(screen.getByText('/vol5')).toBeInTheDocument()
      expect(screen.getByText('/vol7')).toBeInTheDocument()
      expect(screen.getByText('收起')).toBeInTheDocument()
    })
  })

  it('磁盘少于阈值时不显示折叠按钮', async () => {
    mockUseAgentHostInfo.mockReturnValue({
      data: makeHostInfo({ disks: [makeDisk({ mount: '/' }), makeDisk({ mount: '/var', filesystem: '/dev/sda2' })] }),
      isLoading: false, isError: false, refetch: vi.fn(), isRefetching: false,
    })
    renderWithProviders(<HostInfoModal open={true} agent={makeAgent()} onClose={vi.fn()} />)
    await waitFor(() => {
      expect(screen.getByText('/')).toBeInTheDocument()
    })
    expect(screen.queryByText(/展开剩余/)).not.toBeInTheDocument()
    expect(screen.queryByText('收起')).not.toBeInTheDocument()
  })

  it('探测中展示加载态；关闭按钮触发 onClose', async () => {
    const onClose = vi.fn()
    mockUseAgentHostInfo.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      refetch: vi.fn(),
      isRefetching: false,
    })
    renderWithProviders(<HostInfoModal open={true} agent={makeAgent()} onClose={onClose} />)
    expect(screen.getByText('探测中…')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /close/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('探测失败展示错误态与重试入口', async () => {
    const refetch = vi.fn()
    mockUseAgentHostInfo.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch,
      isRefetching: false,
    })
    renderWithProviders(<HostInfoModal open={true} agent={makeAgent()} onClose={vi.fn()} />)
    expect(screen.getByText('主机信息暂不可用')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /重试/ }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('使用率进度条按阈值映射语义色并展示挂载点信息', async () => {
    mockUseAgentHostInfo.mockReturnValue({
      data: makeHostInfo({
        disks: [
          makeDisk({ mount: '/', percent: 20 }),
          makeDisk({ mount: '/data', percent: 90, used: '90G', size: '100G' }),
        ],
      }),
      isLoading: false, isError: false, refetch: vi.fn(), isRefetching: false,
    })
    renderWithProviders(<HostInfoModal open={true} agent={makeAgent()} onClose={vi.fn()} />)
    const progressbars = await screen.findAllByRole('progressbar')
    // 内存 1 条 + 磁盘 2 条
    expect(progressbars.length).toBe(3)
    expect(screen.getByRole('progressbar', { name: '内存使用率' })).toHaveAttribute('aria-valuenow', '25')
    expect(screen.getByRole('progressbar', { name: '/ 使用率' })).toHaveAttribute('aria-valuenow', '20')
    expect(screen.getByRole('progressbar', { name: '/data 使用率' })).toHaveAttribute('aria-valuenow', '90')
    expect(screen.getByText('90G / 100G')).toBeInTheDocument()
  })
})
