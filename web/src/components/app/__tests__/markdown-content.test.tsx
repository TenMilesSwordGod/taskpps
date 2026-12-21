import { describe, expect, it } from 'vitest'
import { renderWithProviders, screen } from '@/test/render'
import { MarkdownContent } from '@/components/app/markdown-content'
import { sanitizeHtml } from '@/lib/markdown'

describe('MarkdownContent / sanitizeHtml', () => {
  it('渲染 Markdown 标题与表格', () => {
    const { container } = renderWithProviders(
      <MarkdownContent content={'## 使用说明\n\n| 参数 | 含义 |\n| --- | --- |\n| TAG | 版本 |'} />,
    )
    expect(screen.getByRole('heading', { name: '使用说明' })).toBeInTheDocument()
    expect(container.querySelector('table')).toBeInTheDocument()
    expect(container.querySelector('.prose')).toBeInTheDocument()
  })

  it('移除脚本、事件属性与 javascript: 链接', () => {
    const dirty = '<p onclick="alert(1)">安全文本</p><script>alert(2)</script><a href="javascript:alert(3)">坏链接</a><img src="javascript:alert(4)" />'
    const clean = sanitizeHtml(dirty)
    expect(clean).toContain('安全文本')
    expect(clean).not.toMatch(/script|onclick|javascript:/i)
  })

  it('外部链接补 target=_blank 与 rel', () => {
    const clean = sanitizeHtml('<a href="https://example.com">文档</a><a href="/runs">站内</a>')
    expect(clean).toContain('target="_blank"')
    expect(clean).toContain('rel="noopener noreferrer"')
    expect(clean).not.toContain('href="/runs" rel=')
  })

  it('空内容可选展示兜底文案', () => {
    renderWithProviders(<MarkdownContent content="" emptyText="暂无帮助信息" />)
    expect(screen.getByText('暂无帮助信息')).toBeInTheDocument()
  })
})
