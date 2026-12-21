import type { Meta, StoryObj } from '@storybook/react-vite'
import { ConfirmDialog } from '@/components/app/confirm-dialog'
import { Button } from '@/components/ui/button'

/**
 * ConfirmDialog 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 业务确认统一走 ConfirmDialog：内置受控/非受控两种模式与异步 pending；
 * - 示例中的 onConfirm 用 800ms 定时器模拟异步请求（不访问任何真实 API），
 *   点击确认后可看到 Spinner、取消按钮禁用、Esc/遮罩不可关闭的真实交互。
 */
const meta = {
  title: 'App/ConfirmDialog 确认弹窗',
  component: ConfirmDialog,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '确认对话框：基于 `AlertDialog` 封装。`onConfirm` 支持返回 Promise——等待期间保持打开、显示 Spinner 并禁止关闭，resolve 后自动关闭；reject 时保持打开供用户重试（错误提示由调用方负责）。`destructive` 用于删除等破坏性操作，`confirmDisabled` 可临时禁用确认按钮。',
      },
    },
  },
  argTypes: {
    title: { control: 'text', description: '标题' },
    description: { control: 'text', description: '说明文案' },
    confirmLabel: { control: 'text', description: '确认按钮文案' },
    cancelLabel: { control: 'text', description: '取消按钮文案' },
    destructive: { control: 'boolean', description: '破坏性操作样式' },
    confirmDisabled: { control: 'boolean', description: '禁用确认按钮' },
    onConfirm: { control: false, description: '确认回调（支持异步）' },
    trigger: { control: false, description: '触发元素' },
  },
  args: {
    title: '确认发布到生产环境？',
    description: '发布后生产环境将立即切换到新版本，请确认已完成预发验证。',
    confirmLabel: '确认发布',
    cancelLabel: '取消',
    destructive: false,
    confirmDisabled: false,
    // 组件要求 onConfirm 必传；默认给空实现，各 story 的 render 会替换成带演示延迟的版本。
    onConfirm: () => undefined,
  },
} satisfies Meta<typeof ConfirmDialog>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '异步确认（含提交中状态）',
  render: (args) => (
    <ConfirmDialog
      {...args}
      trigger={<Button>发布到生产环境</Button>}
      onConfirm={async () => {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 800)
        })
      }}
    />
  ),
}

export const Destructive: Story = {
  name: '破坏性确认',
  args: {
    title: '删除流水线？',
    description: '删除后流水线配置、运行记录与定时任务都将不可恢复。',
    confirmLabel: '删除',
    destructive: true,
  },
  render: (args) => (
    <ConfirmDialog
      {...args}
      trigger={<Button variant="destructive">删除流水线</Button>}
      onConfirm={async () => {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 800)
        })
      }}
    />
  ),
}

export const ConfirmDisabled: Story = {
  name: '禁用确认按钮',
  args: {
    title: '归档流水线？',
    description: '当前有任务正在运行，需等待任务结束后才能归档。',
    confirmLabel: '归档',
    confirmDisabled: true,
  },
  render: (args) => (
    <ConfirmDialog
      {...args}
      trigger={<Button variant="outline">归档流水线</Button>}
      onConfirm={() => undefined}
    />
  ),
}
