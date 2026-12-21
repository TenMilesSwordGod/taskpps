import type { Meta, StoryObj } from '@storybook/react-vite'
import { DetailList, type DetailListItem } from '@/components/app/detail-list'

const items: DetailListItem[] = [
  { label: '流水线 ID', value: 'nightly-build' },
  { label: '所属项目', value: 'taskpps' },
  { label: '触发方式', value: '定时触发（每天 02:00）' },
  { label: '最近运行', value: '2026-12-16 02:00 · 成功' },
  { label: '描述', value: '每日凌晨构建并发布到预发环境。', span: 'full' },
]

/**
 * DetailList 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 用语义 dl/dt/dd 表达键值关系；长值（路径/URL/错误信息）通过 break-words 防止横向溢出；
 * - 示例覆盖 2 列、3 列、跨列（span=full / 2）以及长路径换行，便于页面选择合适列数。
 */
const meta = {
  title: 'App/DetailList 详情列表',
  component: DetailList,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '详情字段列表（语义 dl/dt/dd）。`columns` 支持 1 / 2 / 3 列，窄屏自动降为单列；单项 `span` 可设为 2 或 full 跨列。值区允许长单词换行，不会造成横向滚动。',
      },
    },
  },
  argTypes: {
    items: { control: 'object', description: '详情项数组（label / value / span）' },
    columns: {
      control: 'select',
      options: [1, 2, 3],
      description: '列数',
    },
  },
  args: {
    items,
    columns: 2,
  },
} satisfies Meta<typeof DetailList>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法（两列）',
  render: (args) => (
    <div className="max-w-2xl rounded-xl border border-border bg-card p-4">
      <DetailList {...args} />
    </div>
  ),
}

export const ThreeColumns: Story = {
  name: '三列布局',
  args: {
    columns: 3,
  },
  render: (args) => (
    <div className="max-w-4xl rounded-xl border border-border bg-card p-4">
      <DetailList {...args} />
    </div>
  ),
}

export const LongValue: Story = {
  name: '长路径自动换行',
  args: {
    columns: 2,
    items: [
      { label: '工作目录', value: '/var/lib/taskpps/workspaces/projects/taskpps/pipelines/nightly-build' },
      {
        label: '错误信息',
        value:
          '执行器 agent-2 在 20:02:14 之后未再上报心跳；请检查 agent 服务进程、容器网络与宿主机时间同步。',
      },
      { label: '最近提交', value: 'a1b2c3d4e5f6 · 修复流水线并发执行时的锁竞争问题', span: 'full' },
    ],
  },
  render: (args) => (
    <div className="max-w-2xl rounded-xl border border-border bg-card p-4">
      <DetailList {...args} />
    </div>
  ),
}
