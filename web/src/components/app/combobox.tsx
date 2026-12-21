import { useMemo, useState, type ReactNode } from 'react'
import { CheckIcon, ChevronsUpDownIcon, XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

export interface ComboboxOption {
  value: string
  label: string
  /** 分组标题（可选）：如项目名/文件夹路径 */
  group?: string
  disabled?: boolean
  /** 额外搜索关键词（不在界面显示），例如路径/别名 */
  keywords?: string[]
}

interface ComboboxProps {
  options: ComboboxOption[]
  value?: string
  onChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  className?: string
  disabled?: boolean
  clearable?: boolean
  id?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
  'aria-label'?: string
}

/**
 * 可搜索单选选择器（2026-12 迁移新增，替代 AntD AutoComplete/可搜索 Select）
 *
 * 为什么这么写：
 * - 项目/文件夹/流水线等选项变多后普通 Select 难以查找；用 Popover + Command 组合
 *   得到键盘可搜索的 Combobox，同时保留单选/清空/分组能力；
 * - 选项按 group 分组渲染（skill 规则：CommandItem 必须位于 CommandGroup 内），
 *   且保持组的首次出现顺序稳定；
 * - 触发器复用 Button 的焦点环与 aria-invalid，错误状态由 FormField 传入；
 * - 不引入 cmdk 之外的弹层逻辑；宽度跟随触发元素，移动端不会超出视口。
 */
export function Combobox({
  options,
  value = '',
  onChange,
  placeholder = '请选择',
  searchPlaceholder = '搜索…',
  emptyText = '没有匹配的选项',
  className,
  disabled = false,
  clearable = false,
  id,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  'aria-label': ariaLabel,
}: ComboboxProps) {
  const [open, setOpen] = useState(false)
  const selected = options.find((option) => option.value === value)

  // 按 group 聚合；未分组项归入 undefined 组，渲染时省略 heading
  const groups = useMemo(() => {
    const map = new Map<string | undefined, ComboboxOption[]>()
    for (const option of options) {
      const list = map.get(option.group) ?? []
      list.push(option)
      map.set(option.group, list)
    }
    return Array.from(map.entries())
  }, [options])

  const handleSelect = (nextValue: string) => {
    onChange(nextValue === value && clearable ? '' : nextValue)
    setOpen(false)
  }

  const triggerContent: ReactNode = (
    <span className={cn('truncate', !selected && 'text-muted-foreground')}>
      {selected ? selected.label : placeholder}
    </span>
  )

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          aria-invalid={ariaInvalid || undefined}
          aria-describedby={ariaDescribedBy}
          disabled={disabled}
          className={cn('w-full justify-between font-normal', className)}
        >
          {triggerContent}
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {clearable && value && !disabled && (
              <span
                role="button"
                tabIndex={0}
                aria-label="清空选择"
                className="rounded-sm p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  onChange('')
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    event.stopPropagation()
                    onChange('')
                  }
                }}
              >
                <XIcon className="size-3.5" aria-hidden="true" />
              </span>
            )}
            <ChevronsUpDownIcon className="size-4 opacity-60" aria-hidden="true" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] min-w-56 p-0"
        onOpenAutoFocus={(event) => {
          // 避免移动端弹层打开时直接弹起软键盘；桌面仍可通过 Tab/点击进入搜索框
          if (window.matchMedia('(pointer: coarse)').matches) event.preventDefault()
        }}
      >
        <Command>
          <CommandInput placeholder={searchPlaceholder} aria-label={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{emptyText}</CommandEmpty>
            {groups.map(([group, groupOptions]) => (
              <CommandGroup key={group ?? '__ungrouped__'} heading={group}>
                {groupOptions.map((option) => (
                  <CommandItem
                    key={option.value}
                    value={`${option.label} ${option.value} ${option.group ?? ''} ${(option.keywords ?? []).join(' ')}`}
                    disabled={option.disabled}
                    onSelect={() => handleSelect(option.value)}
                  >
                    <CheckIcon
                      className={cn(
                        'size-4',
                        option.value === value ? 'opacity-100' : 'opacity-0',
                      )}
                      aria-hidden="true"
                    />
                    <span className="truncate">{option.label}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
