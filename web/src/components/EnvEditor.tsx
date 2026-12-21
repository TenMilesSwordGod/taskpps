import { useState, useEffect, useCallback, useRef } from 'react'
import { CircleHelp, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface EnvEntry {
  id: number
  key: string
  value: string
}

interface EnvEditorProps {
  value?: Record<string, string>
  onChange?: (value: Record<string, string>) => void
  /**
   * 覆盖标题旁的提示内容：默认提示含流水线模板语法（${credential...} 等），
   * 服务器执行环境不支持模板解析，需传入不含该语法说明的文案，避免误导。
   */
  tooltip?: React.ReactNode
}

let nextId = 0
function genId() {
  nextId += 1
  return nextId
}

function buildEntries(obj: Record<string, string> | undefined): EnvEntry[] {
  if (!obj || Object.keys(obj).length === 0) {
    return [{ id: genId(), key: '', value: '' }]
  }
  return Object.entries(obj).map(([k, v]) => ({ id: genId(), key: k, value: v }))
}

function entriesToObj(entries: EnvEntry[]): Record<string, string> {
  const result: Record<string, string> = {}
  for (const e of entries) {
    if (e.key.trim()) {
      result[e.key.trim()] = e.value
    }
  }
  return result
}

/**
 * 环境变量键值编辑器（v2 2026-12 迁移到 shadcn Input/Button/Tooltip）
 *
 * 为什么保留内部 entries 状态而不是直接受控：
 * - 业务侧以对象形式受控（value/onChange），但编辑过程中无法保留空行/半输入 key；
 *   内部维护带稳定 id 的行数组，用户连续输入时 React key 不变化，避免光标/值丢失；
 * - 仅在外部对象真的变化时回灌（用 valueRef + JSON 比较），避免父组件重渲染覆盖正在输入的行；
 * - 删除/添加按钮与帮助图标均为可聚焦 button，图标用 lucide 并带可访问名称；
 *   配色全部走语义 token（text-muted-foreground / text-destructive / border-border）。
 */
export default function EnvEditor({ value, onChange, tooltip }: EnvEditorProps) {
  const [entries, setEntries] = useState<EnvEntry[]>(() => buildEntries(value))
  const valueRef = useRef(value)
  const syncingRef = useRef(false)

  useEffect(() => {
    const prev = valueRef.current
    if (JSON.stringify(value) !== JSON.stringify(prev)) {
      valueRef.current = value
      syncingRef.current = true
      setEntries((prevEntries) => {
        if (!value || Object.keys(value).length === 0) {
          return [{ id: genId(), key: '', value: '' }]
        }
        const prevMap = new Map(prevEntries.map((e) => [e.key, e]))
        return Object.entries(value).map(([k, v]) => {
          const existing = k ? prevMap.get(k) : undefined
          return existing ? { ...existing, value: v } : { id: genId(), key: k, value: v }
        })
      })
    }
  }, [value])

  useEffect(() => {
    if (syncingRef.current) {
      syncingRef.current = false
      return
    }
    onChange?.(entriesToObj(entries))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries])

  const addRow = useCallback(() => {
    setEntries((prev) => [...prev, { id: genId(), key: '', value: '' }])
  }, [])

  const removeRow = useCallback((id: number) => {
    setEntries((prev) => {
      const next = prev.filter((e) => e.id !== id)
      return next.length === 0 ? [{ id: genId(), key: '', value: '' }] : next
    })
  }, [])

  const updateRow = useCallback((id: number, field: 'key' | 'value', val: string) => {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, [field]: val } : e)))
  }, [])

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          环境变量
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="环境变量语法说明"
              className="text-muted-foreground"
            >
              <CircleHelp aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs whitespace-normal">
            {tooltip ?? (
              <div className="flex flex-col gap-1 text-xs leading-relaxed">
                <div>支持以下变量引用语法：</div>
                <div>
                  <code>{'${credential.<name>}'}</code> — 引用凭证
                </div>
                <div>
                  <code>{'${env.<name>}'}</code> — 引用环境变量
                </div>
                <div>
                  <code>{'${task.<name>.output}'}</code> — 引用上游任务输出
                </div>
              </div>
            )}
          </TooltipContent>
        </Tooltip>
      </div>
      {entries.map((entry) => {
        const isOnlyEmpty = entries.length === 1 && !entry.key && !entry.value
        return (
          <div key={entry.id} className="grid grid-cols-[1fr_1fr_auto] items-center gap-1.5">
            <Input
              aria-label="环境变量名"
              className="h-8 font-mono text-xs"
              placeholder="KEY"
              value={entry.key}
              onChange={(e) => updateRow(entry.id, 'key', e.target.value)}
            />
            <Input
              aria-label="环境变量值"
              className="h-8 font-mono text-xs"
              placeholder="VALUE"
              value={entry.value}
              onChange={(e) => updateRow(entry.id, 'value', e.target.value)}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="删除环境变量"
              className="text-muted-foreground hover:text-destructive"
              onClick={() => removeRow(entry.id)}
              disabled={isOnlyEmpty}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        )
      })}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={addRow}
        className="w-full border-dashed text-muted-foreground hover:text-foreground"
      >
        <Plus data-icon="inline-start" />
        添加
      </Button>
    </div>
  )
}
