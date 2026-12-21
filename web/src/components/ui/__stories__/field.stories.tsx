import type { Meta, StoryObj } from '@storybook/react-vite'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

/**
 * Field 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - Field 家族负责标签、描述、错误与布局方向，是无表单库场景下组合输入控件的标准结构；
 * - 错误态必须同时设置 Field 的 `data-invalid` 与控件的 `aria-invalid`，
 *   并通过 `aria-describedby` 关联错误信息，这里按真实用法演示，避免只做视觉红色。
 */
const meta = {
  title: 'UI/Field 表单字段',
  component: Field,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '表单字段布局原语：`FieldGroup` 纵向排列字段，`Field` 控制纵向/横向布局，`FieldLabel` / `FieldDescription` / `FieldError` 负责标签与辅助信息。`data-invalid` 让标签变红，`data-disabled` 降低标签透明度；与 react-hook-form 集成请使用业务封装的 `FormField`。',
      },
    },
  },
  argTypes: {
    orientation: {
      control: 'select',
      options: ['vertical', 'horizontal', 'responsive'],
      description: '字段布局方向',
    },
  },
} satisfies Meta<typeof Field>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  render: () => (
    <FieldGroup className="max-w-sm">
      <Field>
        <FieldLabel htmlFor="field-name">流水线名称</FieldLabel>
        <Input id="field-name" placeholder="例如：nightly-build" />
        <FieldDescription>用于在流水线列表中唯一标识该流水线。</FieldDescription>
      </Field>
    </FieldGroup>
  ),
}

export const WithError: Story = {
  name: '校验失败',
  render: () => (
    <FieldGroup className="max-w-sm">
      <Field data-invalid>
        <FieldLabel htmlFor="field-invalid-name">流水线名称</FieldLabel>
        <Input
          id="field-invalid-name"
          aria-invalid
          aria-describedby="field-invalid-name-error"
          defaultValue="Nightly Build"
        />
        <FieldDescription>仅允许小写字母、数字和连字符。</FieldDescription>
        <FieldError id="field-invalid-name-error">
          名称只能包含小写字母、数字和连字符。
        </FieldError>
      </Field>
    </FieldGroup>
  ),
}

export const Disabled: Story = {
  name: '禁用状态',
  render: () => (
    <FieldGroup className="max-w-sm">
      <Field data-disabled>
        <FieldLabel htmlFor="field-disabled">所属项目</FieldLabel>
        <Input id="field-disabled" disabled defaultValue="taskpps" />
        <FieldDescription>项目归属创建后不可修改。</FieldDescription>
      </Field>
    </FieldGroup>
  ),
}

export const Horizontal: Story = {
  name: '横向布局（开关）',
  render: () => (
    <FieldGroup className="max-w-md">
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor="field-notify">运行通知</FieldLabel>
          <FieldDescription>任务失败时向负责人发送通知。</FieldDescription>
        </FieldContent>
        <Switch id="field-notify" defaultChecked />
      </Field>
    </FieldGroup>
  ),
}
