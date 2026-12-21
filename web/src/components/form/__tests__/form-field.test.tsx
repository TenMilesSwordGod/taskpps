import { describe, expect, it, vi } from 'vitest'
import { FormProvider, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { renderWithProviders, screen, userEvent, waitFor } from '@/test/render'
import { FormField } from '@/components/form/form-field'
import { Form } from '@/components/form/form'
import { Input } from '@/components/ui/input'
import { SubmitButton } from '@/components/app/submit-button'

const schema = z.object({
  name: z.string().min(1, '请输入名称').max(8, '名称最多 8 个字符'),
})
type Values = z.infer<typeof schema>

function TestForm({ onSubmit, pending = false }: { onSubmit: (values: Values) => void; pending?: boolean }) {
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: '' },
  })
  return (
    <FormProvider {...form}>
      <Form onSubmit={form.handleSubmit(onSubmit)}>
        <FormField
          name="name"
          label="名称"
          required
          description="用于展示的名称"
          render={({ field, id, invalid, describedBy }) => (
            <Input
              id={id}
              {...field}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
            />
          )}
        />
        <SubmitButton type="submit" pending={pending}>
          保存
        </SubmitButton>
      </Form>
    </FormProvider>
  )
}

describe('FormField + Form', () => {
  it('label 与输入框通过 id 关联并展示描述', () => {
    renderWithProviders(<TestForm onSubmit={vi.fn()} />)
    const input = screen.getByLabelText(/名称/)
    expect(input).toBeInTheDocument()
    expect(input).toHaveAccessibleDescription('用于展示的名称')
  })

  it('zod 校验失败时展示字段错误且不提交', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    renderWithProviders(<TestForm onSubmit={onSubmit} />)
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('请输入名称')).toBeInTheDocument()
    expect(screen.getByLabelText(/名称/)).toHaveAttribute('aria-invalid', 'true')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('合法输入提交解析后的值', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    renderWithProviders(<TestForm onSubmit={onSubmit} />)
    await user.type(screen.getByLabelText(/名称/), '生产部署')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ name: '生产部署' }, expect.anything()))
  })
})
