import type { Meta, StoryObj } from '@storybook/react-vite'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Skeleton 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - Skeleton 只负责占位动画，形状由调用方通过 className 决定；这里给出文本行、头像、按钮、
 *   卡片等典型组合，业务加载态优先复用这些形态，避免手写 animate-pulse。
 */
const meta = {
  title: 'UI/Skeleton 骨架屏',
  component: Skeleton,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '加载占位块，默认带脉冲动画（在 `prefers-reduced-motion` 下由全局样式收敛）。宽高、圆角通过 `className` 控制，例如 `h-4 w-32`、`size-10 rounded-full`。',
      },
    },
  },
  argTypes: {
    className: { control: 'text', description: '形状与尺寸（Tailwind 类）' },
  },
  args: {
    className: 'h-4 w-48',
  },
} satisfies Meta<typeof Skeleton>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础占位',
}

export const Shapes: Story = {
  name: '常见形状',
  render: (args) => (
    <div className="flex max-w-sm flex-col gap-4">
      <div className="flex items-center gap-3">
        <Skeleton className="size-10 rounded-full" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>
      <Skeleton className="h-8 w-28 rounded-lg" />
      <Skeleton className="h-24 w-full rounded-xl" />
      <Skeleton {...args} />
    </div>
  ),
}

export const CardLoading: Story = {
  name: '卡片加载态',
  render: () => (
    <div className="flex max-w-sm flex-col gap-4 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-5 w-14 rounded-full" />
      </div>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </div>
      <div className="flex items-center gap-2">
        <Skeleton className="h-8 w-24 rounded-lg" />
        <Skeleton className="h-8 w-20 rounded-lg" />
      </div>
    </div>
  ),
}
