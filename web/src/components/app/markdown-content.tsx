import { useMemo } from 'react'
import { cn } from '@/lib/utils'
import { markdownToSafeHtml, sanitizeHtml } from '@/lib/markdown'

interface MarkdownContentProps {
  content?: string | null
  /** markdown：按 Markdown 渲染；html：按已有 HTML 清洗后渲染 */
  format?: 'markdown' | 'html'
  className?: string
  emptyText?: string
}

/**
 * Markdown / 可信 HTML 内容展示（2026-12 迁移新增）
 *
 * 为什么这么写：
 * - 插件帮助、运行结果、collector 输出都需要富文本渲染；统一封装后清洗逻辑只有一份，
 *   并自动带上 prose 语义 token（浅深主题无需调用点手写颜色）；
 * - useMemo 避免日志/状态轮询重渲染时反复解析 Markdown；
 * - 空内容返回可选的空文案，调用方不再重复判空。
 */
export function MarkdownContent({
  content,
  format = 'markdown',
  className,
  emptyText,
}: MarkdownContentProps) {
  const html = useMemo(() => {
    if (!content) return ''
    return format === 'markdown' ? markdownToSafeHtml(content) : sanitizeHtml(content)
  }, [content, format])

  if (!html) {
    return emptyText ? <p className="text-sm text-muted-foreground">{emptyText}</p> : null
  }

  return (
    <div
      className={cn(
        'prose prose-sm max-w-none break-words text-sm leading-relaxed',
        '[&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-border [&_th]:bg-muted/50 [&_th]:px-2 [&_th]:py-1 [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1',
        className,
      )}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
