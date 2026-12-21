import type { Meta, StoryObj } from '@storybook/react-vite'
import { ErrorState } from '@/components/app/error-state'

/**
 * ErrorState 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 错误提示必须给出可执行的恢复动作：onRetry 会自动渲染带旋转图标的“重试”按钮，
 *   也可用 action 传入自定义操作（如“返回列表”）；
 * - 同时展示默认标题与自定义标题/描述，方便页面按场景覆盖文案。
 */
const meta = {
  title: 'App/ErrorState 错误提示',
  component: ErrorState,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '页面/区块级加载失败提示，基于 `Alert variant="destructive"` 实现。默认标题为“加载失败”，可传 `description` 说明原因、`onRetry` 渲染重试按钮（`retryLabel` 可改文案）、`action` 追加自定义操作。',
      },
    },
  },
  argTypes: {
    title: { control: 'text', description: '错误标题' },
    description: { control: 'text', description: '错误描述' },
    retryLabel: { control: 'text', description: '重试按钮文案' },
    onRetry: { control: false, description: '重试回调' },
    action: { control: false, description: '自定义操作区' },
  },
  args: {
    title: '加载运行记录失败',
    description: '请求超时：执行器在 10 秒内没有响应，请稍后重试或检查执行器状态。',
    retryLabel: '重试',
  },
} satisfies Meta<typeof ErrorState>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '仅提示',
  render: (args) => (
    <div className="max-w-2xl">
      <ErrorState {...args} />
    </div>
  ),
}

export const WithRetry: Story = {
  name: '带重试按钮',
  render: (args) => (
    <div className="max-w-2xl">
      <ErrorState {...args} onRetry={() => undefined} />
    </div>
  ),
}

export const DefaultTitle: Story = {
  name: '默认标题',
  args: {
    title: '加载失败',
    description: '无法获取流水线详情，请确认网络连接后重试。',
  },
  render: (args) => (
    <div className="max-w-2xl">
      <ErrorState {...args} onRetry={() => undefined} retryLabel="重新加载" />
    </div>
  ),
}
