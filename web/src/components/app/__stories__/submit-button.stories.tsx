import type { Meta, StoryObj } from '@storybook/react-vite'
import { SaveIcon } from 'lucide-react'
import { SubmitButton } from '@/components/app/submit-button'

/**
 * SubmitButton 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - SubmitButton 是 Button 的业务封装：pending 时自动 disabled + aria-busy + Spinner，
 *   避免每个表单重复拼装加载态；
 * - 示例覆盖空闲、提交中、提交中替换文案、禁用等状态，供表单与弹窗场景对照。
 */
const meta = {
  title: 'App/SubmitButton 提交按钮',
  component: SubmitButton,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '提交按钮：在 Button 基础上增加 `pending` 与 `pendingText`。`pending` 为 true 时自动禁用、设置 `aria-busy` 并在左侧显示 Spinner；`pendingText` 用于把文案替换为“保存中…”。',
      },
    },
  },
  argTypes: {
    pending: { control: 'boolean', description: '是否正在提交' },
    pendingText: { control: 'text', description: '提交中替换的文案' },
    disabled: { control: 'boolean', description: '禁用状态' },
    variant: {
      control: 'select',
      options: ['default', 'outline', 'secondary', 'ghost', 'destructive', 'link'],
      description: '视觉变体',
    },
    children: { control: 'text', description: '按钮文案' },
  },
  args: {
    children: '保存',
    pending: false,
    pendingText: '保存中…',
  },
} satisfies Meta<typeof SubmitButton>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '空闲状态',
}

export const Pending: Story = {
  name: '提交中',
  args: {
    pending: true,
  },
}

export const PendingWithText: Story = {
  name: '提交中（替换文案）',
  args: {
    pending: true,
    pendingText: '正在保存流水线…',
  },
}

export const Disabled: Story = {
  name: '禁用状态',
  args: {
    disabled: true,
  },
}

export const WithIcon: Story = {
  name: '带图标提交',
  render: (args) => (
    <SubmitButton {...args}>
      <SaveIcon data-icon="inline-start" />
      保存
    </SubmitButton>
  ),
}
