/**
 * TriggerRunModal 测试（v3 2026-12 迁移新增）
 *
 * 为什么新增：
 * - 迁移后 TriggerRunModal 改为自持 RHF FormProvider + FormDialog + ParamsForm，
 *   旧测试只覆盖 ParamsForm 的纯函数映射，缺少「弹窗渲染 / 必填校验 / 参数提交 / 失败保留」的集成验证；
 * - 本文件用 mock 的 API hooks 验证提交体与导航，覆盖：
 *   1) pipelineData 直接注入时不请求详情，默认值不改动不产生覆盖，修改 retry/env 后输出合法路径；
 *   2) 无 defaultDefinitionId 时展示必填「流水线 ID」，空提交被 RHF rules 拦截；
 *   3) 提交失败保留弹窗展示错误并可重试；
 *   4) 仅传 defaultDefinitionId 时按需加载流水线详情（PageLoader）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, userEvent, waitFor } from '@/test/render'
import TriggerRunModal from '../TriggerRunModal'
import type { PipelineDetail } from '@/types'

const mockNavigate = vi.hoisted(() => vi.fn())

// 只替换 useNavigate，保留 MemoryRouter 等真实实现给 renderWithProviders 使用
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return { ...actual, useNavigate: () => mockNavigate }
})

const apiMocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  usePipelineById: vi.fn(),
  useAgentsWithConfig: vi.fn(),
}))

vi.mock('@/api/runs', () => ({
  useCreateRun: () => ({ mutateAsync: apiMocks.mutateAsync, isPending: false }),
}))

vi.mock('@/api/pipelines', () => ({
  usePipelineById: (...args: unknown[]) => apiMocks.usePipelineById(...args),
}))

vi.mock('@/api/agents', () => ({
  useAgentsWithConfig: (...args: unknown[]) => apiMocks.useAgentsWithConfig(...args),
}))

const pipeline: PipelineDetail = {
  name: 'demo',
  options: {
    env: {},
    retry: 0,
    on_failure: 'fail',
    execution_strategy: 'sequential',
  },
  tasks: [
    {
      name: 'build',
      command: 'echo build',
      env: {},
      retry: 0,
      depends_on: [],
    },
  ],
}

describe('<TriggerRunModal />', () => {
  beforeEach(() => {
    apiMocks.mutateAsync.mockReset()
    apiMocks.mutateAsync.mockResolvedValue({
      id: 'run-123',
      project_id: 'proj-1',
      definition_id: 'def-1',
    })
    apiMocks.usePipelineById.mockReset()
    apiMocks.usePipelineById.mockReturnValue({ data: undefined, isLoading: false })
    apiMocks.useAgentsWithConfig.mockReset()
    apiMocks.useAgentsWithConfig.mockReturnValue({ data: [] })
    mockNavigate.mockReset()
  })

  it('修改 retry 与环境变量后提交，输出差异参数并跳转流水线详情页', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderWithProviders(
      <TriggerRunModal
        open
        onClose={onClose}
        defaultDefinitionId="def-1"
        defaultProjectId="proj-1"
        pipelineData={pipeline}
      />,
    )

    expect(screen.getByRole('heading', { name: '触发运行' })).toBeInTheDocument()
    expect(screen.getByText('Pipeline 参数')).toBeInTheDocument()
    // 已提供 definitionId 时不再展示「流水线 ID」输入
    expect(screen.queryByLabelText(/流水线 ID/)).not.toBeInTheDocument()

    const retryInput = screen.getByLabelText('retry')
    await user.clear(retryInput)
    await user.type(retryInput, '3')

    await user.type(screen.getByPlaceholderText('KEY'), 'MODE')
    await user.type(screen.getByPlaceholderText('VALUE'), 'ci')

    await user.click(screen.getByRole('button', { name: '触发运行' }))

    await waitFor(() =>
      expect(apiMocks.mutateAsync).toHaveBeenCalledWith({
        definition_id: 'def-1',
        params: {
          'config.retry': 3,
          'config.env': { MODE: 'ci' },
        },
        project_id: 'proj-1',
      }),
    )
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(mockNavigate).toHaveBeenCalledWith('/projects/proj-1/pipelines/def-1')
  })

  it('优先使用创建结果里的项目与定义坐标跳转（无项目上下文的运行历史页触发）', async () => {
    const user = userEvent.setup()
    apiMocks.mutateAsync.mockResolvedValue({
      id: 'run-456',
      project_id: 'proj-9',
      definition_id: 'def-9',
    })
    renderWithProviders(<TriggerRunModal open onClose={vi.fn()} />)

    await user.type(screen.getByLabelText(/流水线 ID/), 'def-9')
    await user.click(screen.getByRole('button', { name: '触发运行' }))

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/projects/proj-9/pipelines/def-9'),
    )
  })

  it('创建结果缺少坐标时回退到弹窗默认项目与定义', async () => {
    const user = userEvent.setup()
    apiMocks.mutateAsync.mockResolvedValue({ id: 'run-123' })
    renderWithProviders(
      <TriggerRunModal
        open
        onClose={vi.fn()}
        defaultDefinitionId="def-1"
        defaultProjectId="proj-1"
        pipelineData={pipeline}
      />,
    )

    await user.click(screen.getByRole('button', { name: '触发运行' }))

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/projects/proj-1/pipelines/def-1'),
    )
  })

  it('未修改任何参数时不产生覆盖项', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <TriggerRunModal open onClose={vi.fn()} defaultDefinitionId="def-1" pipelineData={pipeline} />,
    )

    await user.click(screen.getByRole('button', { name: '触发运行' }))
    await waitFor(() =>
      expect(apiMocks.mutateAsync).toHaveBeenCalledWith({
        definition_id: 'def-1',
        params: {},
        project_id: undefined,
      }),
    )
  })

  it('无 defaultDefinitionId 时展示必填「流水线 ID」，空提交被拦截，填写后可提交', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderWithProviders(<TriggerRunModal open onClose={onClose} />)

    await user.click(screen.getByRole('button', { name: '触发运行' }))
    expect(await screen.findByText('请输入流水线 ID')).toBeInTheDocument()
    expect(apiMocks.mutateAsync).not.toHaveBeenCalled()

    apiMocks.mutateAsync.mockResolvedValue({ id: 'run-123' })
    await user.type(screen.getByLabelText(/流水线 ID/), 'def-2')
    await user.click(screen.getByRole('button', { name: '触发运行' }))

    await waitFor(() =>
      expect(apiMocks.mutateAsync).toHaveBeenCalledWith({
        definition_id: 'def-2',
        params: {},
        project_id: undefined,
      }),
    )
    expect(await screen.findByRole('button', { name: '触发运行' })).toBeInTheDocument()
    // 结果没带 project_id 时默认落到 _default 项目段，仍指向该流水线自己的详情页。
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/projects/_default/pipelines/def-2'),
    )
  })

  it('提交失败时保留弹窗并展示错误信息', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    apiMocks.mutateAsync.mockRejectedValueOnce(new Error('服务不可用'))
    renderWithProviders(
      <TriggerRunModal open onClose={onClose} defaultDefinitionId="def-1" pipelineData={pipeline} />,
    )

    await user.click(screen.getByRole('button', { name: '触发运行' }))

    expect(await screen.findByText('操作未完成')).toBeInTheDocument()
    expect(screen.getAllByText(/服务不可用/).length).toBeGreaterThan(0)
    expect(onClose).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('仅提供 defaultDefinitionId 时按需加载流水线详情并展示加载态', () => {
    apiMocks.usePipelineById.mockReturnValue({ data: undefined, isLoading: true })
    renderWithProviders(<TriggerRunModal open onClose={vi.fn()} defaultDefinitionId="def-9" />)

    expect(apiMocks.usePipelineById).toHaveBeenCalledWith('def-9', undefined)
    expect(screen.getByText('加载流水线参数…')).toBeInTheDocument()
  })
})
