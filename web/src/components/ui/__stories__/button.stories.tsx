import type { Meta, StoryObj } from '@storybook/react-vite'
import { PlusIcon, SaveIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Button 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 用一个 story 循环展示全部视觉变体，方便设计走查时对比主/次/危险操作的层级；
 * - 图标使用 lucide 对象并通过 data-icon 传给 Button（组件样式负责尺寸），与业务用法一致。
 */
const meta = {
  title: 'UI/Button 按钮',
  component: Button,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '基础按钮。支持 `default` / `outline` / `secondary` / `ghost` / `destructive` / `link` 六种变体与 `xs` 到 `icon-lg` 的尺寸。按钮本身不内置加载态，提交场景请使用业务封装的 `SubmitButton`（组合 Spinner 并设置 `aria-busy`）。',
      },
    },
  },
  argTypes: {
    variant: {
      control: 'select',
      options: ['default', 'outline', 'secondary', 'ghost', 'destructive', 'link'],
      description: '视觉变体',
    },
    size: {
      control: 'select',
      options: ['default', 'xs', 'sm', 'lg', 'icon', 'icon-xs', 'icon-sm', 'icon-lg'],
      description: '尺寸',
    },
    disabled: { control: 'boolean', description: '禁用状态' },
    children: { control: 'text', description: '按钮内容' },
  },
  args: {
    children: '新建流水线',
    variant: 'default',
    size: 'default',
    disabled: false,
  },
} satisfies Meta<typeof Button>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
}

export const Variants: Story = {
  name: '全部变体',
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      {(['default', 'outline', 'secondary', 'ghost', 'destructive', 'link'] as const).map(
        (variant) => (
          <Button key={variant} {...args} variant={variant}>
            {variant}
          </Button>
        ),
      )}
    </div>
  ),
}

export const Sizes: Story = {
  name: '全部尺寸',
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      {(['xs', 'sm', 'default', 'lg'] as const).map((size) => (
        <Button key={size} {...args} size={size}>
          {size}
        </Button>
      ))}
    </div>
  ),
}

export const Disabled: Story = {
  name: '禁用状态',
  args: {
    disabled: true,
  },
}

export const WithIcon: Story = {
  name: '带图标',
  render: (args) => (
    <div className="flex flex-wrap items-center gap-3">
      <Button {...args}>
        <PlusIcon data-icon="inline-start" />
        新建流水线
      </Button>
      <Button {...args} variant="outline">
        <SaveIcon data-icon="inline-start" />
        保存草稿
      </Button>
      <Button {...args} variant="destructive">
        <Trash2Icon data-icon="inline-start" />
        删除
      </Button>
      <Button {...args} variant="outline" size="icon" aria-label="新建">
        <PlusIcon />
      </Button>
    </div>
  ),
}
