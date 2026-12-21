import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface DetailListItem {
  label: ReactNode
  value: ReactNode
  /** 横跨列数：full 占满整行；2 占两列（窄屏自动单列）；默认 1 */
  span?: 1 | 2 | 'full'
}

const COLUMN_CLASS = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
} as const

const SPAN_CLASS = {
  1: '',
  2: 'sm:col-span-2',
  full: 'sm:col-span-full',
} as const

interface DetailListProps {
  items: DetailListItem[]
  columns?: 1 | 2 | 3
  className?: string
}

/**
 * 详情字段列表（2026-12 迁移新增，替代 AntD Descriptions）
 *
 * 为什么这么写：
 * - 用语义 dl/dt/dd 表达键值关系，读屏可理解；
 * - 统一切换 sm 断点响应式（窄屏单列，避免字段值被挤压换行）；
 * - 值区 min-w-0 + break-words，长路径/URL/错误信息不会造成横向溢出；
 * - 静态 span class 映射保证 Tailwind 能扫描到（不动态拼 class 字符串）。
 */
export function DetailList({ items, columns = 2, className }: DetailListProps) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-4', COLUMN_CLASS[columns], className)}>
      {items.map((item, index) => (
        <div
          key={index}
          className={cn('flex min-w-0 flex-col gap-1', SPAN_CLASS[item.span ?? 1])}
        >
          <dt className="text-xs font-medium text-muted-foreground">{item.label}</dt>
          <dd className="min-w-0 break-words text-sm text-foreground">{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}
