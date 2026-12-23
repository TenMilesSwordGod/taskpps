import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { RunStatus, TaskStatus } from '@/types'

type StatusValue = RunStatus | TaskStatus

/**
 * 状态元数据（2026-12 迁移新增，替代 AntD Tag 配色）
 *
 * v10 (2026-12-18，Apple × Vercel/Linear)：用户指出“还是非常 AI”。参考 Linear 设计刷新原文与 Apple 状态表达：
 * - 不抢注意力：状态用「7px 小色点 + 13px 文本」表达，**不再用彩色底徽章**（v9 全站彩色胶囊是 AI 后台感的重要来源）；
 * - 颜色只承担语义（success/warning/link/destructive/skipped），不靠颜色单独传意，文字仍在；
 * - 仍用官方 Badge 承载结构（skill 规则），通过透明背景/无边框 class 变为点+文字；保留可选 pill 给旧调用显式使用；
 * - running 点在 reduced-motion 下停止 pulse；错误原因 Tooltip/键盘可聚焦行为不变。
 */
const STATUS_META: Record<
  StatusValue,
  { label: string; textClass: string; dotClass: string; pillClass: string }
> = {
  pending: {
    label: '等待中',
    textClass: 'text-muted-foreground',
    dotClass: 'bg-muted-foreground/55',
    pillClass: 'border-border/70 text-muted-foreground',
  },
  running: {
    label: '运行中',
    textClass: 'text-info',
    dotClass: 'bg-info animate-pulse motion-reduce:animate-none',
    pillClass: 'border-info/25 text-info',
  },
  success: {
    label: '成功',
    textClass: 'text-success',
    dotClass: 'bg-success',
    pillClass: 'border-success/25 text-success',
  },
  failed: {
    label: '失败',
    textClass: 'text-destructive',
    dotClass: 'bg-destructive',
    pillClass: 'border-destructive/25 text-destructive',
  },
  cancelled: {
    label: '已取消',
    textClass: 'text-muted-foreground',
    dotClass: 'bg-muted-foreground/55',
    pillClass: 'border-border/70 text-muted-foreground',
  },
  partial: {
    label: '部分完成',
    textClass: 'text-warning',
    dotClass: 'bg-warning',
    pillClass: 'border-warning/30 text-warning',
  },
  skipped: {
    label: '已跳过',
    textClass: 'text-muted-foreground',
    dotClass: 'bg-muted-foreground/45',
    pillClass: 'border-border/70 text-muted-foreground',
  },
}

interface StatusBadgeProps {
  status: StatusValue
  /** 失败/异常原因；有值时悬浮/聚焦显示 Tooltip */
  error?: string | null
  className?: string
  /** 旧调用需要描边胶囊时显式开启；默认是 Apple/Linear 风格的点 + 文字 */
  pill?: boolean
}

/**
 * 状态徽章（2026-12 迁移新增；v10 改为安静的点 + 文字）
 *
 * 为什么这么写：
 * - 默认 `h-auto bg-transparent px-0` 只保留点 + 语义文字，避免页面出现“彩色胶囊墙”；
 * - 失败原因仍通过 Radix Tooltip 承载，触发元素 tabIndex=0，键盘用户可读，不仅鼠标 hover；
 * - 保留 `pill` 开关，旧测试/DOM 若显式依赖胶囊仍可只用描边轻胶囊而非彩色底。
 */
export function StatusBadge({ status, error, className, pill = false }: StatusBadgeProps) {
  const meta = STATUS_META[status]
  const badge = (
    <Badge
      variant="secondary"
      // v10 (2026-12-18): 默认透明、无边框、13px 文字；色值只用语义 token 的文字色，
      // 小色点 + 文本双通道；pill=true 时也只用极淡描边，不再用整块语义色底
      className={cn(
        'gap-1.5 font-medium leading-none',
        pill
          ? cn('h-5 border px-2 text-[11px]', meta.pillClass)
          : cn('h-auto border-0 bg-transparent px-0 py-0 text-[13px]', meta.textClass),
        className,
      )}
    >
      <span aria-hidden="true" className={cn('size-[7px] shrink-0 rounded-full', meta.dotClass)} />
      {meta.label}
    </Badge>
  )

  // v2 (2026-12-23): 失败原因只对失败/部分完成状态有意义。
  // 后端重试通过后会清空 run.error，但历史数据里仍可能有 success + 旧 error 的组合；
  // 在展示层再按状态兜底，避免成功状态悬浮时仍弹出已解决的失败原因。
  const showError = Boolean(error) && (status === 'failed' || status === 'partial')
  if (!showError) return badge

  // Tooltip 的触发元素必须是可聚焦控件，键盘用户才能读到失败原因；
  // Badge 本身是 span，因此用 TooltipTrigger 渲染一个语义 button 包裹它。
  return (
    <Tooltip>
      <TooltipTrigger
        type="button"
        className="inline-flex rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        {badge}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs whitespace-normal break-words">{error}</TooltipContent>
    </Tooltip>
  )
}

export default StatusBadge
