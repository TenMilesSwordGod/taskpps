import type { Meta, StoryObj } from '@storybook/react-vite'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/**
 * Select 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - SelectItem 必须放在 SelectGroup 内（shadcn 组合规则），因此所有示例都按
 *   SelectTrigger + SelectContent + SelectGroup + SelectItem 的完整结构书写；
 * - 错误态通过 SelectTrigger 的 `aria-invalid` 展示，禁用态通过根组件的 `disabled` 控制。
 */
const meta = {
  title: 'UI/Select 选择器',
  component: Select,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '单选下拉选择器（Radix Select）。选项较少时使用；选项较多或需要搜索时请使用业务封装的 `Combobox`。错误态给 `SelectTrigger` 设置 `aria-invalid`，禁用态给根组件设置 `disabled`。',
      },
    },
  },
} satisfies Meta<typeof Select>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  render: () => (
    <Select defaultValue="running">
      <SelectTrigger className="w-64" aria-label="运行状态">
        <SelectValue placeholder="选择运行状态" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>运行状态</SelectLabel>
          <SelectItem value="pending">等待中</SelectItem>
          <SelectItem value="running">运行中</SelectItem>
          <SelectItem value="success">成功</SelectItem>
          <SelectItem value="failed">失败</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  ),
}

export const Placeholder: Story = {
  name: '未选择',
  render: () => (
    <Select>
      <SelectTrigger className="w-64" aria-label="所属环境">
        <SelectValue placeholder="请选择所属环境" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectItem value="dev">开发环境</SelectItem>
          <SelectItem value="staging">预发环境</SelectItem>
          <SelectItem value="prod">生产环境</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  ),
}

export const Disabled: Story = {
  name: '禁用状态',
  render: () => (
    <Select defaultValue="prod" disabled>
      <SelectTrigger className="w-64" aria-label="所属环境">
        <SelectValue placeholder="请选择所属环境" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectItem value="dev">开发环境</SelectItem>
          <SelectItem value="prod">生产环境</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  ),
}

export const Invalid: Story = {
  name: '校验失败',
  render: () => (
    <div className="flex flex-col gap-1.5">
      <Select defaultValue="failed">
        <SelectTrigger className="w-64" aria-label="运行状态" aria-invalid>
          <SelectValue placeholder="选择运行状态" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="pending">等待中</SelectItem>
            <SelectItem value="failed">失败</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
      <p className="text-sm text-destructive">请选择一个有效的运行状态。</p>
    </div>
  ),
}

export const Small: Story = {
  name: '小尺寸',
  render: () => (
    <Select defaultValue="dev">
      <SelectTrigger className="w-48" size="sm" aria-label="所属环境">
        <SelectValue placeholder="请选择所属环境" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectItem value="dev">开发环境</SelectItem>
          <SelectItem value="staging">预发环境</SelectItem>
          <SelectItem value="prod">生产环境</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  ),
}
