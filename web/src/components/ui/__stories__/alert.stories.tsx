import type { Meta, StoryObj } from '@storybook/react-vite'
import { CircleAlertIcon, InfoIcon, TerminalIcon } from 'lucide-react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

/**
 * Alert 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - Alert 默认是中性提示，destructive 用于错误/失败；带图标时由 `has-[>svg]` 自动切换为
 *   图标 + 文本两列布局，因此图标必须是 Alert 的直接子元素；
 * - 可恢复错误（带重试）请用 ErrorState，它组合了 Alert 与重试按钮。
 */
const meta = {
  title: 'UI/Alert 提示',
  component: Alert,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '页面内提示条（role=alert）。`variant="destructive"` 用于错误提示；`AlertAction` 可放置右上角操作；直接传入 lucide 图标即可获得两列布局。',
      },
    },
  },
  argTypes: {
    variant: {
      control: 'select',
      options: ['default', 'destructive'],
      description: '视觉变体',
    },
  },
  args: {
    variant: 'default',
  },
} satisfies Meta<typeof Alert>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '普通提示',
  render: (args) => (
    <Alert {...args} className="max-w-lg">
      <InfoIcon />
      <AlertTitle>定时任务已暂停</AlertTitle>
      <AlertDescription>流水线配置保存后，定时任务会自动恢复。</AlertDescription>
    </Alert>
  ),
}

export const Destructive: Story = {
  name: '错误提示',
  render: (args) => (
    <Alert {...args} variant="destructive" className="max-w-lg">
      <CircleAlertIcon />
      <AlertTitle>无法连接执行器</AlertTitle>
      <AlertDescription>执行器心跳已超时，请检查 agent 服务是否正常运行后重试。</AlertDescription>
    </Alert>
  ),
}

export const WithAction: Story = {
  name: '带操作按钮',
  render: (args) => (
    <Alert {...args} className="max-w-lg">
      <TerminalIcon />
      <AlertTitle>发现可用的新版本</AlertTitle>
      <AlertDescription>当前版本 0.1.0，新版本包含流水线并发执行的修复。</AlertDescription>
      <AlertAction>
        <Button size="xs" variant="outline">
          查看更新
        </Button>
      </AlertAction>
    </Alert>
  ),
}
