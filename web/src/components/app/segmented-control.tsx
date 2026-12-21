import type { LucideIcon } from 'lucide-react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'

interface SegmentedControlOption {
  value: string
  label: string
  icon?: LucideIcon
}

interface SegmentedControlProps {
  options: SegmentedControlOption[]
  value: string
  onValueChange: (value: string) => void
  'aria-label': string
  size?: 'sm' | 'md'
  className?: string
}

/**
 * Apple 分段控件（v10 2026-12-18，新增公共组件）
 *
 * 为什么需要：
 * - Apple.com / macOS 最鲜明的控件语言是「灰色胶囊轨道 + 白色/黑色选中胶囊 + 轻阴影」；
 *   v9 的筛选/切换用 ToggleGroup 默认分段 + 自创 class，形态漂移且不 Apple；
 * - 以官方 ToggleGroup 单值模式承载键盘/方向键/aria-pressed 语义，不自己实现 tab 行为；
 * - 2–5 个选项的视图切换/筛选统一用本组件（邮箱：Dashboard 近日/近十五次、Runs 状态筛选、
 *   Servers 在线筛选、Plugins 类型筛选、日志级别等）；超过 5 个或复杂 tab 内容仍用官方 Tabs。
 */
export function SegmentedControl({
  options,
  value,
  onValueChange,
  'aria-label': ariaLabel,
  size = 'md',
  className,
}: SegmentedControlProps) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(next) => {
        // Radix single 在点击已选项时会传空字符串；我们保持始终有一个生效值，避免筛选被清空
        if (next) onValueChange(next)
      }}
      spacing={0}
      aria-label={ariaLabel}
      className={cn(
        'inline-flex w-fit flex-wrap items-center gap-0 rounded-full bg-secondary p-0.5',
        'shadow-[inset_0_0_0_1px_rgb(0_0_0/0.03)] dark:shadow-none',
        className,
      )}
    >
      {options.map((option) => {
        const Icon = option.icon
        return (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            size={size === 'sm' ? 'sm' : 'default'}
            className={cn(
              'relative rounded-full border-0 bg-transparent font-medium text-muted-foreground shadow-none',
              'hover:bg-transparent hover:text-foreground',
              'data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-[var(--shadow-soft)]',
              'dark:data-[state=on]:bg-white/12 dark:data-[state=on]:text-foreground',
              'focus-visible:ring-[3px] focus-visible:ring-ring/30',
              size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-[13px]',
              className,
            )}
          >
            {Icon ? (
              <Icon size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
            ) : null}
            {option.label}
          </ToggleGroupItem>
        )
      })}
    </ToggleGroup>
  )
}
