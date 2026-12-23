import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { Search } from 'lucide-react'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

/** 面包屑切换选项 */
export interface BreadcrumbSwitchOption {
  key: string
  label: string
  /** 悬浮文字提示（用于截断项） */
  tooltip?: string
}

/** 单个面包屑项 */
export interface BreadcrumbSwitchItem {
  label: string
  /** 点击跳转链接 */
  href?: string
  /** 点击回调 */
  onClick?: () => void
  /** 悬浮浮窗内选项列表（有此项时触发悬浮浮窗） */
  options?: BreadcrumbSwitchOption[]
  /** 当前选中项的 key */
  currentKey?: string
  /** 切换回调 */
  onSwitch?: (key: string) => void
  /** 选项列表是否加载中 */
  loading?: boolean
  /** 浮窗标题文本 */
  popoverTitle?: string
  /** 浮窗打开时的回调（用于按需加载数据） */
  onPopoverOpen?: () => void
}

interface BreadcrumbSwitcherProps {
  items: BreadcrumbSwitchItem[]
  /** 无障碍导航名；默认「面包屑」，目录页可传「目录路径」与顶栏全局面包屑区分 */
  ariaLabel?: string
  className?: string
}

/**
 * 面包屑悬浮切换组件（v2 2026-12 迁移到 Radix Popover + shadcn Input/Skeleton）
 *
 * 为什么这么写：
 * - 旧版依赖 AntD Popover 的 trigger=['hover'] + 300ms 延迟；Radix 不内置悬浮触发，
 *   这里保留 300ms 进入/150ms 离开延迟（避免快速划过误弹），同时支持键盘聚焦/Esc 关闭；
 * - 搜索、分页滚动加载（每批 20 条）、首次打开按需加载回调、切换后关闭等行为全部保留；
 * - 所有 data-testid 契约保留（popover-content/search/list/empty/option-x/dot-x），
 *   便于既有测试迁移；颜色改为语义 token（选中态 bg-accent/bg-primary）。
 */
export default function BreadcrumbSwitcher({
  items,
  ariaLabel = '面包屑',
  className,
}: BreadcrumbSwitcherProps) {
  return (
    <nav
      aria-label={ariaLabel}
      className={cn('flex items-center text-sm text-muted-foreground', className)}
    >
      {items.map((item, idx) => (
        <span key={idx} className="inline-flex items-center">
          <BreadcrumbEntry item={item} isLast={idx === items.length - 1} />
          {idx < items.length - 1 && (
            <span
              aria-hidden="true"
              data-testid="breadcrumb-separator"
              className="mx-1 text-border"
            >
              /
            </span>
          )}
        </span>
      ))}
    </nav>
  )
}

function BreadcrumbEntry({ item, isLast }: { item: BreadcrumbSwitchItem; isLast: boolean }) {
  const { label, href, onClick, onSwitch, options, loading } = item

  // 无浮窗切换能力（无 onSwitch 且无有效 options）→ 普通链接/按钮/纯文本
  // v1 (2026-07): loading 存在时即使 options 为空也要渲染为浮窗项，便于展示骨架
  if (!onSwitch && !loading && (!options || options.length === 0)) {
    if (href) {
      return (
        <a
          href={href}
          onClick={
            onClick
              ? (event: MouseEvent<HTMLAnchorElement>) => {
                  // v13 (2026-12，多级路由): 允许面包屑同时是真实链接与 SPA 跳转。
                  // 为什么拦截：普通左键点击走前端 navigate 避免整页刷新；带修饰键/中键
                  // 保留浏览器新标签页/新窗口行为，复制链接也能拿到真实 href。
                  if (
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey ||
                    event.button !== 0
                  ) {
                    return
                  }
                  event.preventDefault()
                  onClick()
                }
              : undefined
          }
          className={cn(
            'rounded px-1 py-0.5 transition-colors hover:bg-muted hover:text-foreground',
            isLast && 'font-medium text-foreground',
          )}
        >
          {label}
        </a>
      )
    }
    if (onClick) {
      return (
        <button
          type="button"
          onClick={onClick}
          className={cn(
            'rounded px-1 py-0.5 transition-colors hover:bg-muted hover:text-foreground',
            isLast && 'font-medium text-foreground',
          )}
        >
          {label}
        </button>
      )
    }
    return (
      <span
        aria-current={isLast ? 'page' : undefined}
        className={cn(
          'px-1 py-0.5',
          isLast && 'font-medium text-foreground',
        )}
      >
        {label}
      </span>
    )
  }

  return <BreadcrumbHoverItem item={item} isLast={isLast} />
}

function BreadcrumbHoverItem({ item, isLast }: { item: BreadcrumbSwitchItem; isLast: boolean }) {
  const {
    label,
    href,
    onClick,
    options = [],
    currentKey,
    onSwitch,
    loading,
    popoverTitle,
    onPopoverOpen,
  } = item
  const [open, setOpen] = useState(false)
  const [searchText, setSearchText] = useState('')
  const [visibleCount, setVisibleCount] = useState(20)
  // v13 (2026-12，用户要求点击面包屑下拉): 点击打开的浮窗不应因鼠标移出触发项而关闭；
  // 用 pinned 标记区分“悬浮临时打开”与“点击固定打开”，直到选择、点击外部或按 Esc。
  const pinnedRef = useRef(false)
  const enterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const openedRef = useRef(false)

  const openNow = useCallback(() => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current)
      leaveTimerRef.current = null
    }
    if (!openedRef.current && onPopoverOpen) {
      openedRef.current = true
      onPopoverOpen()
    }
    setOpen(true)
  }, [onPopoverOpen])

  const scheduleOpen = useCallback(() => {
    if (enterTimerRef.current) clearTimeout(enterTimerRef.current)
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current)
      leaveTimerRef.current = null
    }
    enterTimerRef.current = setTimeout(() => {
      enterTimerRef.current = null
      openNow()
    }, 300)
  }, [openNow])

  const scheduleClose = useCallback(() => {
    if (pinnedRef.current) return
    if (enterTimerRef.current) {
      clearTimeout(enterTimerRef.current)
      enterTimerRef.current = null
    }
    if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current)
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null
      setOpen(false)
    }, 150)
  }, [])

  const closeNow = useCallback(() => {
    // 为什么连 enter 定时器一起清：鼠标停留触发项时 scheduleOpen 仍在排队，
    // 若 Esc/点击外部刚好先关闭浮窗，补发的 openNow 会让浮窗“关不掉”。关闭即取消所有待触发打开。
    if (enterTimerRef.current) {
      clearTimeout(enterTimerRef.current)
      enterTimerRef.current = null
    }
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current)
      leaveTimerRef.current = null
    }
    pinnedRef.current = false
    setOpen(false)
  }, [])

  // 清理未触发的定时器，避免卸载后 setState
  useEffect(() => {
    return () => {
      if (enterTimerRef.current) clearTimeout(enterTimerRef.current)
      if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current)
    }
  }, [])

  // 关闭后延迟重置搜索与分页，等待收起动画结束
  useEffect(() => {
    if (!open) {
      const t = setTimeout(() => {
        setSearchText('')
        setVisibleCount(20)
      }, 200)
      return () => clearTimeout(t)
    }
  }, [open])

  const filtered = searchText.trim()
    ? options.filter((o) => o.label.toLowerCase().includes(searchText.toLowerCase()))
    : options

  const visible = filtered.slice(0, visibleCount)
  const hasMore = visibleCount < filtered.length

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (!hasMore) return
      const target = e.currentTarget
      if (target.scrollHeight - target.scrollTop - target.clientHeight < 30) {
        setVisibleCount((prev) => prev + 20)
      }
    },
    [hasMore],
  )

  const handleSelect = useCallback(
    (key: string) => {
      closeNow()
      onSwitch?.(key)
    },
    [onSwitch, closeNow],
  )

  const handlePopoverOpenChange = useCallback(
    (next: boolean) => {
      if (next) {
        openNow()
      } else {
        closeNow()
      }
    },
    [openNow, closeNow],
  )

  const header: ReactNode = loading ? (
    <div className="flex w-64 flex-col gap-2 p-1" data-testid="popover-loading">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  ) : (
    <div className="flex min-w-[240px] max-w-[340px] flex-col gap-2" data-testid="popover-content">
      {popoverTitle && <div className="truncate text-xs text-muted-foreground">{popoverTitle}</div>}
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          data-testid="popover-search"
          aria-label="搜索切换项"
          placeholder="搜索..."
          className="h-8 pl-8 text-sm"
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value)
            setVisibleCount(20)
          }}
        />
      </div>
      <div
        data-testid="popover-list"
        className="flex max-h-[320px] flex-col overflow-y-auto"
        onScroll={handleScroll}
      >
        {visible.length === 0 ? (
          <div className="py-2 text-center text-xs text-muted-foreground" data-testid="popover-empty">
            无匹配结果
          </div>
        ) : (
          visible.map((opt) => {
            const active = opt.key === currentKey
            return (
              <button
                key={opt.key}
                type="button"
                data-testid={`popover-option-${opt.key}`}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors',
                  active
                    ? 'bg-accent text-accent-foreground'
                    : 'text-foreground hover:bg-muted',
                )}
                onClick={() => handleSelect(opt.key)}
                title={opt.tooltip || opt.label}
              >
                <span
                  aria-hidden="true"
                  data-testid={`dot-${opt.key}`}
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    active ? 'bg-primary' : 'bg-transparent',
                  )}
                />
                <span className="truncate">{opt.label}</span>
              </button>
            )
          })
        )}
        {hasMore && (
          <div className="py-1 text-center text-xs text-muted-foreground">
            滚动加载更多 ({visibleCount}/{filtered.length})
          </div>
        )}
      </div>
      <div className="border-t border-border pt-1 text-xs text-muted-foreground">
        共 {filtered.length} 项
        {searchText && ` (筛选自 ${options.length})`}
      </div>
    </div>
  )

  return (
    <Popover open={open} onOpenChange={handlePopoverOpenChange}>
      {href ? (
        <PopoverAnchor asChild>
          <a
            href={href}
            data-testid={`crumb-hover-${label}`}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-current={isLast ? 'page' : undefined}
            className={cn(
              'rounded px-1 py-0.5 underline decoration-dotted underline-offset-4 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isLast && 'font-medium text-foreground',
            )}
            onMouseEnter={scheduleOpen}
            onMouseLeave={scheduleClose}
            onBlur={scheduleClose}
            onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
              // v13 (2026-12，用户反馈): 点击/Enter 跳转普通链接；键盘用 ArrowDown 打开快速切换，
              // 鼠标悬浮也打开下拉，避免“点击只出下拉不跳转”。
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                pinnedRef.current = true
                openNow()
              }
            }}
            onClick={(event: MouseEvent<HTMLAnchorElement>) => {
              if (!onClick) return
              // 带修饰键/中键保留浏览器新标签页行为；普通左键走 SPA 跳转，并关闭已悬浮打开的下拉。
              if (
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey ||
                event.button !== 0
              ) {
                return
              }
              event.preventDefault()
              closeNow()
              onClick()
            }}
          >
            {label}
          </a>
        </PopoverAnchor>
      ) : (
        <PopoverAnchor asChild>
          <button
            type="button"
            data-testid={`crumb-hover-${label}`}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-current={isLast ? 'page' : undefined}
            className={cn(
              'rounded px-1 py-0.5 underline decoration-dotted underline-offset-4 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isLast && 'font-medium text-foreground',
            )}
            onMouseEnter={scheduleOpen}
            onMouseLeave={scheduleClose}
            onBlur={scheduleClose}
            onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                pinnedRef.current = true
                openNow()
              }
            }}
            onClick={(event) => {
              // 没有 href 的切换项（如详情页当前流水线）点击仍固定打开下拉；
              // 有链接的项上面走跳转分支。
              event.preventDefault()
              pinnedRef.current = true
              openNow()
            }}
          >
            {label}
          </button>
        </PopoverAnchor>
      )}
      <PopoverContent
        align="start"
        sideOffset={6}
        className="w-auto p-2"
        onMouseEnter={() => {
          if (leaveTimerRef.current) {
            clearTimeout(leaveTimerRef.current)
            leaveTimerRef.current = null
          }
        }}
        onMouseLeave={scheduleClose}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {header}
      </PopoverContent>
    </Popover>
  )
}
