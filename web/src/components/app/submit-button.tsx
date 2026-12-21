import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

type SubmitButtonProps = ComponentProps<typeof Button> & {
  /** 提交中：由调用方传入 mutation.isPending / busy 状态 */
  pending?: boolean
  /** 提交中替换显示的文案（不传则保留原 children） */
  pendingText?: string
}

/**
 * 提交按钮（2026-12 迁移新增，替代 AntD Button loading）
 *
 * 为什么这么写：
 * - shadcn Button 按设计不内置 isPending/isLoading；若每处手写 Spinner+disabled 会重复，
 *   故在业务层封装 SubmitButton，统一组合 Spinner（data-icon 由 Button 样式控制尺寸）与禁用态；
 * - pending 时同时设 disabled 与 aria-busy，避免重复提交与读屏误判。
 */
export function SubmitButton({
  pending = false,
  pendingText,
  disabled,
  children,
  className,
  ...props
}: SubmitButtonProps) {
  return (
    <Button
      {...props}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      className={cn(className)}
    >
      {pending && (
        <Spinner data-icon="inline-start" role="presentation" aria-label={undefined} aria-hidden="true" />
      )}
      {pending && pendingText ? pendingText : children}
    </Button>
  )
}
