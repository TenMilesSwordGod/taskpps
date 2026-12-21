import {
  cloneElement,
  isValidElement,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, X } from 'lucide-react'
import dayjs from 'dayjs'
import type { TaskRunResponse, TaskStatus } from '@/types'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

/** 各状态对应的语义文字/圆点色 class（不使用旧 hex 与 nodeTokens 的 AntD 时代配色） */
const STATUS_CLASS: Record<TaskStatus, { text: string; dot: string }> = {
  pending: { text: 'text-muted-foreground', dot: 'bg-muted-foreground/60' },
  running: { text: 'text-info', dot: 'bg-info' },
  success: { text: 'text-success', dot: 'bg-success' },
  failed: { text: 'text-destructive', dot: 'bg-destructive' },
  skipped: { text: 'text-muted-foreground', dot: 'bg-muted-foreground/50' },
  cancelled: { text: 'text-muted-foreground', dot: 'bg-muted-foreground/50' },
}

function statusClass(status: TaskStatus) {
  return STATUS_CLASS[status] ?? STATUS_CLASS.pending
}

/** 子流水线状态汇总（优先级：failed > running > 其他） */
function groupStatusClass(tasks: TaskRunResponse[]): string {
  if (tasks.some((t) => t.status === 'failed')) return 'bg-destructive'
  if (tasks.some((t) => t.status === 'running')) return 'bg-info'
  return 'bg-success'
}

/** 按 subpipeline_name 分组，保持顺序 */
function groupBySubpipeline(tasks: TaskRunResponse[]): Map<string, TaskRunResponse[]> {
  const map = new Map<string, TaskRunResponse[]>()
  for (const t of tasks) {
    const key = t.subpipeline_name || ''
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(t)
  }
  return map
}

interface Props {
  runId?: string
  tasks?: TaskRunResponse[]
  taskSummary?: Record<string, number>
  children: ReactNode
}

/**
 * 任务进度浮层（v2 2026-12 迁移到 Radix Popover + 语义 token）
 *
 * 为什么这么写：
 * - 旧 AntD Popover 支持 hover/focus 触发；Radix Popover 默认点击触发，这里用 PopoverAnchor +
 *   受控 open 保留「悬浮/聚焦即显示、离开失焦关闭」的既有体验，同时避免点击空白误触发；
 * - 保留 hover 时按 runId 拉取最新 /api/runs/:id 并回写 React Query 缓存的行为（issue #82/#221），
 *   防止双击/快速 hover 并发请求用 fetchingRef 去重；加载失败必须展示错误而不是停留在旧数据；
 * - data-testid="task-row" / "task-list-scroll" / "task-time" 与行内 flexDirection/maxHeight
 *   作为既有测试/外部可能依赖的结构契约保留；颜色全部换为语义 token class；
 * - 运行中任务使用 Loader2 animate-spin（测试/用户都能感知活动状态），减少动效时由全局样式收敛。
 */
export default function PipelineProgressPopover({ runId, tasks, taskSummary, children }: Props) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)

  const [loadedTasks, setLoadedTasks] = useState<TaskRunResponse[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const fetchingRef = useRef(false)

  const handleOpenChange = useCallback(
    async (visible: boolean) => {
      setOpen(visible)
      if (!visible || !runId) return

      if (fetchingRef.current) return

      setLoading(true)
      setLoadError(null)
      fetchingRef.current = true
      try {
        const res = await fetch(`/api/runs/${runId}`)
        if (res.ok) {
          const data = await res.json()
          setLoadedTasks(data.tasks ?? [])
          queryClient.setQueryData(['run', runId], data)
        } else {
          setLoadError(`HTTP ${res.status}`)
        }
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : '网络错误')
      } finally {
        setLoading(false)
        fetchingRef.current = false
      }
    },
    [runId, queryClient],
  )

  const effectiveTasks = useMemo(() => {
    if (loadedTasks && loadedTasks.length > 0) return loadedTasks
    if (tasks && tasks.length > 0) return tasks
    return null
  }, [loadedTasks, tasks])

  const groups = useMemo(() => {
    if (!effectiveTasks) return null
    return groupBySubpipeline(effectiveTasks)
  }, [effectiveTasks])

  const hasData = useMemo(() => {
    if (effectiveTasks && effectiveTasks.length > 0) return true
    if (taskSummary && Object.keys(taskSummary).length > 0) return true
    return false
  }, [effectiveTasks, taskSummary])

  if (!hasData && !runId) return <>{children}</>

  // 把 hover/focus 事件组合到调用方传入的触发元素上，保留其自身事件与 tabIndex
  const child = isValidElement(children)
    ? (children as React.ReactElement<Record<string, unknown>>)
    : null
  const trigger = child
    ? cloneElement(child, {
        onMouseEnter: (event: React.MouseEvent) => {
          ;(child.props.onMouseEnter as ((e: React.MouseEvent) => void) | undefined)?.(event)
          void handleOpenChange(true)
        },
        onMouseLeave: (event: React.MouseEvent) => {
          ;(child.props.onMouseLeave as ((e: React.MouseEvent) => void) | undefined)?.(event)
          void handleOpenChange(false)
        },
        onFocus: (event: React.FocusEvent) => {
          ;(child.props.onFocus as ((e: React.FocusEvent) => void) | undefined)?.(event)
          void handleOpenChange(true)
        },
        onBlur: (event: React.FocusEvent) => {
          ;(child.props.onBlur as ((e: React.FocusEvent) => void) | undefined)?.(event)
          void handleOpenChange(false)
        },
        tabIndex: typeof child.props.tabIndex === 'number' ? child.props.tabIndex : 0,
      })
    : (
        <span
          tabIndex={0}
          onMouseEnter={() => void handleOpenChange(true)}
          onMouseLeave={() => void handleOpenChange(false)}
          onFocus={() => void handleOpenChange(true)}
          onBlur={() => void handleOpenChange(false)}
        >
          {children}
        </span>
      )

  return (
    <Popover open={open} onOpenChange={(next) => void handleOpenChange(next)}>
      <PopoverAnchor asChild>{trigger}</PopoverAnchor>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={8}
        className="w-[340px] max-w-[calc(100vw-2rem)] p-3"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 pb-2">
          <span className="text-xs font-medium text-foreground">任务进度</span>
          {loading && <Spinner className="size-3.5 text-muted-foreground" aria-hidden="true" role="presentation" aria-label={undefined} />}
        </div>

        {loading && !groups && (
          <div className="flex items-center justify-center py-4">
            <Spinner className="size-4 text-muted-foreground" aria-hidden="true" role="presentation" aria-label={undefined} />
          </div>
        )}

        {!loading && loadError && (
          <div role="alert" className="px-1 py-2 text-xs text-destructive">
            加载失败：{loadError}
          </div>
        )}

        {!loading && !loadError && groups && groups.size > 0 && (
          <div
            data-testid="task-list-scroll"
            className="max-h-[480px] overflow-y-auto"
            style={{ maxHeight: 480 }}
          >
            {[...groups.entries()].map(([subpipeline, subTasks]) => (
              <div key={subpipeline} className="mb-2 last:mb-0">
                <div className="mb-1 flex items-center gap-1.5 border-b border-border pb-1">
                  <span
                    aria-hidden="true"
                    className={cn('size-2 shrink-0 rounded-sm', groupStatusClass(subTasks))}
                  />
                  <span className="truncate text-xs font-semibold text-foreground">
                    {subpipeline || '主流水线'}
                  </span>
                  <span className="ml-auto shrink-0 font-mono text-[11px] text-muted-foreground">
                    {subTasks.filter((t) => t.status === 'success').length}/{subTasks.length}
                  </span>
                </div>

                {subTasks.map((t) => {
                  const tone = statusClass(t.status)
                  return (
                    <div
                      key={t.task_name}
                      data-testid="task-row"
                      className="flex flex-col py-0.5 pl-3.5"
                      style={{ display: 'flex', flexDirection: 'column' }}
                    >
                      <div className="flex items-center gap-1.5 text-xs">
                        <span
                          aria-hidden="true"
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            tone.dot,
                            t.status === 'running' && 'animate-pulse',
                          )}
                        />
                        <span className={cn('flex-1 truncate select-text', tone.text)}>
                          {t.task_name.includes('.')
                            ? t.task_name.split('.').pop()
                            : t.task_name}
                        </span>
                      </div>
                      {(t.finished_at ||
                        t.status === 'success' ||
                        t.status === 'failed' ||
                        t.status === 'running') && (
                        <div className="mt-px flex items-center gap-1 pl-3 text-[10px] text-muted-foreground">
                          {t.finished_at && (
                            <span data-testid="task-time" className="whitespace-nowrap font-mono">
                              {dayjs(t.finished_at).format('MM-DD HH:mm:ss')}
                            </span>
                          )}
                          {t.status === 'success' && (
                            <Check aria-hidden="true" className="size-2.5 shrink-0 text-success" />
                          )}
                          {t.status === 'failed' && (
                            <X aria-hidden="true" className="size-2.5 shrink-0 text-destructive" />
                          )}
                          {t.status === 'running' && (
                            <Loader2
                              aria-hidden="true"
                              className="size-2.5 shrink-0 animate-spin text-info"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        )}

        {!loading && !loadError && !groups && taskSummary && Object.keys(taskSummary).length > 0 && (
          <div className="flex flex-col gap-0.5 py-1">
            {Object.entries(taskSummary).map(([status, count]) => {
              const tone = statusClass(status as TaskStatus)
              return (
                <div key={status} className="flex items-center gap-2 py-0.5 text-xs">
                  <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', tone.dot)} />
                  <span className="flex-1 text-foreground">{status}</span>
                  <span className={cn('font-mono font-semibold', tone.text)}>{count}</span>
                </div>
              )
            })}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
