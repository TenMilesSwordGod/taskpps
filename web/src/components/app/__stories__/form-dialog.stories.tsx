import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useForm, FormProvider } from 'react-hook-form'
import { FormDialog } from '@/components/app/form-dialog'
import { FormField } from '@/components/form/form-field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

interface PipelineFormValues {
  name: string
  description: string
}

/**
 * FormDialog 演示壳（2026-12 新增）
 *
 * 为什么这么写：
 * - FormDialog 是受控弹窗（open/onOpenChange 由调用方管理），且表单字段依赖 FormProvider，
 *   所以 story 里用独立组件组合 useForm + FormProvider，模拟真实页面的用法；
 * - 弹窗默认关闭，通过按钮打开，避免 docs 页同时渲染多个 modal 遮罩阻挡阅读；
 * - 字段校验交给 react-hook-form（FormField rules），提交成功后关闭并重置表单，不访问任何 API。
 */
function FormDialogDemo({ pending = false, error }: { pending?: boolean; error?: string }) {
  const [open, setOpen] = useState(false)
  const form = useForm<PipelineFormValues>({
    defaultValues: { name: '', description: '' },
    mode: 'onTouched',
  })

  const handleSubmit = form.handleSubmit(() => {
    setOpen(false)
    form.reset()
  })

  return (
    <>
      <Button onClick={() => setOpen(true)}>新建流水线</Button>
      <FormProvider {...form}>
        <FormDialog
          open={open}
          onOpenChange={setOpen}
          title="新建流水线"
          description="填写流水线名称与用途，创建后可在详情页继续配置触发方式与任务。"
          submitLabel="创建流水线"
          pendingSubmitLabel="创建中…"
          pending={pending}
          error={error}
          onSubmit={handleSubmit}
        >
          <FormField
            name="name"
            label="流水线名称"
            required
            description="仅允许小写字母、数字和连字符。"
            rules={{
              required: '请输入流水线名称',
              pattern: {
                value: /^[a-z0-9-]+$/,
                message: '名称只能包含小写字母、数字和连字符',
              },
            }}
            render={({ field, id, invalid, describedBy }) => (
              <Input
                {...field}
                id={id}
                placeholder="例如：nightly-build"
                aria-invalid={invalid}
                aria-describedby={describedBy}
              />
            )}
          />
          <FormField
            name="description"
            label="用途说明"
            render={({ field, id, invalid, describedBy }) => (
              <Textarea
                {...field}
                id={id}
                placeholder="这条流水线负责什么？"
                aria-invalid={invalid}
                aria-describedby={describedBy}
              />
            )}
          />
        </FormDialog>
      </FormProvider>
    </>
  )
}

/**
 * FormDialog 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 覆盖空闲、提交中（pending）、表单级错误（error）三种状态；
 * - 字段级错误由 FormField + react-hook-form 展示，这里只需在 story 说明中提示交互方式。
 */
const meta: Meta<typeof FormDialog> = {
  title: 'App/FormDialog 表单弹窗',
  component: FormDialog,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '表单对话框：标题 + 描述 + 可滚动表单内容 + 取消/提交按钮。内置 `noValidate`（校验交给 react-hook-form + zod），`pending` 期间禁止关闭并禁用取消按钮，`error` 在表单顶部展示 `Alert` 级别错误。点击“新建流水线”按钮打开弹窗；不填名称直接提交可看到 FormField 的字段级校验。',
      },
    },
  },
  argTypes: {
    open: { control: false, description: '受控打开状态（由演示壳管理）' },
    onOpenChange: { control: false, description: '打开状态变化回调' },
    onSubmit: { control: false, description: '表单提交回调' },
    pending: { control: 'boolean', description: '提交中' },
    error: { control: 'text', description: '表单级错误信息' },
    size: {
      control: 'select',
      options: ['sm', 'md', 'lg', 'xl'],
      description: '弹窗宽度',
    },
  },
  args: {
    pending: false,
  },
} satisfies Meta<typeof FormDialog>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法（可体验字段校验）',
  render: () => <FormDialogDemo />,
}

export const Pending: Story = {
  name: '提交中',
  render: () => <FormDialogDemo pending />,
}

export const WithError: Story = {
  name: '表单级错误',
  render: () => <FormDialogDemo error="流水线名称已存在，请更换名称后重试。" />,
}
