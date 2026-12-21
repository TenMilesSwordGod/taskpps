import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, waitFor, userEvent } from '@/test/render'
import CredentialFormModal from '../CredentialFormModal'
import type { CredentialView } from '@/types'

const mockCreate = vi.fn()
const mockUpdate = vi.fn()

vi.mock('@/api/credentials', () => ({
  useCreateCredential: () => ({ mutateAsync: mockCreate, isPending: false }),
  useUpdateCredential: () => ({ mutateAsync: mockUpdate, isPending: false }),
}))

const editCredential: CredentialView = {
  id: 'prod-ssh',
  name: '生产 SSH',
  description: '生产机',
  type: 'ssh-username-password',
  username: 'deploy',
  key_path: '',
  has_password: true,
  has_passphrase: false,
  source_file: 'credentials/prod-ssh.yaml',
  project_id: 'p1',
}

describe('<CredentialFormModal />', () => {
  beforeEach(() => {
    mockCreate.mockReset()
    mockUpdate.mockReset()
  })

  it('新增密码认证凭据：提交项目/ID/密码并回调 onSaved', async () => {
    mockCreate.mockResolvedValue({ id: 'new-cred' })
    const onClose = vi.fn()
    const onSaved = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(
      <CredentialFormModal open projectId="p1" onClose={onClose} onSaved={onSaved} />,
    )

    await user.type(screen.getByPlaceholderText('prod-ssh'), 'new-cred')
    await user.type(screen.getByPlaceholderText('登录密码'), 'secret')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect(mockCreate.mock.calls[0][0]).toMatchObject({
      project_id: 'p1',
      id: 'new-cred',
      type: 'ssh-username-password',
      password: 'secret',
    })
    expect(onSaved).toHaveBeenCalledWith('new-cred')
    expect(onClose).toHaveBeenCalled()
  })

  it('新增：空提交展示 zod 必填错误且不发请求', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <CredentialFormModal open projectId="p1" onClose={vi.fn()} />,
    )

    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    expect(await screen.findByText('请输入凭据 ID')).toBeInTheDocument()
    expect(await screen.findByText('请输入密码')).toBeInTheDocument()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('新增：切换为私钥认证后显示私钥路径并提交 key_path', async () => {
    mockCreate.mockResolvedValue({ id: 'key-cred' })
    const user = userEvent.setup()
    renderWithProviders(
      <CredentialFormModal open projectId="p1" onClose={vi.fn()} />,
    )

    await user.click(screen.getByRole('combobox', { name: '认证方式' }))
    await user.click(await screen.findByRole('option', { name: /SSH 私钥/ }))
    expect(screen.queryByPlaceholderText('登录密码')).not.toBeInTheDocument()

    await user.type(screen.getByPlaceholderText('prod-ssh'), 'key-cred')
    await user.type(screen.getByPlaceholderText('/home/deploy/.ssh/id_rsa'), '/root/.ssh/id_rsa')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    const payload = mockCreate.mock.calls[0][0]
    expect(payload).toMatchObject({
      project_id: 'p1',
      id: 'key-cred',
      type: 'ssh-key',
      key_path: '/root/.ssh/id_rsa',
    })
  })

  it('编辑：密码留空提交时不修改原密码，ID 禁用且回填名称/描述', async () => {
    mockUpdate.mockResolvedValue({})
    const user = userEvent.setup()
    renderWithProviders(
      <CredentialFormModal open projectId="p1" credential={editCredential} onClose={vi.fn()} />,
    )

    expect(screen.getByDisplayValue('prod-ssh')).toBeDisabled()
    expect(screen.getByDisplayValue('生产 SSH')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('留空保持原密码')).toHaveValue('')

    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    const call = mockUpdate.mock.calls[0][0]
    expect(call.projectId).toBe('p1')
    expect(call.credentialId).toBe('prod-ssh')
    expect(call.payload.password).toBeUndefined()
    expect(call.payload.key_path).toBe('')
  })

  it('编辑：输入新密码时覆盖提交', async () => {
    mockUpdate.mockResolvedValue({})
    const user = userEvent.setup()
    renderWithProviders(
      <CredentialFormModal open projectId="p1" credential={editCredential} onClose={vi.fn()} />,
    )

    await user.type(screen.getByPlaceholderText('留空保持原密码'), 'new-secret')
    await user.click(screen.getByRole('button', { name: /保\s*存/ }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate.mock.calls[0][0].payload.password).toBe('new-secret')
  })
})
