import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

interface PageLoaderProps {
  label?: string
  className?: string
}

/** 页面/面板级加载态（2026-12 迁移新增）：统一居中 Spinner + 可读文案，替代各页散落的 Spin */
export function PageLoader({ label = '加载中…', className }: PageLoaderProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('flex h-full min-h-24 w-full items-center justify-center gap-2', className)}
    >
      <Spinner
        className="size-5 text-muted-foreground"
        role="presentation"
        aria-label={undefined}
        aria-hidden="true"
      />
      <span className="text-sm text-muted-foreground">{label}</span>
    </div>
  )
}
