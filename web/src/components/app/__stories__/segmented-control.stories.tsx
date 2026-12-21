import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { SegmentedControl } from '@/components/app/segmented-control'

/**
 * SegmentedControl 组件文档（v10 2026-12-18 新增）
 *
 * 为什么这样写：
 * - Apple 分段控件是本轮最重要的识别控件；story 展示 2 个与 5 个选项两种密度，验证胶囊轨道与选中 thumb；
 * - 同时演示 sm 尺寸（日志级别/紧凑筛选），键盘方向键与 aria-pressed 由官方 ToggleGroup 提供。
 */
const meta = {
  title: 'App/SegmentedControl 分段控件',
  component: SegmentedControl,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'Apple 胶囊分段控件，基于官方 ToggleGroup 单值模式。用于 2–5 个选项的视图切换/筛选；保持始终有选中值（再次点击当前项不会清空）。封装中仍用 aria-label 说明组用途。',
      },
    },
  },
  argTypes: {
    size: { control: 'select', options: ['sm', 'md'] },
    'aria-label': { control: 'text' },
  },
  args: {
    'aria-label': '时间范围',
    size: 'md',
    value: 'recent',
    onValueChange: () => {},
    options: [
      { value: 'daily', label: '近日' },
      { value: 'recent', label: '近十五次' },
    ],
  },
} satisfies Meta<typeof SegmentedControl>

export default meta
type Story = StoryObj<typeof meta>

function RangeDemo(args: React.ComponentProps<typeof SegmentedControl>) {
  const [value, setValue] = useState('recent')
  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        {...args}
        value={value}
        onValueChange={setValue}
        options={[
          { value: 'daily', label: '近日' },
          { value: 'recent', label: '近十五次' },
        ]}
      />
      <p className="text-xs text-muted-foreground">当前值：{value}</p>
    </div>
  )
}

export const Default: Story = {
  render: (args) => <RangeDemo {...args} />,
}

function StatusDemo(args: React.ComponentProps<typeof SegmentedControl>) {
  const [value, setValue] = useState('all')
  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        {...args}
        aria-label="按运行状态筛选"
        size="sm"
        value={value}
        onValueChange={setValue}
        options={[
          { value: 'all', label: '全部' },
          { value: 'running', label: '运行中' },
          { value: 'success', label: '成功' },
          { value: 'failed', label: '失败' },
          { value: 'cancelled', label: '已取消' },
        ]}
      />
      <p className="text-xs text-muted-foreground">当前值：{value}</p>
    </div>
  )
}

export const CompactFiveOptions: Story = {
  name: '紧凑 / 5 选项',
  render: (args) => <StatusDemo {...args} />,
}
