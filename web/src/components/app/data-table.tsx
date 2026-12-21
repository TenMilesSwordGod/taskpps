import type { Key, ReactNode } from 'react'
import { InboxIcon } from 'lucide-react'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/app/empty-state'
import { cn } from '@/lib/utils'

export interface DataTableColumn<T> {
  id: string
  header: ReactNode
  cell: (row: T, rowIndex: number) => ReactNode
  className?: string
  headerClassName?: string
}

interface DataTableProps<T> {
  columns: DataTableColumn<T>[]
  data: T[]
  rowKey: (row: T, rowIndex: number) => Key
  loading?: boolean
  skeletonRows?: number
  empty?: ReactNode
  /** 行点击：需要行内操作按钮时请在操作单元格里 stopPropagation */
  onRowClick?: (row: T, rowIndex: number) => void
  rowClassName?: (row: T, rowIndex: number) => string | undefined
  className?: string
  containerClassName?: string
  'aria-label'?: string
}

/**
 * 通用数据表格（2026-12 迁移新增，替代 AntD Table）
 *
 * 为什么这么写：
 * - 项目里表格都是展示型 + 外部筛选/分页，没有排序/分组/列拖拽需求，
 *   引入 TanStack Table 只会增加抽象与体积；统一 Table 原语 + 列定义即可；
 * - 内置加载骨架行、空状态、行点击键盘可达（Enter/Space），避免每个列表页重复处理；
 * - 表格容器横向滚动（Table 组件内置 overflow-x-auto），窄屏不挤压列宽；
 * - 行点击使用 role/键位补齐 div 行不可聚焦的问题，但不改变原生 table 语义。
 */
export function DataTable<T>({
  columns,
  data,
  rowKey,
  loading = false,
  skeletonRows = 5,
  empty,
  onRowClick,
  rowClassName,
  className,
  containerClassName,
  'aria-label': ariaLabel,
}: DataTableProps<T>) {
  const colCount = Math.max(columns.length, 1)

  return (
    <div
      data-slot="data-table"
      className={cn('w-full overflow-hidden rounded-2xl border border-border/80 bg-card', containerClassName)}
    >
      <Table className={className} aria-label={ariaLabel}>
        <TableHeader>
          {/* v8 (2026-12): 官方 Table：40px 表头、muted 字号 + 标准底边，行 hover 走官方 muted/50 */}
          <TableRow className="border-b border-border/70 hover:bg-transparent">
            {columns.map((column) => (
              <TableHead
                key={column.id}
                className={cn(
                  'h-11 px-4 text-[12px] font-medium text-muted-foreground',
                  column.headerClassName,
                )}
              >
                {column.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            Array.from({ length: skeletonRows }).map((_, rowIndex) => (
              <TableRow key={`skeleton-${rowIndex}`} className="border-border/70">
                {columns.map((column) => (
                  <TableCell key={column.id} className={cn('px-4 py-3.5', column.className)}>
                    <Skeleton className="h-4 w-full max-w-32" />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : data.length === 0 ? (
            <TableRow className="border-border/70 hover:bg-transparent">
              <TableCell colSpan={colCount} className="p-0">
                {empty ?? (
                  <EmptyState compact icon={InboxIcon} title="暂无数据" description="满足条件的数据会显示在这里。" />
                )}
              </TableCell>
            </TableRow>
          ) : (
            data.map((row, rowIndex) => {
              const clickable = Boolean(onRowClick)
              return (
                <TableRow
                  key={rowKey(row, rowIndex)}
                  className={cn(
                    'border-border/70 last:border-0',
                    clickable &&
                      'cursor-pointer focus-visible:bg-accent/60 focus-visible:outline-none',
                    rowClassName?.(row, rowIndex),
                  )}
                  onClick={clickable ? () => onRowClick?.(row, rowIndex) : undefined}
                  tabIndex={clickable ? 0 : undefined}
                  onKeyDown={
                    clickable
                      ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            onRowClick?.(row, rowIndex)
                          }
                        }
                      : undefined
                  }
                >
                  {columns.map((column) => (
                  <TableCell key={column.id} className={cn('px-4 py-3.5', column.className)}>
                      {column.cell(row, rowIndex)}
                    </TableCell>
                  ))}
                </TableRow>
              )
            })
          )}
        </TableBody>
      </Table>
    </div>
  )
}
