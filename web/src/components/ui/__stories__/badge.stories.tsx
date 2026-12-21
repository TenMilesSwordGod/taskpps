import type { Meta, StoryObj } from '@storybook/react-vite'
import { CheckIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'

/**
 * Badge 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 状态类徽章（成功/失败/运行中）在业务里由 StatusBadge 封装，这里只展示 Badge 自身的基础变体，
 *   避免文档里出现两套状态样式造成误用。
 */
const meta = {
  title: 'UI/Badge 徽章',
  component: Badge,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '短文本状态/标签徽章，提供 `default` / `secondary` / `destructive` / `outline` / `ghost` / `link` 六种变体。业务中的运行状态请优先使用 `StatusBadge`，它内置了色点与无障碍语义。',
      },
    },
  },
  argTypes: {
    variant: {
      control: 'select',
      options: ['default', 'secondary', 'destructive', 'outline', 'ghost', 'link'],
      description: '视觉变体',
    },
    children: { control: 'text', description: '徽章文本' },
  },
  args: {
    children: '默认徽章',
    variant: 'default',
  },
} satisfies Meta<typeof Badge>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
}

export const Variants: Story = {
  name: '全部变体',
  render: (args) => (
    <div className="flex flex-wrap items-center gap-2">
      {(['default', 'secondary', 'destructive', 'outline', 'ghost', 'link'] as const).map(
        (variant) => (
          <Badge key={variant} {...args} variant={variant}>
            {variant}
          </Badge>
        ),
      )}
    </div>
  ),
}

export const WithIcon: Story = {
  name: '带图标',
  render: (args) => (
    <div className="flex flex-wrap items-center gap-2">
      <Badge {...args} variant="secondary">
        <CheckIcon data-icon="inline-start" />
        已校验
      </Badge>
      <Badge {...args} variant="outline">
        3 个任务
      </Badge>
    </div>
  ),
}
