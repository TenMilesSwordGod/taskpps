import type { Meta, StoryObj } from '@storybook/react-vite'
import { MoreHorizontalIcon } from 'lucide-react'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

/**
 * Card 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 必须使用完整的 Card 组合（Header/Title/Description/Action/Content/Footer），
 *   不把标题塞进 CardContent，保证间距与自动布局规则生效；
 * - 展示 default 与 sm 两种尺寸，对应页面汇总卡片与边栏紧凑卡片。
 */
const meta = {
  title: 'UI/Card 卡片',
  component: Card,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '卡片容器。`CardHeader` 内可并列 `CardTitle`、`CardDescription` 与 `CardAction`；`CardFooter` 自带顶部边框与浅底。`size="sm"` 缩小内边距，适合侧栏或密集列表。',
      },
    },
  },
  argTypes: {
    size: {
      control: 'select',
      options: ['default', 'sm'],
      description: '尺寸',
    },
  },
  args: {
    size: 'default',
  },
} satisfies Meta<typeof Card>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  render: (args) => (
    <Card {...args} className="max-w-md">
      <CardHeader>
        <CardTitle>nightly-build</CardTitle>
        <CardDescription>每日凌晨 2 点构建并发布到预发环境。</CardDescription>
        <CardAction>
          <Badge variant="secondary">已启用</Badge>
        </CardAction>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">最近运行</span>
            <span>2026-12-16 02:00</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">平均耗时</span>
            <span>2 分 14 秒</span>
          </div>
        </div>
      </CardContent>
      <CardFooter className="gap-2">
        <Button size="sm">立即运行</Button>
        <Button size="sm" variant="outline">
          查看详情
        </Button>
      </CardFooter>
    </Card>
  ),
}

export const Small: Story = {
  name: '紧凑尺寸',
  args: {
    size: 'sm',
  },
  render: (args) => (
    <Card {...args} className="max-w-xs">
      <CardHeader>
        <CardTitle>release-check</CardTitle>
        <CardDescription>发布前检查任务状态。</CardDescription>
        <CardAction>
          <Button size="icon-sm" variant="ghost" aria-label="更多操作">
            <MoreHorizontalIcon />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground">上次运行成功，共 4 个任务。</p>
      </CardContent>
    </Card>
  ),
}
