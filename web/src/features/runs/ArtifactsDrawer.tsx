import { useMemo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ChevronRight, Download } from 'lucide-react'
import { useArtifacts } from '@/api/runs'
import type { ArtifactItem } from '@/types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { PageLoader } from '@/components/app/page-loader'
import { cn } from '@/lib/utils'

export interface ArtifactsDrawerProps {
  runId: string
  open: boolean
  onClose: () => void
}

/**
 * v2 (2026-12): 自建产物树节点类型（替代 antd DataNode）
 *
 * 为什么保留「分组 -> 叶子」两层结构：产物接口按 task_name 分组返回，
 * 下载逻辑需要从勾选的叶子 key 反查原始 ArtifactItem（见 getCheckedItems），
 * 类型收敛在本文件并导出，测试无需再依赖 AntD 类型。
 */
export interface ArtifactLeafNode {
  key: string
  title: string
  item: ArtifactItem
}

export interface ArtifactTreeNode {
  key: string
  title: string
  children: ArtifactLeafNode[]
}

function buildTree(artifacts: ArtifactItem[], defaultArtifacts: ArtifactItem[]): ArtifactTreeNode[] {
  const groups: Record<string, ArtifactItem[]> = {}
  for (const item of artifacts) {
    if (!groups[item.task_name]) groups[item.task_name] = []
    groups[item.task_name].push(item)
  }
  if (defaultArtifacts.length > 0) {
    groups['default'] = defaultArtifacts
  }
  return Object.entries(groups).map(([taskName, items]) => ({
    key: taskName,
    title: taskName,
    children: items.map((item) => ({
      key: `${item.task_name}/${item.path}`,
      title: item.path,
      item,
    })),
  }))
}

export function getCheckedItems(checkedKeys: string[], tree: ArtifactTreeNode[]): ArtifactItem[] {
  const keys = new Set(checkedKeys)
  const items: ArtifactItem[] = []
  for (const node of tree) {
    for (const child of node.children || []) {
      if (keys.has(child.key)) {
        items.push(child.item)
      }
    }
  }
  return items
}

/**
 * 构建产物抽屉（Issue #134）
 *
 * v2 (2026-12) 迁移决策：
 * - AntD Drawer → shadcn Sheet（补 Title/Description 满足 Radix a11y 要求）；
 * - AntD Tree（checkable + checkStrictly + defaultExpandAll）→ 语义 role=tree/treeitem 自建树 +
 *   Collapsible 折叠分组 + Checkbox 勾选叶子；分组不可勾选（保持 checkStrictly 只选叶子的语义）；
 * - 键盘交互：↑/↓/Home/End 移动、←/→ 折叠/展开或回父节点、Enter/Space 切换勾选/展开；
 * - 保留 getCheckedItems 与下载 URL 契约（单选直链 / 多选 zip）。
 */
export default function ArtifactsDrawer({ runId, open, onClose }: ArtifactsDrawerProps) {
  const { data, isLoading, error } = useArtifacts(open ? runId : undefined)
  const [checkedKeys, setCheckedKeys] = useState<string[]>([])
  // 记录「被折叠的分组」而不是「展开的分组」，默认即为全展开（等价旧 defaultExpandAll）
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set())

  const tree = useMemo(() => {
    if (!data) return []
    if (!data.artifacts?.length && !data.default?.length) return []
    return buildTree(data.artifacts || [], data.default || [])
  }, [data])

  const checkedItems = useMemo(() => getCheckedItems(checkedKeys, tree), [checkedKeys, tree])

  const setGroupOpen = (key: string, openGroup: boolean) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev)
      if (openGroup) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleChecked = (key: string) => {
    setCheckedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    )
  }

  /**
   * 产物树键盘导航（v2 2026-12）
   * 为什么放在容器层：树结构每次展开/折叠会增删子节点，按可见 DOM 查询 treeitem 最稳妥；
   * 与 TaskTree 保持一致的键位模型，两个树组件对用户来说是一套操作习惯。
   */
  const handleTreeKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const target = e.target as HTMLElement
    const item = target.closest<HTMLElement>('[role="treeitem"]')
    if (!item) return
    const treeEl = e.currentTarget
    const items = Array.from(treeEl.querySelectorAll<HTMLElement>('[role="treeitem"]'))
    const index = items.indexOf(item)
    const focusAt = (i: number) => {
      const next = items[i]
      if (next) next.focus()
    }
    const itemKey = item.dataset.key
    const expanded = item.getAttribute('aria-expanded')

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        focusAt(index + 1)
        break
      case 'ArrowUp':
        e.preventDefault()
        focusAt(index - 1)
        break
      case 'Home':
        e.preventDefault()
        focusAt(0)
        break
      case 'End':
        e.preventDefault()
        focusAt(items.length - 1)
        break
      case 'ArrowRight': {
        e.preventDefault()
        if (expanded === 'false' && itemKey) {
          setGroupOpen(itemKey, true)
        } else if (expanded === 'true') {
          const next = items[index + 1]
          if (next && Number(next.getAttribute('aria-level')) > Number(item.getAttribute('aria-level'))) {
            next.focus()
          }
        }
        break
      }
      case 'ArrowLeft': {
        e.preventDefault()
        if (expanded === 'true' && itemKey) {
          setGroupOpen(itemKey, false)
        } else {
          const parent = item.parentElement?.closest<HTMLElement>('[role="treeitem"]')
          if (parent) parent.focus()
        }
        break
      }
      case 'Enter':
      case ' ': {
        // 焦点在内部 Checkbox/折叠按钮时交给它们自己的键盘处理，避免双触发
        if (target !== item) break
        e.preventDefault()
        if (!itemKey) break
        if (expanded !== null) {
          setGroupOpen(itemKey, expanded !== 'true')
        } else {
          toggleChecked(itemKey)
        }
        break
      }
      default:
        break
    }
  }

  const handleDownload = () => {
    if (checkedItems.length === 0) return
    if (checkedItems.length === 1) {
      const item = checkedItems[0]
      window.open(`/api/runs/${runId}/artifacts/${item.task_name}/${item.path}`, '_blank')
    } else {
      window.open(`/api/runs/${runId}/artifacts/zip`, '_blank')
    }
  }

  if (!open) return null

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <SheetContent side="right" className="w-full gap-0 sm:max-w-[480px]">
        <SheetHeader>
          <SheetTitle>构建产物</SheetTitle>
          <SheetDescription className="sr-only">
            查看并下载该运行的构建产物文件，多选时打包为 zip 下载。
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
          {isLoading ? (
            <PageLoader label="加载产物…" className="py-12" />
          ) : error ? (
            <ErrorState title="加载产物失败" />
          ) : !tree.length ? (
            <EmptyState compact title="无构建产物" />
          ) : (
            <>
              <ul
                role="tree"
                aria-label="构建产物列表"
                data-testid="artifacts-tree"
                onKeyDown={handleTreeKeyDown}
                className="flex flex-col gap-1"
              >
                {tree.map((group) => {
                  const isExpanded = !collapsedKeys.has(group.key)
                  return (
                    <li
                      key={group.key}
                      role="treeitem"
                      aria-level={1}
                      aria-expanded={isExpanded}
                      aria-selected={false}
                      data-key={group.key}
                      tabIndex={0}
                      className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
                    >
                      <Collapsible
                        open={isExpanded}
                        onOpenChange={(next) => setGroupOpen(group.key, next)}
                      >
                        <div
                          data-tree-row
                          onClick={() => setGroupOpen(group.key, !isExpanded)}
                          className="flex items-center gap-1 rounded-md px-1 py-1 hover:bg-accent/50"
                        >
                          <CollapsibleTrigger asChild>
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={isExpanded ? `折叠 ${group.title}` : `展开 ${group.title}`}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                            >
                              <ChevronRight strokeWidth={1.75}
                                aria-hidden="true"
                                className={cn(
                                  'size-3.5 transition-transform',
                                  isExpanded && 'rotate-90',
                                )}
                              />
                            </button>
                          </CollapsibleTrigger>
                          <span className="truncate text-sm font-medium text-foreground">
                            {group.title}
                          </span>
                        </div>
                        <CollapsibleContent asChild>
                          <ul
                            role="group"
                            className="ml-3 flex flex-col gap-0.5 border-l border-border pl-2"
                          >
                            {group.children.map((leaf) => {
                              const checked = checkedKeys.includes(leaf.key)
                              return (
                                <li
                                  key={leaf.key}
                                  role="treeitem"
                                  aria-level={2}
                                  aria-selected={checked}
                                  aria-checked={checked}
                                  data-key={leaf.key}
                                  tabIndex={0}
                                  onClick={() => toggleChecked(leaf.key)}
                                  className="flex items-center gap-2 rounded-md px-2 py-1 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
                                >
                                  <Checkbox
                                    checked={checked}
                                    onCheckedChange={() => toggleChecked(leaf.key)}
                                    onClick={(e) => e.stopPropagation()}
                                    aria-label={`选择 ${leaf.title}`}
                                  />
                                  <span className="min-w-0 truncate text-sm text-foreground">
                                    {leaf.title}
                                  </span>
                                </li>
                              )
                            })}
                          </ul>
                        </CollapsibleContent>
                      </Collapsible>
                    </li>
                  )
                })}
              </ul>
              <div className="mt-auto">
                <Button
                  type="button"
                  onClick={handleDownload}
                  disabled={checkedItems.length === 0}
                >
                  <Download strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
                  {checkedItems.length >= 2 ? '下载 zip' : '下载'}
                </Button>
              </div>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
