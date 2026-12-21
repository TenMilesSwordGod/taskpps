import type { FormEvent, ReactNode } from 'react'
import { CircleAlertIcon } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { SubmitButton } from '@/components/app/submit-button'
import { cn } from '@/lib/utils'

type FormDialogSize = 'sm' | 'md' | 'lg' | 'xl'

const SIZE_CLASS: Record<FormDialogSize, string> = {
  sm: 'sm:max-w-md',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
}

interface FormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: ReactNode
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  children: ReactNode
  submitLabel?: string
  pendingSubmitLabel?: string
  cancelLabel?: string
  pending?: boolean
  submitDisabled?: boolean
  /** 提交失败时的表单级错误信息（字段级错误由 FormField 展示） */
  error?: ReactNode
  size?: FormDialogSize
}

/**
 * 表单对话框（2026-12 迁移新增，替代 AntD Modal + Form 组合）
 *
 * 为什么这么写：
 * - 项目内 10+ 个「标题 + 表单 + 取消/提交」弹窗重复拼装 Modal/Form/footer，
 *   统一封装后各业务弹窗只需提供 schema/字段与提交逻辑；
 * - DialogContent 必须带 DialogTitle/Description（a11y 硬性要求），无描述时提供 sr-only 兜底；
 * - 表单用 noValidate 交给 react-hook-form + zod 校验，避免浏览器原生气泡与自定义错误并存；
 * - pending 期间禁止关闭（Esc/遮罩/X 按钮）并禁用取消，避免提交中状态丢失；
 * - 内容区独立滚动并限制高度，长表单在窄屏/小高度视口不溢出屏幕。
 */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  onSubmit,
  children,
  submitLabel = '保存',
  pendingSubmitLabel,
  cancelLabel = '取消',
  pending = false,
  submitDisabled = false,
  error,
  size = 'md',
}: FormDialogProps) {
  const handleOpenChange = (next: boolean) => {
    if (pending) return
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* v8 (2026-12): 官方 Dialog 为 p-4 紧凑布局；表单弹窗需要固定头/滚动体/底部按钮条，
          因此显式 p-0 并自管三段结构，避免负 margin 页脚在 form 内偏移 */}
      <DialogContent className={cn('gap-0 overflow-hidden p-0', SIZE_CLASS[size])}>
        <DialogHeader className="border-b px-6 py-4 pr-12">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={cn(!description && 'sr-only')}>
            {description ?? '填写以下信息并提交。'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex max-h-[min(62vh,560px)] min-h-0 flex-col gap-4 overflow-y-auto px-6 py-5">
            {error && (
              <Alert variant="destructive">
                <CircleAlertIcon aria-hidden="true" />
                <AlertTitle>操作未完成</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {children}
          </div>
          <DialogFooter className="mx-0 mb-0 rounded-none px-6 py-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={pending}
            >
              {cancelLabel}
            </Button>
            <SubmitButton
              type="submit"
              pending={pending}
              pendingText={pendingSubmitLabel}
              disabled={submitDisabled}
            >
              {submitLabel}
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
