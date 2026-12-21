import type { Meta, StoryObj } from '@storybook/react-vite'
import { StatusBadge } from '@/components/app/status-badge'

const statuses = [
  'pending',
  'running',
  'success',
  'failed',
  'cancelled',
  'partial',
  'skipped',
] as const

/**
 * StatusBadge 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 一次性平铺全部 7 种状态，方便对比语义色与色点（不单靠颜色传达状态）；
 * - error 字段演示失败原因 Tooltip：trigger 是可聚焦元素，键盘 Tab 也可读出错误信息。
 */
const meta = {
  title: 'App/StatusBadge 状态徽章',
  component: StatusBadge,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '运行/任务状态徽章。内置 7 种状态的中文标签、语义色与色点，浅深主题自动适配。传入 `error` 时，徽章变为可聚焦触发器，悬浮或聚焦显示错误原因 Tooltip；错误原因不应只放在 Tooltip 中，列表页仍需提供可见的详情入口。',
      },
    },
  },
  argTypes: {
    status: {
      control: 'select',
      options: statuses,
      description: '运行/任务状态',
    },
    error: {
      control: 'text',
      description: '失败/异常原因；有值时悬浮或聚焦显示 Tooltip',
    },
  },
  args: {
    status: 'success',
    error: null,
  },
} satisfies Meta<typeof StatusBadge>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
}

export const AllStatuses: Story = {
  name: '全部状态',
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      {statuses.map((status) => (
        <StatusBadge key={status} status={status} />
      ))}
    </div>
  ),
}

export const WithError: Story = {
  name: '失败原因（Tooltip）',
  args: {
    status: 'failed',
    error: '执行器心跳超时：agent-2 在 20:02:14 之后未再上报，任务被标记为失败。',
  },
}

export const Partial: Story = {
  name: '部分完成',
  args: {
    status: 'partial',
  },
}
