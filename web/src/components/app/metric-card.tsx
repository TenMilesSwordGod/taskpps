import type { ReactNode } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

interface MetricCardProps {
  label: ReactNode
  value: ReactNode
  /** 兼容旧参数：v10 不在视觉上显示彩色图标瓦片；Dashboard 若需要可忽略 */
  icon?: unknown
  action?: ReactNode
  hint?: ReactNode
  detail?: ReactNode
  tone?: 'default' | 'primary' | 'success' | 'warning' | 'destructive'
  loading?: boolean
  className?: string
  'data-testid'?: string
  'data-stat'?: string
}

/**
 * 指标卡（v11/v10 2026-12-18，Apple × Vercel/Linear 的公共指标单元）
 *
 * 为什么重写：
 * - v9 的 MetricCard 是“彩色 icon 瓦片 + 小标签 + 巨型数字 + 描边 Card + 底栏”的 AI 仪表盘范式；
 *   用户明确否定。Apple/Linear 的概览数字只用**排版层级**：小号 muted 标签、大号紧 tracking 数字、安静说明；
 * - 因此去掉 Card 外壳与图标瓦片，变成可放进单个分组面板的 grid cell（由 Dashboard 用 hairline 分区），
 *   仍保留真实数据、loading 骨架（data-testid=stat-skeleton）与 `data-testid`/`data-stat` 透传契约；
 * - 不在视觉上伪造趋势：hint/detail 全部由调用方从真实数据推导。
 */
export function MetricCard({
  label,
  value,
  action,
  hint,
  detail,
  tone = 'default',
  loading = false,
  className,
  ...dataAttrs
}: MetricCardProps) {
  return (
    <div
      data-testid={dataAttrs['data-testid']}
      data-stat={dataAttrs['data-stat']}
      className={cn('flex min-w-0 flex-col gap-1.5', className)}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium tracking-[0.01em] text-muted-foreground">
          {label}
        </span>
        {action}
      </div>
      <div
        className={cn(
          'text-[32px] leading-none font-semibold tracking-[-0.035em] text-foreground tabular-nums',
          tone === 'success' && 'text-success',
          tone === 'warning' && 'text-warning',
          tone === 'destructive' && 'text-destructive',
        )}
      >
        {loading ? <Skeleton data-testid="stat-skeleton" className="h-8 w-16" /> : value}
      </div>
      {hint && <div className="line-clamp-1 text-[12.5px] text-muted-foreground">{hint}</div>}
      {detail && <div className="line-clamp-1 text-[12px] text-muted-foreground">{detail}</div>}
    </div>
  )
}
