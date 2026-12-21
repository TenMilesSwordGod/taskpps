import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { InboxIcon } from 'lucide-react'
import { DataTable, type DataTableColumn } from '@/components/app/data-table'
import { EmptyState } from '@/components/app/empty-state'
import { StatusBadge } from '@/components/app/status-badge'
import { Button } from '@/components/ui/button'

type RunStatus = 'success' | 'running' | 'failed'

interface RunRow {
  id: string
  pipeline: string
  branch: string
  status: RunStatus
  duration: string
}

const rows: RunRow[] = [
  { id: 'run-1042', pipeline: 'nightly-build', branch: 'main', status: 'success', duration: '2 分 14 秒' },
  { id: 'run-1041', pipeline: 'release-check', branch: 'release/2.3', status: 'running', duration: '—' },
  { id: 'run-1040', pipeline: 'lint-check', branch: 'main', status: 'failed', duration: '48 秒' },
]

/**
 * 列定义（2026-12 新增）
 *
 * 为什么这么写：
 * - 演示 DataTableColumn 的 render 回调写法：状态列复用 StatusBadge，操作列阻止冒泡避免触发行点击；
 * - 演示数据完全写死在 story 中，不依赖真实接口，保证文档站可离线构建。
 */
const columns: DataTableColumn<RunRow>[] = [
  {
    id: 'pipeline',
    header: '流水线',
    cell: (row) => (
      <div className="flex flex-col gap-0.5">
        <span className="font-medium">{row.pipeline}</span>
        <span className="font-mono text-xs text-muted-foreground">{row.id}</span>
      </div>
    ),
  },
  {
    id: 'branch',
    header: '分支',
    cell: (row) => <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{row.branch}</code>,
  },
  {
    id: 'status',
    header: '状态',
    cell: (row) => <StatusBadge status={row.status} />,
  },
  {
    id: 'duration',
    header: '耗时',
    className: 'text-muted-foreground',
    cell: (row) => row.duration,
  },
  {
    id: 'actions',
    header: '操作',
    headerClassName: 'text-right',
    className: 'text-right',
    cell: () => (
      <Button size="xs" variant="ghost" onClick={(event) => event.stopPropagation()}>
        查看
      </Button>
    ),
  },
]

/**
 * 可点击行演示（2026-12 新增）
 *
 * 为什么这么写：
 * - 行点击需要键盘可达（Enter/Space），这里用本地 state 展示“已选择行”提示，
 *   让交互结果可见，但不接入任何路由跳转或网络请求。
 */
function ClickableTableDemo() {
  const [selected, setSelected] = useState<RunRow | null>(null)

  return (
    <div className="flex flex-col gap-3">
      <DataTable
        columns={columns}
        data={rows}
        rowKey={(row) => row.id}
        aria-label="可点击的运行记录"
        onRowClick={(row) => setSelected(row)}
      />
      <p className="text-sm text-muted-foreground" role="status">
        {selected
          ? `已选择：${selected.pipeline}（${selected.id}）`
          : '点击任意一行（或按 Tab 聚焦后按 Enter / 空格）选择。'}
      </p>
    </div>
  )
}

/**
 * DataTable 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - 覆盖 normal / loading / empty / clickable / customEmpty 五种列表态；
 * - 组件是泛型组件，这里用 `Meta<typeof DataTable<RunRow>>` 固定行类型，保证列定义与数据同类型。
 */
const meta: Meta<typeof DataTable<RunRow>> = {
  title: 'App/DataTable 数据表格',
  component: DataTable,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '通用数据表格：列定义 + 数据驱动的展示型表格。内置加载骨架行（`loading` + `skeletonRows`）、空状态（`empty` 可覆盖默认空状态）、行点击（`onRowClick`，行可聚焦并支持 Enter/Space）以及横向滚动容器。排序、筛选、分页由页面在外部完成。',
      },
    },
  },
  argTypes: {
    columns: { control: false, description: '列定义（id / header / cell）' },
    data: { control: 'object', description: '行数据' },
    rowKey: { control: false, description: '行 key 生成函数' },
    loading: { control: 'boolean', description: '加载中' },
    skeletonRows: { control: 'number', description: '加载时骨架行数' },
    empty: { control: false, description: '自定义空状态' },
    onRowClick: { control: false, description: '行点击回调' },
  },
  args: {
    columns,
    data: rows,
    rowKey: (row) => row.id,
    loading: false,
    skeletonRows: 3,
  },
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  args: {
    'aria-label': '运行记录',
  },
}

export const Loading: Story = {
  name: '加载中（骨架行）',
  args: {
    loading: true,
    data: [],
    skeletonRows: 4,
  },
}

export const Empty: Story = {
  name: '空数据',
  args: {
    data: [],
  },
}

export const CustomEmpty: Story = {
  name: '自定义空状态',
  render: () => (
    <DataTable
      columns={columns}
      data={[]}
      rowKey={(row) => row.id}
      aria-label="还没有运行记录"
      empty={
        <EmptyState
          compact
          icon={InboxIcon}
          title="还没有运行记录"
          description="触发一次运行后，运行记录会显示在这里。"
          action={
            <Button size="sm">
              立即运行
            </Button>
          }
        />
      }
    />
  ),
}

export const Clickable: Story = {
  name: '可点击行',
  render: () => <ClickableTableDemo />,
}
