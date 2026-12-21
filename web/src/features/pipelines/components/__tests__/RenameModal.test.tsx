import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, renderWithProviders, userEvent } from '@/test/render'
import RenameModal from '../RenameModal'

const mocks = vi.hoisted(() => ({
  renamePipeline: vi.fn(),
  renameFolder: vi.fn(),
}))

vi.mock('@/api/pipelines', () => ({
  useRenamePipeline: () => ({ mutateAsync: mocks.renamePipeline, isPending: false }),
  useRenameFolder: () => ({ mutateAsync: mocks.renameFolder, isPending: false }),
}))

beforeEach(() => {
  mocks.renamePipeline.mockReset().mockResolvedValue({ status: 'ok' })
  mocks.renameFolder.mockReset().mockResolvedValue({ status: 'ok' })
})

describe('<RenameModal /> v3', () => {
  it('流水线重命名：省略后缀自动补 .yaml，并传给接口', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(
      <RenameModal open onClose={onClose} kind="pipeline" projectId="p1" current="debug/demo.yaml" />,
    )

    const input = screen.getByDisplayValue('debug/demo.yaml')
    await user.clear(input)
    await user.type(input, 'prod/deploy')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(mocks.renamePipeline).toHaveBeenCalledTimes(1))
    expect(mocks.renamePipeline).toHaveBeenCalledWith({
      projectId: 'p1',
      file: 'debug/demo.yaml',
      newFile: 'prod/deploy.yaml',
    })
    expect(onClose).toHaveBeenCalled()
  })

  it('文件夹重命名：调用文件夹接口', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <RenameModal open onClose={vi.fn()} kind="folder" projectId="p1" current="debug" />,
    )

    const input = screen.getByDisplayValue('debug')
    await user.clear(input)
    await user.type(input, 'prod')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(mocks.renameFolder).toHaveBeenCalledTimes(1))
    expect(mocks.renameFolder).toHaveBeenCalledWith({
      projectId: 'p1',
      folder: 'debug',
      newFolder: 'prod',
    })
  })

  it('包含 .. 的路径被校验拦截', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <RenameModal open onClose={vi.fn()} kind="folder" projectId="p1" current="debug" />,
    )

    const input = screen.getByDisplayValue('debug')
    await user.clear(input)
    await user.type(input, '../escape')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.getByText('路径不能包含 ..')).toBeInTheDocument())
    expect(mocks.renameFolder).not.toHaveBeenCalled()
  })

  it('接口失败时显示错误并保持弹窗打开', async () => {
    mocks.renameFolder.mockRejectedValue(new Error('目标文件夹已存在'))
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(
      <RenameModal open onClose={onClose} kind="folder" projectId="p1" current="debug" />,
    )
    const input = screen.getByDisplayValue('debug')
    await user.clear(input)
    await user.type(input, 'prod')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('目标文件夹已存在')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })
})
