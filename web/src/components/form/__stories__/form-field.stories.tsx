import { useEffect } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { FormProvider, useForm } from 'react-hook-form'
import { FormField } from '@/components/form/form-field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface PipelineFormValues {
  name: string
  environment: string
}

/**
 * 表单集成演示（2026-12 新增）
 *
 * 为什么这么写：
 * - FormField 依赖 react-hook-form 的 FormContext，必须由 FormProvider 提供；
 * - 分别演示原生 Input 与受控 Select（value/onValueChange 与 field 映射），
 *   说明 FormField 不 clone 控件、而是把 id / invalid / describedBy 交给调用方显式绑定，避免语义混淆。
 */
function PipelineFormDemo() {
  const form = useForm<PipelineFormValues>({
    defaultValues: { name: '', environment: 'dev' },
  })

  return (
    <FormProvider {...form}>
      <form
        className="flex max-w-sm flex-col gap-4"
        noValidate
        onSubmit={form.handleSubmit(() => undefined)}
      >
        <FormField
          name="name"
          label="流水线名称"
          required
          description="仅允许小写字母、数字和连字符。"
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
          name="environment"
          label="所属环境"
          description="决定流水线发布的目标集群。"
          render={({ field, id, invalid, describedBy }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger
                id={id}
                className="w-full"
                aria-invalid={invalid}
                aria-describedby={describedBy}
              >
                <SelectValue placeholder="请选择所属环境" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="dev">开发环境</SelectItem>
                  <SelectItem value="staging">预发环境</SelectItem>
                  <SelectItem value="prod">生产环境</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
        />
        <Button type="submit" className="w-fit">
          保存
        </Button>
      </form>
    </FormProvider>
  )
}

/**
 * 校验失败演示（2026-12 新增）
 *
 * 为什么这么写：
 * - 用 setError 直接注入字段错误，静态展示 FieldError / aria-invalid / aria-describedby 的关联效果；
 * - 真实业务中错误来自 rules 或 zod resolver 的提交校验结果，展示结构完全一致。
 */
function ErrorFormDemo() {
  const form = useForm<{ name: string }>({ defaultValues: { name: 'Nightly Build' } })
  const { setError } = form

  useEffect(() => {
    setError('name', { type: 'manual', message: '名称只能包含小写字母、数字和连字符' })
  }, [setError])

  return (
    <FormProvider {...form}>
      <form className="flex max-w-sm flex-col gap-4" noValidate onSubmit={form.handleSubmit(() => undefined)}>
        <FormField
          name="name"
          label="流水线名称"
          required
          description="仅允许小写字母、数字和连字符。"
          rules={{ required: '请输入流水线名称' }}
          render={({ field, id, invalid, describedBy }) => (
            <Input
              {...field}
              id={id}
              aria-invalid={invalid}
              aria-describedby={describedBy}
            />
          )}
        />
        <Button type="submit" className="w-fit">
          保存
        </Button>
      </form>
    </FormProvider>
  )
}

/**
 * FormField 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - FormField 是 RHF + shadcn Field 的统一封装：自动生成 id、关联 label、渲染必填星号、
 *   描述与错误（role=alert），并把 invalid/describedBy 交给 render 回调绑定到具体控件；
 * - 控件由调用方在 render 中选择（Input / Select / Switch），避免对不同控件的 onChange 语义做隐式猜测。
 */
const meta: Meta<typeof FormField> = {
  title: 'Form/FormField 表单字段',
  component: FormField,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'react-hook-form 集成字段：通过 `useFormContext` 接管指定 `name`，自动生成稳定 id、绑定 FieldLabel、必填星号、描述与 FieldError（role=alert），并在 render 回调中提供 `field` / `fieldState` / `id` / `invalid` / `describedBy`。调用方必须把 `id`、`aria-invalid`、`aria-describedby` 传给输入控件。',
      },
    },
  },
  argTypes: {
    name: { control: 'text', description: '字段名（对应表单值路径）' },
    label: { control: 'text', description: '字段标签' },
    description: { control: 'text', description: '辅助描述' },
    required: { control: 'boolean', description: '是否显示必填星号' },
    orientation: {
      control: 'select',
      options: ['vertical', 'horizontal', 'responsive'],
      description: '布局方向',
    },
    hideLabel: { control: 'boolean', description: '标签仅对读屏可见' },
  },
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法（Input + Select）',
  render: () => <PipelineFormDemo />,
}

export const WithError: Story = {
  name: '校验失败',
  render: () => <ErrorFormDemo />,
}
