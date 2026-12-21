import type { ComponentProps } from 'react'
import { Search, X } from 'lucide-react'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { cn } from '@/lib/utils'

interface SearchFieldProps {
  value: string
  onValueChange: (value: string) => void
  placeholder?: string
  'aria-label'?: string
  /** 清空按钮的可访问名称：不同页面既有测试用「清除搜索」/「清空搜索」/「清除筛选」，保持可配置 */
  clearLabel?: string
  onClear?: () => void
  className?: string
  inputClassName?: string
  inputProps?: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'placeholder' | 'aria-label' | 'className'>
}

/**
 * 搜索框（v10 2026-12-18，Apple 胶囊搜索 + 公共组件）
 *
 * 为什么抽公共组件：
 * - Apple 页面/Vercel Blog 搜索框是「灰色胶囊轨道 + 左侧放大镜 + 可清除」；v9 各页手写 InputGroup
 *   和清除按钮，高度/圆角/无障碍名称分散且不一致；
 * - 统一使用官方 InputGroup + InputGroupAddon + InputGroupButton（skill 规则：输入框里的按钮必须走 InputGroupAddon），
 *   空态/无结果时清除按钮的可访问名由调用方指定，保留既有 e2e 契约；
 * - 不在组件内做 debounce（业务请求节奏由调用方控制），保持受控、可预测。
 */
export function SearchField({
  value,
  onValueChange,
  placeholder = '搜索…',
  'aria-label': ariaLabel,
  clearLabel = '清除搜索',
  onClear,
  className,
  inputClassName,
  inputProps,
}: SearchFieldProps) {
  const handleClear = () => {
    if (onClear) onClear()
    else onValueChange('')
  }

  return (
    <InputGroup
      className={cn(
        // v15 (2026-12-21，组件实测): 去掉默认 sm:w-72 —— 它会让传入 w-full 的窄侧栏（节点面板）
        // 在 >=640px 时被 288px 默认宽度撑出容器，清空按钮溢出到画布无法点击。宽度交由调用方决定。
        'h-9 w-full rounded-full border-transparent bg-secondary/70 pr-1 pl-1',
        'focus-within:bg-card',
        className,
      )}
    >
      <InputGroupAddon align="inline-start" className="pl-3 text-muted-foreground">
        <Search size={16} strokeWidth={1.75} aria-hidden="true" />
      </InputGroupAddon>
      <InputGroupInput
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        className={cn('h-9 px-1 text-[13px]', inputClassName)}
        {...inputProps}
      />
      {value ? (
        <InputGroupAddon align="inline-end" className="pr-0.5">
          <InputGroupButton
            size="icon-xs"
            aria-label={clearLabel}
            onClick={handleClear}
            className="rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X size={14} strokeWidth={1.75} aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  )
}
