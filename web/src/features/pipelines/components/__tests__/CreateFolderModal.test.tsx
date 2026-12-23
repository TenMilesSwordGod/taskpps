import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, renderWithProviders, userEvent } from '@/test/render'
import CreateFolderModal from '../CreateFolderModal'

const mocks = vi.hoisted(() => ({
  useProjects: vi.fn(),
  usePipelines: vi.fn(),
  createFolder: vi.fn(),
}))

vi.mock('@/api/projects', () => ({
  useProjects: () => mocks.useProjects(),
}))
vi.mock('@/api/pipelines', () => ({
  usePipelines: () => mocks.usePipelines(),
  useCreateFolder: () => ({ mutateAsync: mocks.createFolder, isPending: false }),
}))

beforeEach(() => {
  mocks.useProjects.mockReset()
  mocks.usePipelines.mockReset()
  mocks.createFolder.mockReset()
  mocks.useProjects.mockReturnValue({ data: [{ id: 'p1', name: 'Proj1', workdir: '/x', created_at: '', updated_at: '' }] })
  mocks.usePipelines.mockReturnValue({ data: { items: [], folders: [] } })
})

describe('<CreateFolderModal /> v3', () => {
  it('单一项目自动选中；去掉首尾斜杠后调用创建接口并关闭', async () => {
    mocks.createFolder.mockResolvedValue({ status: 'ok', folder: 'debug/prod' })
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<CreateFolderModal open onClose={onClose} />)

    // 单一项目在 effect 中自动选中，直接输入文件夹路径即可
    await user.type(screen.getByPlaceholderText(/deploy\/prod/), '/debug/prod/')
    await user.click(screen.getByRole('button', { name: '创建' }))

    await waitFor(() => expect(mocks.createFolder).toHaveBeenCalledTimes(1))
    expect(mocks.createFolder).toHaveBeenCalledWith({ projectId: 'p1', folder: 'debug/prod' })
    expect(onClose).toHaveBeenCalled()
  })

  it('文件夹为空时阻止提交并展示校验错误', async () => {
    const user = userEvent.setup()
    renderWithProviders(<CreateFolderModal open onClose={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: '创建' }))
    expect(await screen.findByText('请输入文件夹路径')).toBeInTheDocument()
    expect(mocks.createFolder).not.toHaveBeenCalled()
  })

  it('包含 .. 的路径被校验拦截', async () => {
    const user = userEvent.setup()
    renderWithProviders(<CreateFolderModal open onClose={vi.fn()} />)
    await user.type(screen.getByPlaceholderText(/deploy\/prod/), '../escape')
    await user.click(screen.getByRole('button', { name: '创建' }))
    expect(await screen.findByText('文件夹路径不能包含 ..')).toBeInTheDocument()
    expect(mocks.createFolder).not.toHaveBeenCalled()
  })

  it('无注册项目时提示先注册并禁用项目选择', () => {
    mocks.useProjects.mockReturnValue({ data: [] })
    renderWithProviders(<CreateFolderModal open onClose={vi.fn()} />)
    expect(screen.getByText('暂无可选项目，请先注册项目目录')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: /所属项目/ })).toBeDisabled()
  })

  it('传入默认项目时优先预选该项目', async () => {
    mocks.useProjects.mockReturnValue({
      data: [
        { id: 'p1', name: 'Proj1', workdir: '/x', created_at: '', updated_at: '' },
        { id: 'p2', name: 'Proj2', workdir: '/y', created_at: '', updated_at: '' },
      ],
    })
    renderWithProviders(<CreateFolderModal open onClose={vi.fn()} defaultProjectId="p2" />)
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: /所属项目/ })).toHaveTextContent('Proj2'),
    )
  })
})
