import type { Meta, StoryObj } from '@storybook/react-vite'
import { InboxIcon, PlusIcon } from 'lucide-react'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Button } from '@/components/ui/button'

/**
 * Empty 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - Empty 是空状态的原语组合；业务列表/页面请优先用 EmptyState（内置标题、描述、图标、操作与 compact 模式）；
 * - 示例同时展示 EmptyMedia 的 default 与 icon 两种变体，便于视觉走查。
 */
const meta = {
  title: 'UI/Empty 空状态',
  component: Empty,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '空状态布局原语，由 `EmptyHeader`（`EmptyMedia` + `EmptyTitle` + `EmptyDescription`）与 `EmptyContent` 组成。`EmptyMedia` 的 `variant="icon"` 会给图标加浅色底块。',
      },
    },
  },
} satisfies Meta<typeof Empty>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '带操作按钮',
  render: () => (
    <Empty className="max-w-lg border border-dashed border-border bg-muted/20">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <InboxIcon />
        </EmptyMedia>
        <EmptyTitle>还没有流水线</EmptyTitle>
        <EmptyDescription>创建第一条流水线后，就可以在这里查看它的运行状态。</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button>
          <PlusIcon data-icon="inline-start" />
          新建流水线
        </Button>
      </EmptyContent>
    </Empty>
  ),
}

export const Simple: Story = {
  name: '仅标题与描述',
  render: () => (
    <Empty className="max-w-lg border border-dashed border-border bg-muted/20">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <InboxIcon />
        </EmptyMedia>
        <EmptyTitle>暂无运行记录</EmptyTitle>
        <EmptyDescription>流水线运行后会在这里生成记录。</EmptyDescription>
      </EmptyHeader>
    </Empty>
  ),
}
