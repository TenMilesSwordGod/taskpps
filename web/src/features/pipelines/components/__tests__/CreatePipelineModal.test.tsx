import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, renderWithProviders, userEvent } from '@/test/render'
import CreatePipelineModal from '../CreatePipelineModal'

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  useProjects: vi.fn(),
  usePipelines: vi.fn(),
  createPipeline: vi.fn(),
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => mocks.navigate }
})
vi.mock('@/api/projects', () => ({
  useProjects: () => mocks.useProjects(),
}))
vi.mock('@/api/pipelines', () => ({
  usePipelines: () => mocks.usePipelines(),
  useCreatePipeline: () => ({ mutateAsync: mocks.createPipeline, isPending: false }),
}))

const project = { id: 'p1', name: 'Proj1', workdir: '/x', created_at: '', updated_at: '' }

beforeEach(() => {
  mocks.navigate.mockReset()
  mocks.useProjects.mockReset().mockReturnValue({ data: [project] })
  mocks.usePipelines.mockReset().mockReturnValue({ data: { items: [], folders: [] } })
  mocks.createPipeline.mockReset()
})

describe('<CreatePipelineModal /> v3', () => {
  it('单一项目默认选中：创建空白模板并跳转编辑页', async () => {
    mocks.createPipeline.mockResolvedValue({ status: 'ok', file: 'demo.yaml', definition_id: 'def-1' })
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<CreatePipelineModal open onClose={onClose} />)

    const projectSelect = () => screen.getByRole('combobox', { name: /所属项目/ })
    await waitFor(() => expect(projectSelect()).toHaveTextContent('Proj1'))
    await user.type(screen.getByPlaceholderText(/deploy\.yaml/), 'demo')
    await user.click(screen.getByRole('button', { name: '创建并编辑' }))

    await waitFor(() => expect(mocks.createPipeline).toHaveBeenCalledTimes(1))
    const arg = mocks.createPipeline.mock.calls[0][0]
    expect(arg.projectId).toBe('p1')
    expect(arg.file).toBe('demo.yaml')
    expect(arg.content).toContain('name: demo')
    expect(arg.content).toContain('tasks: []')
    expect(onClose).toHaveBeenCalled()
    expect(mocks.navigate).toHaveBeenCalledWith('/projects/p1/pipelines/def-1')
  })

  it('文件夹 + 示例模板：生成嵌套路径与 shell 示例内容', async () => {
    mocks.createPipeline.mockResolvedValue({ status: 'ok', file: 'debug/deploy.yaml', definition_id: 'def-2' })
    const user = userEvent.setup()
    renderWithProviders(<CreatePipelineModal open onClose={vi.fn()} />)

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: /所属项目/ })).toHaveTextContent('Proj1'),
    )
    await user.type(
      screen.getByPlaceholderText('例如：deploy/prod，留空则放在 pipelines/ 根目录'),
      'debug/',
    )
    await user.type(screen.getByPlaceholderText(/deploy\.yaml/), 'deploy')
    await user.click(screen.getByRole('radio', { name: /示例（shell 任务）/ }))
    await user.click(screen.getByRole('button', { name: '创建并编辑' }))

    await waitFor(() => expect(mocks.createPipeline).toHaveBeenCalledTimes(1))
    const arg = mocks.createPipeline.mock.calls[0][0]
    expect(arg.file).toBe('debug/deploy.yaml')
    expect(arg.content).toContain('echo "Hello from taskpps"')
  })

  it('非法文件名展示校验错误且不调用接口', async () => {
    const user = userEvent.setup()
    renderWithProviders(<CreatePipelineModal open onClose={vi.fn()} />)
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: /所属项目/ })).toHaveTextContent('Proj1'),
    )
    await user.type(screen.getByPlaceholderText(/deploy\.yaml/), 'bad name!')
    await user.click(screen.getByRole('button', { name: '创建并编辑' }))
    expect(await screen.findByText('仅支持中英文、数字、点、下划线和短横线')).toBeInTheDocument()
    expect(mocks.createPipeline).not.toHaveBeenCalled()
  })

  it('文件名省略后缀时自动补 .yaml；空文件名报错', async () => {
    mocks.createPipeline.mockResolvedValue({ status: 'ok', file: 'hello.yaml', definition_id: 'def-3' })
    const user = userEvent.setup()
    renderWithProviders(<CreatePipelineModal open onClose={vi.fn()} />)
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: /所属项目/ })).toHaveTextContent('Proj1'),
    )
    await user.click(screen.getByRole('button', { name: '创建并编辑' }))
    expect(await screen.findByText('请输入文件名')).toBeInTheDocument()
    expect(mocks.createPipeline).not.toHaveBeenCalled()

    await user.type(screen.getByPlaceholderText(/deploy\.yaml/), 'hello')
    await user.click(screen.getByRole('button', { name: '创建并编辑' }))
    await waitFor(() => expect(mocks.createPipeline).toHaveBeenCalledTimes(1))
    expect(mocks.createPipeline.mock.calls[0][0].file).toBe('hello.yaml')
  })

  it('无项目时提示先注册项目并禁用项目选择', () => {
    mocks.useProjects.mockReturnValue({ data: [] })
    renderWithProviders(<CreatePipelineModal open onClose={vi.fn()} />)
    expect(screen.getByText('暂无可选项目，请先注册项目目录')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: /所属项目/ })).toBeDisabled()
  })

  it('项目/文件夹页传入默认值时预选项目并带入当前文件夹路径', async () => {
    const secondProject = { ...project, id: 'p2', name: 'Proj2' }
    mocks.useProjects.mockReturnValue({ data: [project, secondProject] })
    const user = userEvent.setup()
    renderWithProviders(
      <CreatePipelineModal open onClose={vi.fn()} defaultProjectId="p2" defaultFolder="ci" />,
    )

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: /所属项目/ })).toHaveTextContent('Proj2'),
    )
    expect(
      screen.getByPlaceholderText('例如：deploy/prod，留空则放在 pipelines/ 根目录'),
    ).toHaveValue('ci')

    await user.type(screen.getByPlaceholderText(/deploy\.yaml/), 'demo')
    expect(screen.getByText('pipelines/ci/demo.yaml')).toBeInTheDocument()
  })
})
