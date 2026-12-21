import type { Meta, StoryObj } from '@storybook/react-vite'
import { TriangleAlertIcon } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

/**
 * AlertDialog 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - AlertDialog 用于不可逆/高风险的确认，必须阻断其他交互并包含 Description；
 * - 业务里更常用 ConfirmDialog（内置异步 pending 与表单场景），这里展示底层原语，
 *   覆盖普通确认与破坏性确认两种按钮语义。
 */
const meta = {
  title: 'UI/AlertDialog 确认对话框',
  component: AlertDialog,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '不可逆操作的确认对话框（Radix AlertDialog）。与 Dialog 不同，它不允许点击遮罩关闭，必须明确选择操作。`AlertDialogAction` 支持 Button 的 `variant`（如 `destructive`），`AlertDialogContent` 支持 `size="sm"`。异步确认、提交中禁用等能力请使用 `ConfirmDialog`。',
      },
    },
  },
} satisfies Meta<typeof AlertDialog>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '普通确认',
  render: () => (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline">停止流水线</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>停止正在运行的流水线？</AlertDialogTitle>
          <AlertDialogDescription>
            停止后正在执行的任务会被中断，已完成的步骤结果仍然保留，可在运行记录中查看。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction>停止流水线</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ),
}

export const Destructive: Story = {
  name: '破坏性确认（带图标）',
  render: () => (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="destructive">删除流水线</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia>
            <TriangleAlertIcon />
          </AlertDialogMedia>
          <AlertDialogTitle>删除流水线？</AlertDialogTitle>
          <AlertDialogDescription>
            删除后流水线配置、运行记录与关联的定时任务都将不可恢复，请确认后继续。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction variant="destructive">确认删除</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ),
}
