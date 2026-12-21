import type { Meta, StoryObj } from '@storybook/react-vite'
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const rows = [
  { id: 'run-1042', pipeline: 'nightly-build', branch: 'main', status: '成功', duration: '2 分 14 秒' },
  { id: 'run-1041', pipeline: 'release-check', branch: 'release/2.3', status: '运行中', duration: '—' },
  { id: 'run-1040', pipeline: 'lint-check', branch: 'main', status: '失败', duration: '48 秒' },
]

/**
 * Table 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - Table 是纯展示原语，示例使用静态演示数据；业务列表请使用 DataTable（内置加载骨架、空状态、行点击与键盘可达）；
 * - 给一行设置 `data-state="selected"` 展示选中态样式，方便对比 hover/选中差异。
 */
const meta = {
  title: 'UI/Table 表格',
  component: Table,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '表格基础原语：`Table` 自带横向滚动容器，配合 `TableHeader`、`TableBody`、`TableRow`、`TableHead`、`TableCell`、`TableCaption`、`TableFooter` 使用。只读列表优先使用业务封装的 `DataTable`。',
      },
    },
  },
} satisfies Meta<typeof Table>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
  render: () => (
    <div className="max-w-3xl overflow-hidden rounded-xl border border-border bg-card">
      <Table aria-label="最近运行记录">
        <TableHeader>
          <TableRow className="border-border bg-muted/40 hover:bg-muted/40">
            <TableHead className="px-4 text-xs text-muted-foreground">运行 ID</TableHead>
            <TableHead className="px-4 text-xs text-muted-foreground">流水线</TableHead>
            <TableHead className="px-4 text-xs text-muted-foreground">分支</TableHead>
            <TableHead className="px-4 text-xs text-muted-foreground">状态</TableHead>
            <TableHead className="px-4 text-xs text-muted-foreground">耗时</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={row.id} className="border-border" data-state={index === 1 ? 'selected' : undefined}>
              <TableCell className="px-4 py-3 font-mono text-xs">{row.id}</TableCell>
              <TableCell className="px-4 py-3 font-medium">{row.pipeline}</TableCell>
              <TableCell className="px-4 py-3">
                <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{row.branch}</code>
              </TableCell>
              <TableCell className="px-4 py-3">{row.status}</TableCell>
              <TableCell className="px-4 py-3 text-muted-foreground">{row.duration}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  ),
}

export const WithCaptionAndFooter: Story = {
  name: '标题与汇总行',
  render: () => (
    <div className="max-w-3xl overflow-hidden rounded-xl border border-border bg-card">
      <Table aria-label="任务耗时汇总">
        <TableCaption className="px-4">本次运行的各任务耗时汇总</TableCaption>
        <TableHeader>
          <TableRow className="border-border bg-muted/40 hover:bg-muted/40">
            <TableHead className="px-4 text-xs text-muted-foreground">任务</TableHead>
            <TableHead className="px-4 text-xs text-muted-foreground">耗时</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow className="border-border">
            <TableCell className="px-4 py-3">构建镜像</TableCell>
            <TableCell className="px-4 py-3">1 分 22 秒</TableCell>
          </TableRow>
          <TableRow className="border-border">
            <TableCell className="px-4 py-3">运行单元测试</TableCell>
            <TableCell className="px-4 py-3">52 秒</TableCell>
          </TableRow>
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell className="px-4 py-3">合计</TableCell>
            <TableCell className="px-4 py-3">2 分 14 秒</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  ),
}
