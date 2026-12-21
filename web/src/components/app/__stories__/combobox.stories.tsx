import { useState, type ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Combobox, type ComboboxOption } from '@/components/app/combobox'

/**
 * 选项数据（2026-12 新增）
 *
 * 为什么这么写：
 * - 同时包含分组（项目/文件夹）、关键字（keywords，不显示但可被搜索）与禁用项，
 *   覆盖 Combobox 的分组保持顺序、额外搜索词与禁用选项能力。
 */
const options: ComboboxOption[] = [
  { value: 'taskpps', label: 'taskpps', group: '项目', keywords: ['主项目'] },
  { value: 'taskpps-web', label: 'taskpps-web', group: '项目', keywords: ['前端'] },
  { value: 'folder-core', label: 'core', group: '文件夹', keywords: ['核心模块'] },
  { value: 'folder-legacy', label: 'legacy（归档）', group: '文件夹', disabled: true },
]

/**
 * 受控选择器演示壳（2026-12 新增）
 *
 * 为什么这么写：
 * - Combobox 是受控组件（value + onChange），story 里用本地 state 承接选择结果；
 * - 下方展示当前值，方便确认“选择/清空/禁用”后的行为，不依赖任何外部状态。
 */
function ComboboxDemo(props: ComponentProps<typeof Combobox>) {
  const [value, setValue] = useState(props.value ?? '')

  return (
    <div className="flex w-80 flex-col gap-2">
      <Combobox {...props} value={value} onChange={setValue} />
      <p className="text-xs text-muted-foreground">当前值：{value || '（空）'}</p>
    </div>
  )
}

/**
 * Combobox 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 覆盖默认、已选择（可清空）、禁用、校验失败、无匹配选项等状态；
 * - 搜索、分组、键盘选择由 Popover + Command 提供，story 不做额外封装以保持与业务一致。
 */
const meta = {
  title: 'App/Combobox 可搜索选择器',
  component: Combobox,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '可搜索单选选择器（Popover + Command）。支持按分组渲染选项、隐藏搜索关键字（`keywords`）、禁用单个选项、清空已选值（`clearable`）与错误态（`aria-invalid`）。选项很多或需要搜索时优先于 Select 使用。open 状态由组件内部管理。',
      },
    },
  },
  argTypes: {
    options: { control: 'object', description: '选项列表（value / label / group / disabled / keywords）' },
    value: { control: 'text', description: '当前选中值（初始值）' },
    placeholder: { control: 'text', description: '未选择时的占位文案' },
    searchPlaceholder: { control: 'text', description: '搜索框占位文案' },
    emptyText: { control: 'text', description: '无匹配选项时的文案' },
    disabled: { control: 'boolean', description: '禁用状态' },
    clearable: { control: 'boolean', description: '是否允许清空已选值' },
    onChange: { control: false, description: '选择变化回调（由演示壳接管）' },
  },
  args: {
    options,
    placeholder: '选择所属项目',
    searchPlaceholder: '搜索项目或文件夹…',
    emptyText: '没有匹配的选项',
    disabled: false,
    clearable: false,
    onChange: () => undefined,
  },
} satisfies Meta<typeof Combobox>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  render: (args) => <ComboboxDemo {...args} />,
}

export const Clearable: Story = {
  name: '已选择且可清空',
  args: {
    value: 'taskpps',
    clearable: true,
  },
  render: (args) => <ComboboxDemo {...args} />,
}

export const Disabled: Story = {
  name: '禁用状态',
  args: {
    value: 'taskpps',
    disabled: true,
  },
  render: (args) => <ComboboxDemo {...args} />,
}

export const Invalid: Story = {
  name: '校验失败',
  args: {
    'aria-invalid': true,
    placeholder: '请选择所属项目',
  },
  render: (args) => (
    <div className="flex flex-col gap-1.5">
      <ComboboxDemo {...args} />
      <p className="text-sm text-destructive">请选择一个所属项目。</p>
    </div>
  ),
}

export const EmptyOptions: Story = {
  name: '无匹配选项',
  args: {
    options: [],
  },
  render: (args) => <ComboboxDemo {...args} />,
}
