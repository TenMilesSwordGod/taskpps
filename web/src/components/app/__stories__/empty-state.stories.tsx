import type { Meta, StoryObj } from '@storybook/react-vite'
import { PlusIcon, SearchIcon } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { Button } from '@/components/ui/button'

/**
 * EmptyState 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 页面级空状态用非 compact（虚线边框 + 大留白），表格/弹窗内用 compact（无边框 + 小留白）；
 * - 操作按钮通过 action 传入，提醒调用方空状态必须给出下一步动作，而不是只显示“暂无数据”。
 */
const meta = {
  title: 'App/EmptyState 空状态',
  component: EmptyState,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '统一的空状态：标题 + 可选描述 + 图标 + 操作区。默认图标为 `InboxIcon`，可传入任意 lucide 图标组件；`compact` 用于弹窗、抽屉、表格单元格等空间受限处。',
      },
    },
  },
  argTypes: {
    title: { control: 'text', description: '标题' },
    description: { control: 'text', description: '描述' },
    compact: { control: 'boolean', description: '紧凑模式' },
    icon: { control: false, description: 'lucide 图标组件' },
    action: { control: false, description: '操作区内容' },
  },
  args: {
    title: '还没有流水线',
    description: '创建第一条流水线后，就可以在这里查看它的运行状态。',
    compact: false,
  },
} satisfies Meta<typeof EmptyState>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  render: (args) => (
    <div className="max-w-lg">
      <EmptyState {...args} />
    </div>
  ),
}

export const WithAction: Story = {
  name: '带操作按钮',
  render: (args) => (
    <div className="max-w-lg">
      <EmptyState
        {...args}
        action={
          <Button>
            <PlusIcon data-icon="inline-start" />
            新建流水线
          </Button>
        }
      />
    </div>
  ),
}

export const Compact: Story = {
  name: '紧凑模式',
  args: {
    compact: true,
    title: '没有匹配的结果',
    description: '调整筛选条件后重试。',
  },
  render: (args) => (
    <div className="max-w-sm">
      <EmptyState
        {...args}
        icon={SearchIcon}
        action={
          <Button size="sm" variant="outline">
            清空筛选
          </Button>
        }
      />
    </div>
  ),
}
