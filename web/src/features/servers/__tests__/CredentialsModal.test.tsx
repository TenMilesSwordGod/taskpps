import { describe, it, expect, vi, beforeEach } from 'vitest'
import { toast } from 'sonner'
import { renderWithProviders, screen, waitFor, userEvent } from '@/test/render'
import CredentialsModal from '../CredentialsModal'
import type { CredentialView } from '@/types'

const mockUseCredentials = vi.fn()
const mockDelete = vi.fn()

vi.mock('@/api/credentials', () => ({
  useCredentials: (...args: unknown[]) => mockUseCredentials(...args),
  useDeleteCredential: () => ({ mutateAsync: mockDelete, isPending: false }),
  useCreateCredential: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateCredential: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('@/api/projects', () => ({
  useProjects: () => ({
    data: [
      { id: 'p1', name: '项目甲', workdir: '/srv/p1', registered_at: '', last_used_at: null, active: true },
    ],
    isLoading: false,
  }),
}))

const credential: CredentialView = {
  id: 'prod-ssh',
  name: '生产 SSH',
  description: '',
  type: 'ssh-username-password',
  username: 'deploy',
  key_path: '',
  has_password: true,
  has_passphrase: false,
  source_file: 'credentials/prod-ssh.yaml',
  project_id: 'p1',
}

describe('<CredentialsModal />', () => {
  beforeEach(() => {
    mockUseCredentials.mockReset()
    mockDelete.mockReset()
    // sonner toast store 为模块级全局状态，跨用例清理避免旧 toast 干扰断言
    toast.dismiss()
    mockUseCredentials.mockReturnValue({ data: [credential], isLoading: false, isError: false, error: null })
  })

  it('展示凭据元数据且不出现密码明文', () => {
    renderWithProviders(<CredentialsModal open initialProjectId="p1" onClose={vi.fn()} />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('凭据管理')).toBeInTheDocument()
    expect(screen.getByText('prod-ssh')).toBeInTheDocument()
    expect(screen.getByText('生产 SSH')).toBeInTheDocument()
    expect(screen.getByText('密码已保存')).toBeInTheDocument()
    expect(screen.queryByText(/password/i)).not.toBeInTheDocument()
  })

  it('空列表时给出下一步引导', () => {
    mockUseCredentials.mockReturnValue({ data: [], isLoading: false, isError: false, error: null })
    renderWithProviders(<CredentialsModal open initialProjectId="p1" onClose={vi.fn()} />)
    expect(screen.getByText(/暂无凭据/)).toBeInTheDocument()
  })

  it('加载失败时展示错误状态', () => {
    mockUseCredentials.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('网络错误'),
    })
    renderWithProviders(<CredentialsModal open initialProjectId="p1" onClose={vi.fn()} />)
    expect(screen.getByText('无法获取凭据列表')).toBeInTheDocument()
    expect(screen.getByText('网络错误')).toBeInTheDocument()
  })

  it('删除凭据需二次确认后调用接口', async () => {
    mockDelete.mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderWithProviders(<CredentialsModal open initialProjectId="p1" onClose={vi.fn()} />)

    // 行内删除按钮 → ConfirmDialog 二次确认；确认按钮文本就是「删除」
    await user.click(screen.getByRole('button', { name: '删除凭据 prod-ssh' }))
    await user.click(await screen.findByRole('button', { name: /^删\s*除$/ }))
    await waitFor(() =>
      expect(mockDelete).toHaveBeenCalledWith({ projectId: 'p1', credentialId: 'prod-ssh' }),
    )
  })

  it('删除成功给出 toast 提示，失败展示错误提示', async () => {
    mockDelete.mockResolvedValueOnce(undefined)
    const user = userEvent.setup()
    renderWithProviders(<CredentialsModal open initialProjectId="p1" onClose={vi.fn()} />)

    await user.click(screen.getByRole('button', { name: '删除凭据 prod-ssh' }))
    await user.click(await screen.findByRole('button', { name: /^删\s*除$/ }))
    expect(await screen.findByText('凭据 prod-ssh 已删除')).toBeInTheDocument()

    mockDelete.mockRejectedValueOnce(new Error('被服务器引用，无法删除'))
    await user.click(screen.getByRole('button', { name: '删除凭据 prod-ssh' }))
    await user.click(await screen.findByRole('button', { name: /^删\s*除$/ }))
    expect(await screen.findByText('被服务器引用，无法删除')).toBeInTheDocument()
  })

  it('点击新增凭据打开表单弹窗', async () => {
    const user = userEvent.setup()
    renderWithProviders(<CredentialsModal open initialProjectId="p1" onClose={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: /新增凭据/ }))
    await waitFor(() => expect(screen.getByPlaceholderText('prod-ssh')).toBeInTheDocument())
  })

  it('点击编辑凭据打开回填后的表单弹窗', async () => {
    const user = userEvent.setup()
    renderWithProviders(<CredentialsModal open initialProjectId="p1" onClose={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: '编辑凭据 prod-ssh' }))
    await waitFor(() => {
      const idInput = screen.getByDisplayValue('prod-ssh')
      expect(idInput).toBeDisabled()
      expect(screen.getByDisplayValue('生产 SSH')).toBeInTheDocument()
      expect(screen.getByText('编辑凭据：prod-ssh')).toBeInTheDocument()
    })
  })
})
