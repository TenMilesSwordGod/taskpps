import type { Meta, StoryObj } from '@storybook/react-vite'
import { PageLoader } from '@/components/app/page-loader'

/**
 * PageLoader 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 页面/面板级加载态带 role=status 与 aria-live=polite，读屏可感知加载中；
 * - 示例放在带边框的容器里展示最小高度，实际使用时通常占满内容区。
 */
const meta = {
  title: 'App/PageLoader 页面加载态',
  component: PageLoader,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '页面或面板级加载占位：居中 Spinner + 可读文案，带 `role="status"` 与 `aria-live="polite"`。局部加载（表格/卡片）请使用 `Skeleton`。',
      },
    },
  },
  argTypes: {
    label: { control: 'text', description: '加载文案' },
  },
  args: {
    label: '加载中…',
  },
} satisfies Meta<typeof PageLoader>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  render: (args) => (
    <div className="max-w-lg rounded-xl border border-border bg-card">
      <PageLoader {...args} />
    </div>
  ),
}

export const CustomLabel: Story = {
  name: '自定义文案',
  args: {
    label: '正在加载运行日志…',
  },
  render: (args) => (
    <div className="max-w-lg rounded-xl border border-border bg-card">
      <PageLoader {...args} />
    </div>
  ),
}
