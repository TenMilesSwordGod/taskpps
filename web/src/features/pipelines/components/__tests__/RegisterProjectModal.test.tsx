import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, renderWithProviders, userEvent } from '@/test/render'
import RegisterProjectModal from '../RegisterProjectModal'

const mocks = vi.hoisted(() => ({ registerProject: vi.fn() }))

vi.mock('@/api/projects', () => ({
  useRegisterProject: () => ({ mutateAsync: mocks.registerProject, isPending: false }),
}))

beforeEach(() => {
  mocks.registerProject.mockReset()
})

describe('<RegisterProjectModal /> v3', () => {
  it('提交 workdir 与可选名称，成功后关闭', async () => {
    mocks.registerProject.mockResolvedValue({ id: 'p1', name: 'App', workdir: '/srv/app' })
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<RegisterProjectModal open onClose={onClose} />)

    await user.type(screen.getByPlaceholderText('/path/to/your/project'), '/srv/app')
    await user.type(screen.getByPlaceholderText('留空则显示为目录名'), 'App')
    await user.click(screen.getByRole('button', { name: '注册' }))

    await waitFor(() => expect(mocks.registerProject).toHaveBeenCalledTimes(1))
    expect(mocks.registerProject).toHaveBeenCalledWith({ workdir: '/srv/app', name: 'App' })
    expect(onClose).toHaveBeenCalled()
  })

  it('workdir 为空时阻止提交并展示错误', async () => {
    const user = userEvent.setup()
    renderWithProviders(<RegisterProjectModal open onClose={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: '注册' }))
    expect(await screen.findByText('请输入项目目录路径')).toBeInTheDocument()
    expect(mocks.registerProject).not.toHaveBeenCalled()
  })

  it('接口失败时展示服务端错误且不关闭弹窗', async () => {
    mocks.registerProject.mockRejectedValue(new Error('目录不存在'))
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<RegisterProjectModal open onClose={onClose} />)
    await user.type(screen.getByPlaceholderText('/path/to/your/project'), '/not/exist')
    await user.click(screen.getByRole('button', { name: '注册' }))
    expect(await screen.findByText('目录不存在')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })
})
