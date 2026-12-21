import type { Meta, StoryObj } from '@storybook/react-vite'
import { CircleHelpIcon, CopyIcon } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Button } from '@/components/ui/button'

/**
 * Tooltip 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 全局 TooltipProvider 已由 .storybook/preview.tsx 提供（与 src/main.tsx 一致），story 内无需重复包裹；
 * - 触发元素必须是可聚焦控件（Button 或带 aria-label 的图标按钮），保证键盘用户也能看到提示。
 */
const meta = {
  title: 'UI/Tooltip 文字提示',
  component: Tooltip,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '悬停/聚焦提示（Radix Tooltip）。触发元素使用 `asChild` 复用 Button 等控件的语义；`TooltipContent` 支持 `side`（top/right/bottom/left）与 `sideOffset`。全局已挂载 `TooltipProvider`（delayDuration=0）。',
      },
    },
  },
} satisfies Meta<typeof Tooltip>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  render: () => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline">悬停查看说明</Button>
      </TooltipTrigger>
      <TooltipContent>运行成功后会自动刷新流水线状态。</TooltipContent>
    </Tooltip>
  ),
}

export const Sides: Story = {
  name: '四个方向',
  render: () => (
    <div className="flex flex-wrap items-center gap-3 py-10">
      {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
        <Tooltip key={side}>
          <TooltipTrigger asChild>
            <Button variant="outline" size="sm">
              {side}
            </Button>
          </TooltipTrigger>
          <TooltipContent side={side}>提示方向：{side}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  ),
}

export const IconTrigger: Story = {
  name: '图标按钮触发',
  render: () => (
    <div className="flex items-center gap-2">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="复制运行 ID">
            <CopyIcon />
          </Button>
        </TooltipTrigger>
        <TooltipContent>复制运行 ID</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="帮助">
            <CircleHelpIcon />
          </Button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs whitespace-normal">
          Cron 表达式使用服务端时区，修改后需要保存流水线才会重新调度。
        </TooltipContent>
      </Tooltip>
    </div>
  ),
}
