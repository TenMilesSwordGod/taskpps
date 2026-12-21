import { CircleAlertIcon, RotateCwIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface ErrorStateProps {
  title?: ReactNode
  description?: ReactNode
  onRetry?: () => void
  retryLabel?: string
  className?: string
  action?: ReactNode
}

/**
 * 错误提示（2026-12 迁移新增）
 *
 * 为什么这么写：
 * - 用 Alert 承载错误（skill 规则：Callouts use Alert），错误信息必须给出可执行的恢复动作；
 * - 统一提供 onRetry 重试按钮，避免各页只有一句红字、用户不知道如何恢复。
 */
export function ErrorState({
  title = '加载失败',
  description,
  onRetry,
  retryLabel = '重试',
  className,
  action,
}: ErrorStateProps) {
  return (
    <Alert variant="destructive" className={cn('flex items-start gap-2', className)}>
      <CircleAlertIcon aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <AlertTitle>{title}</AlertTitle>
        {description && <AlertDescription className="break-words">{description}</AlertDescription>}
      </div>
      {(onRetry || action) && (
        <div className="flex shrink-0 items-center gap-2">
          {action}
          {onRetry && (
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              <RotateCwIcon data-icon="inline-start" />
              {retryLabel}
            </Button>
          )}
        </div>
      )}
    </Alert>
  )
}
