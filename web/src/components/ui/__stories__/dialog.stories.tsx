import type { Meta, StoryObj } from '@storybook/react-vite'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

/**
 * Dialog 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 弹窗默认关闭、通过触发按钮打开，避免文档页一次性渲染多个 modal 遮罩而无法浏览；
 * - 每个示例都保留 DialogTitle + DialogDescription（a11y 硬性要求），
 *   复杂表单弹窗请使用业务封装的 FormDialog。
 */
const meta = {
  title: 'UI/Dialog 对话框',
  component: Dialog,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '模态对话框（Radix Dialog）。由 `DialogTrigger` 打开，内容区必须包含 `DialogTitle`；可选 `DialogDescription` 用于说明背景信息。`showCloseButton` 控制右上角关闭按钮。带表单的弹窗请使用 `FormDialog`，破坏性确认请使用 `ConfirmDialog` / `AlertDialog`。',
      },
    },
  },
  argTypes: {
    open: { control: 'boolean', description: '受控打开状态' },
  },
} satisfies Meta<typeof Dialog>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button>查看运行详情</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>运行详情</DialogTitle>
          <DialogDescription>
            本次运行于 2026-12-16 20:00 触发，共 4 个任务，其中 3 个成功、1 个失败。
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2">
            <span className="text-muted-foreground">触发分支</span>
            <span className="font-mono">main</span>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2">
            <span className="text-muted-foreground">耗时</span>
            <span>2 分 14 秒</span>
          </div>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">关闭</Button>
          </DialogClose>
          <Button>重新运行</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
}

export const WithoutCloseButton: Story = {
  name: '隐藏右上角关闭按钮',
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">查看说明</Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>关于定时触发</DialogTitle>
          <DialogDescription>
            定时触发按 Cron 表达式在服务端时间执行；修改表达式后需要保存流水线才会生效。
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button>我知道了</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
}
