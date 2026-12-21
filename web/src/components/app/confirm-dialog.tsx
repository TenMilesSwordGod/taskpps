import { useState, type ReactNode } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Spinner } from '@/components/ui/spinner'

interface ConfirmDialogProps {
  /** 触发元素（推荐传入 Button，组件内部用 asChild 保留按钮语义） */
  trigger?: ReactNode
  /** 受控模式：外部传入 open；不传则由 trigger 自行管理 */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  title: string
  /** a11y 要求 AlertDialog 必须有描述；不传时使用通用说明 */
  description?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** 支持异步：成功 resolve 后关闭；reject 时保持打开，由调用方展示错误提示 */
  onConfirm: () => void | Promise<void>
  destructive?: boolean
  confirmDisabled?: boolean
}

/**
 * 确认对话框（2026-12 迁移新增，替代 AntD Popconfirm）
 *
 * 为什么这么写：
 * - 破坏性/不可逆确认用 AlertDialog（skill 规则），天然阻断焦点并支持 Esc/点遮罩关闭；
 * - 组件自带受控/非受控两种模式，覆盖表格行内触发与外部状态触发两种调用方式；
 * - 异步确认：内部维护 busy，等待期间禁止关闭并显示 Spinner；成功后关闭，失败保持打开便于重试
 *   （调用方仍负责 toast 具体错误信息，这里不吞掉业务失败状态）；
 * - 点击确认先 preventDefault 阻止 Radix 立即关闭，确保异步期间不会闪退。
 */
export function ConfirmDialog({
  trigger,
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  onConfirm,
  destructive = false,
  confirmDisabled = false,
}: ConfirmDialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const isControlled = open !== undefined
  const actualOpen = isControlled ? open : uncontrolledOpen

  const setOpen = (next: boolean) => {
    if (!isControlled) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }

  const handleOpenChange = (next: boolean) => {
    if (busy) return
    setOpen(next)
  }

  const handleConfirm = async (event: { preventDefault: () => void }) => {
    // 阻止 AlertDialogAction 默认的立即关闭动作，交给异步结果决定
    event.preventDefault()
    if (busy || confirmDisabled) return
    setBusy(true)
    try {
      await onConfirm()
      setOpen(false)
    } catch {
      // 保持打开让用户重试；错误展示由调用方的 mutation/onError 负责
    } finally {
      setBusy(false)
    }
  }

  return (
    <AlertDialog open={actualOpen} onOpenChange={handleOpenChange}>
      {trigger && <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description ?? '请确认是否继续此操作。'}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? 'destructive' : 'default'}
            disabled={busy || confirmDisabled}
            aria-busy={busy || undefined}
            onClick={handleConfirm}
          >
            {busy && (
              <Spinner
                data-icon="inline-start"
                role="presentation"
                aria-label={undefined}
                aria-hidden="true"
              />
            )}
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
