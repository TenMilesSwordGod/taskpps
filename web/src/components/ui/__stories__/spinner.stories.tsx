import type { Meta, StoryObj } from '@storybook/react-vite'
import { Spinner } from '@/components/ui/spinner'
import { Button } from '@/components/ui/button'

/**
 * Spinner 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - Spinner 自身带 role=status 与 aria-label，堆叠在按钮/文本旁时由调用方传入 aria-hidden 避免重复播报，
 *   这里按业务组件（SubmitButton / PageLoader）的做法演示。
 */
const meta = {
  title: 'UI/Spinner 加载图标',
  component: Spinner,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '旋转加载图标（默认 size-4）。独立使用时自带 `role="status"` 与 `aria-label="Loading"`；放在按钮或已有文案旁时传入 `aria-hidden` 避免读屏重复播报。',
      },
    },
  },
  argTypes: {
    className: { control: 'text', description: '尺寸/颜色类' },
  },
} satisfies Meta<typeof Spinner>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
}

export const Sizes: Story = {
  name: '常见尺寸',
  render: () => (
    <div className="flex items-center gap-4">
      <Spinner className="size-3" />
      <Spinner className="size-4" />
      <Spinner className="size-5" />
      <Spinner className="size-8 text-primary" />
    </div>
  ),
}

export const InButton: Story = {
  name: '按钮内加载态',
  render: () => (
    <Button disabled>
      <Spinner data-icon="inline-start" aria-hidden="true" role="presentation" aria-label={undefined} />
      提交中…
    </Button>
  ),
}
