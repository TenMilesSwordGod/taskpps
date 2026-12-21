import { marked } from 'marked'

marked.setOptions({ breaks: true, gfm: true })

const ALLOWED_TAGS = new Set([
  'a', 'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'del', 's', 'code', 'pre', 'blockquote',
  'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr',
  'th', 'td', 'img', 'span', 'div', 'input',
])

const ALLOWED_ATTRS = new Set([
  'href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'align', 'start', 'class', 'type', 'checked', 'disabled',
])

/**
 * HTML 清理（2026-12 迁移新增）
 *
 * 为什么这么写：
 * - 旧实现有两套：ResultViewer 用正则过滤，PluginDetailModal 直接把 marked 输出注入 DOM；
 *   集中到 lib 层后所有 Markdown/HTML 渲染共用同一白名单，修复插件帮助信息的 XSS 隐患；
 * - 正则黑名单容易被属性变形绕过，这里优先用 DOMParser 做「标签/属性白名单」清洗；
 * - 链接协议只允许 http/https/mailto/站内相对路径，图片只允许 http/https/相对路径/data:image；
 * - 无 DOM 环境（理论上不会出现在本 SPA 的 SSR 流程）回退到严格正则，仅作防御。
 */
export function sanitizeHtml(html: string): string {
  if (!html) return ''
  if (typeof DOMParser === 'undefined') {
    return html
      .replace(/<\s*\/?\s*(script|iframe|object|embed|form|link|meta|base|applet|style)\b[^>]*>/gi, '')
      .replace(/\s+on\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]*)/gi, '')
      .replace(/(href|src)\s*=\s*["']\s*(javascript|vbscript|data):/gi, '$1="#"')
  }

  const doc = new DOMParser().parseFromString(html, 'text/html')
  const walk = (parent: Element) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === Node.COMMENT_NODE) {
        node.remove()
        continue
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue
      const element = node as Element
      const tag = element.tagName.toLowerCase()
      if (!ALLOWED_TAGS.has(tag) || tag === 'input') {
        element.remove()
        continue
      }
      for (const attr of Array.from(element.attributes)) {
        const name = attr.name.toLowerCase()
        const rawValue = attr.value.trim()
        if (!ALLOWED_ATTRS.has(name) || name.startsWith('on')) {
          element.removeAttribute(attr.name)
          continue
        }
        if (name === 'href') {
          const safe = /^(https?:|mailto:|\/|#)/i.test(rawValue)
          if (!safe) element.removeAttribute(attr.name)
          else if (/^https?:/i.test(rawValue)) {
            element.setAttribute('target', '_blank')
            element.setAttribute('rel', 'noopener noreferrer')
          }
        }
        if (name === 'src') {
          const safe = /^(https?:|\/|\.\/|data:image\/)/i.test(rawValue)
          if (!safe) element.removeAttribute(attr.name)
        }
      }
      walk(element)
    }
  }
  walk(doc.body)
  return doc.body.innerHTML
}

/** Markdown → 清理后的 HTML；marked 同步模式始终返回 string */
export function markdownToSafeHtml(markdown: string): string {
  if (!markdown) return ''
  const parsed = marked.parse(markdown)
  return sanitizeHtml(typeof parsed === 'string' ? parsed : String(parsed))
}
