import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { renderWithProviders, screen, userEvent, waitFor } from '@/test/render'
import { ConfirmDialog } from '@/components/app/confirm-dialog'
import { FormDialog } from '@/components/app/form-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

describe('ConfirmDialog', () => {
  it('打开后展示标题/描述，取消不触发确认', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    renderWithProviders(
      <ConfirmDialog
        trigger={<Button variant="outline">删除</Button>}
        title="删除流水线"
        description="删除后不可恢复。"
        confirmLabel="确认删除"
        destructive
        onConfirm={onConfirm}
      />,
    )
    await user.click(screen.getByRole('button', { name: '删除' }))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(screen.getByText('删除后不可恢复。')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('异步确认成功后关闭并只调用一次', async () => {
    const user = userEvent.setup()
    let resolveConfirm!: () => void
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveConfirm = resolve
        }),
    )
    renderWithProviders(
      <ConfirmDialog
        trigger={<Button>停用</Button>}
        title="停用节点"
        onConfirm={onConfirm}
        confirmLabel="确认停用"
      />,
    )
    await user.click(screen.getByRole('button', { name: '停用' }))
    const confirm = screen.getByRole('button', { name: /确认停用/ })
    await user.click(confirm)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    // pending 期间再次点击无效
    await user.click(confirm)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    resolveConfirm()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('异步确认失败时保持打开，便于重试', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(undefined)
    renderWithProviders(
      <ConfirmDialog
        trigger={<Button>提交</Button>}
        title="确认提交"
        onConfirm={onConfirm}
        confirmLabel="确定"
      />,
    )
    await user.click(screen.getByRole('button', { name: '提交' }))
    await user.click(screen.getByRole('button', { name: '确定' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: /确定/ })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: /确定/ }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(onConfirm).toHaveBeenCalledTimes(2)
  })
})

describe('FormDialog', () => {
  function Harness({ pending = false }: { pending?: boolean }) {
    const [open, setOpen] = useState(false)
    return (
      <>
        <Button onClick={() => setOpen(true)}>打开表单</Button>
        <FormDialog
          open={open}
          onOpenChange={setOpen}
          title="新建文件夹"
          description="填写文件夹名称。"
          pending={pending}
          error={pending ? '服务暂不可用' : undefined}
          onSubmit={(event) => {
            event.preventDefault()
            setOpen(false)
          }}
          submitLabel="创建"
        >
          <Input aria-label="文件夹名称" placeholder="例如 production" />
        </FormDialog>
      </>
    )
  }

  it('渲染标题/描述/字段，提交回调关闭弹窗', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness />)
    await user.click(screen.getByRole('button', { name: '打开表单' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '新建文件夹' })).toBeInTheDocument()
    expect(screen.getByText('填写文件夹名称。')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('pending 时禁用取消/提交并展示表单级错误', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Harness pending />)
    await user.click(screen.getByRole('button', { name: '打开表单' }))
    expect(screen.getByText('服务暂不可用')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /创建/ })).toBeDisabled()
  })
})
