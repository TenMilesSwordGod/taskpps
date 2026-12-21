import type { Meta, StoryObj } from '@storybook/react-vite'
import { Input } from '@/components/ui/input'

/**
 * Input 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 业务中的输入框几乎都配合 Field/FormField 使用；这里保留纯 Input 的几种状态，
 *   方便单独检查边框、聚焦环、错误环与禁用透明度。
 */
const meta = {
  title: 'UI/Input 输入框',
  component: Input,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '单行文本输入框。`aria-invalid` 触发语义错误样式（红色边框与焦点环）；禁用态由 `disabled` 控制；与标签、描述、错误信息的关联请使用 `Field` 或 `FormField`。',
      },
    },
  },
  argTypes: {
    placeholder: { control: 'text', description: '占位文案' },
    disabled: { control: 'boolean', description: '禁用状态' },
    'aria-invalid': { control: 'boolean', description: '校验失败状态' },
  },
  args: {
    className: 'w-72',
    placeholder: '请输入流水线名称',
  },
} satisfies Meta<typeof Input>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
}

export const WithValue: Story = {
  name: '已填写',
  args: {
    defaultValue: 'nightly-build',
  },
}

export const Disabled: Story = {
  name: '禁用状态',
  args: {
    disabled: true,
    defaultValue: 'nightly-build',
  },
}

export const Invalid: Story = {
  name: '校验失败',
  args: {
    'aria-invalid': true,
    defaultValue: 'Nightly Build',
  },
}
