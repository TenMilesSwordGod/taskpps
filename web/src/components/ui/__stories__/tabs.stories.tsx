import type { Meta, StoryObj } from '@storybook/react-vite'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

/**
 * Tabs 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - TabsTrigger 必须位于 TabsList 内，TabsContent 通过 value 与 trigger 对应；
 * - v6 (2026-12): 默认与 line 两种 TabsList 都统一为编辑式下划线标签；默认变体带整行发丝底线，line 变体更紧凑。
 */
const meta = {
  title: 'UI/Tabs 标签页',
  component: Tabs,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '标签页切换（Radix Tabs）。v6 起 `TabsList` 的 `default`（带整行发丝底线的下划线标签）与 `line`（紧凑下划线）两种变体都用 2px 墨蓝下划线 + 深色文字标记当前项，对齐 Vercel Deployments 顶部标签；`Tabs` 支持 `orientation="vertical"`。触发器禁用使用 `disabled`。',
      },
    },
  },
  argTypes: {
    orientation: {
      control: 'select',
      options: ['horizontal', 'vertical'],
      description: '排列方向',
    },
  },
} satisfies Meta<typeof Tabs>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  render: () => (
    <Tabs defaultValue="overview" className="w-full max-w-md">
      <TabsList>
        <TabsTrigger value="overview">概览</TabsTrigger>
        <TabsTrigger value="tasks">任务</TabsTrigger>
        <TabsTrigger value="logs">日志</TabsTrigger>
      </TabsList>
      <TabsContent value="overview">
        <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
          流水线 nightly-build 最近一次运行成功，耗时 2 分 14 秒。
        </div>
      </TabsContent>
      <TabsContent value="tasks">
        <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
          共 4 个任务：3 个成功，1 个失败。
        </div>
      </TabsContent>
      <TabsContent value="logs">
        <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
          日志按时间倒序展示，支持关键字过滤。
        </div>
      </TabsContent>
    </Tabs>
  ),
}

export const Line: Story = {
  name: '下划线样式',
  render: () => (
    <Tabs defaultValue="config" className="w-full max-w-md">
      <TabsList variant="line">
        <TabsTrigger value="config">配置</TabsTrigger>
        <TabsTrigger value="history">历史</TabsTrigger>
        <TabsTrigger value="permission">权限</TabsTrigger>
      </TabsList>
      <TabsContent value="config">
        <p className="py-2 text-sm text-muted-foreground">编辑流水线的触发方式与参数。</p>
      </TabsContent>
      <TabsContent value="history">
        <p className="py-2 text-sm text-muted-foreground">查看最近的运行与修改记录。</p>
      </TabsContent>
      <TabsContent value="permission">
        <p className="py-2 text-sm text-muted-foreground">管理谁可以查看或触发该流水线。</p>
      </TabsContent>
    </Tabs>
  ),
}

export const DisabledTrigger: Story = {
  name: '禁用某个标签',
  render: () => (
    <Tabs defaultValue="basic" className="w-full max-w-md">
      <TabsList>
        <TabsTrigger value="basic">基本信息</TabsTrigger>
        <TabsTrigger value="advanced" disabled>
          高级设置
        </TabsTrigger>
        <TabsTrigger value="danger">危险操作</TabsTrigger>
      </TabsList>
      <TabsContent value="basic">
        <p className="py-2 text-sm text-muted-foreground">名称、描述与所属项目。</p>
      </TabsContent>
      <TabsContent value="danger">
        <p className="py-2 text-sm text-muted-foreground">删除流水线或转移归属。</p>
      </TabsContent>
    </Tabs>
  ),
}
