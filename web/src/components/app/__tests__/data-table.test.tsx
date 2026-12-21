import { describe, expect, it, vi } from 'vitest'
import { renderWithProviders, screen, userEvent } from '@/test/render'
import { DataTable, type DataTableColumn } from '@/components/app/data-table'

interface Row {
  id: string
  name: string
}

const columns: DataTableColumn<Row>[] = [
  { id: 'name', header: '名称', cell: (row) => row.name },
  { id: 'id', header: 'ID', cell: (row) => row.id },
]

describe('DataTable', () => {
  it('渲染列头与数据行', () => {
    renderWithProviders(
      <DataTable
        aria-label="流水线表格"
        columns={columns}
        data={[{ id: 'a', name: '部署生产' }]}
        rowKey={(row) => row.id}
      />,
    )
    expect(screen.getByRole('table', { name: '流水线表格' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '名称' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '部署生产' })).toBeInTheDocument()
  })

  it('加载中显示骨架行而不是空状态', () => {
    renderWithProviders(
      <DataTable columns={columns} data={[]} loading skeletonRows={3} rowKey={(row) => row.id} />,
    )
    expect(screen.getAllByRole('row')).toHaveLength(4)
    expect(screen.queryByText('暂无数据')).not.toBeInTheDocument()
  })

  it('空数据展示空状态', () => {
    renderWithProviders(
      <DataTable columns={columns} data={[]} rowKey={(row) => row.id} empty="没有匹配项" />,
    )
    expect(screen.getByText('没有匹配项')).toBeInTheDocument()
  })

  it('行可点击且键盘 Enter 触发', async () => {
    const user = userEvent.setup()
    const onRowClick = vi.fn()
    renderWithProviders(
      <DataTable
        columns={columns}
        data={[
          { id: 'a', name: '部署生产' },
          { id: 'b', name: '运行测试' },
        ]}
        rowKey={(row) => row.id}
        onRowClick={onRowClick}
      />,
    )
    await user.click(screen.getByText('部署生产'))
    expect(onRowClick).toHaveBeenLastCalledWith({ id: 'a', name: '部署生产' }, 0)
    const secondRow = screen.getByText('运行测试').closest('tr') as HTMLElement
    secondRow.focus()
    await user.keyboard('{Enter}')
    expect(onRowClick).toHaveBeenLastCalledWith({ id: 'b', name: '运行测试' }, 1)
  })
})
