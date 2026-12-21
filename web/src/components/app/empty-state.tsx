import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { InboxIcon } from 'lucide-react'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { cn } from '@/lib/utils'

interface EmptyStateProps {
  title: ReactNode
  description?: ReactNode
  icon?: LucideIcon
  action?: ReactNode
  className?: string
  /** 紧凑模式：用于弹窗/抽屉/表格单元格等空间受限处 */
  compact?: boolean
}

/**
 * 空状态（2026-12 迁移新增，替代 AntD Empty）
 *
 * 为什么这么写：
 * - 用 shadcn Empty 的组合结构保证语义与留白一致；图标作为组件对象传入（skill 规则：图标传对象而非字符串）
 * - 所有列表页/弹窗共用同一个空状态，避免每处手写图标+标题+描述导致形态漂移；
 * - 默认图标 InboxIcon 仅作视觉锚点，真正的语义由标题和描述文本承担。
 */
export function EmptyState({
  title,
  description,
  icon: Icon = InboxIcon,
  action,
  className,
  compact = false,
}: EmptyStateProps) {
  return (
    <Empty
      className={cn(
        // v6/v7 (2026-12): 空态保留虚线边界但减弱底色，不再像一块凸起卡片
        compact ? 'gap-2 border-0 p-4' : 'gap-3 border-0 bg-transparent p-10',
        className,
      )}
    >
      <EmptyHeader className={cn(compact && 'gap-1')}>
        <EmptyMedia variant="icon" aria-hidden="true" className="size-11 rounded-full bg-secondary text-muted-foreground">
          <Icon />
        </EmptyMedia>
        <EmptyTitle className="text-[15px] font-semibold tracking-[-0.01em]">{title}</EmptyTitle>
        {description && <EmptyDescription className="text-[13px] leading-relaxed">{description}</EmptyDescription>}
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  )
}
