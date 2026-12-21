import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { SearchField } from '@/components/app/search-field'

/**
 * SearchField 组件文档（v10 2026-12-18 新增）
 *
 * 为什么这样写：
 * - Apple 的搜索框是灰色胶囊 + 放大镜 + 可清除；这里演示受控值、默认清除（aria 可配）与自定义 clearLabel；
 * - 文档明确“不内置 debounce”，请求节奏留给业务，避免组件偷偷延迟用户输入。
 */
const meta = {
  title: 'App/SearchField 搜索框',
  component: SearchField,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'Apple 风格胶囊搜索框（官方 InputGroup + Addon）。受控 value/onValueChange；有值时出现清除按钮（aria-label 可配，如“清除搜索/清空搜索/清除筛选”）。组件不做 debounce，由业务控制请求节奏。',
      },
    },
  },
  argTypes: {
    placeholder: { control: 'text' },
    clearLabel: { control: 'text' },
    onClear: { action: 'cleared' },
  },
  args: {
    value: '',
    onValueChange: () => {},
    placeholder: '搜索流水线名称或文件',
    clearLabel: '清除搜索',
  },
} satisfies Meta<typeof SearchField>

export default meta
type Story = StoryObj<typeof meta>

function Controlled(args: React.ComponentProps<typeof SearchField>) {
  const [value, setValue] = useState('Web 前端')
  return (
    <div className="w-[360px]">
      <SearchField {...args} value={value} onValueChange={setValue} />
      <p className="mt-3 text-xs text-muted-foreground">当前值：{value || '（空）'}</p>
    </div>
  )
}

export const Default: Story = {
  render: (args) => <Controlled {...args} />,
}

export const Empty: Story = {
  name: '空值',
  render: (args) => {
    const EmptyField = () => {
      const [value, setValue] = useState('')
      return (
        <div className="w-[360px]">
          <SearchField {...args} value={value} onValueChange={setValue} />
        </div>
      )
    }
    return <EmptyField />
  },
}
