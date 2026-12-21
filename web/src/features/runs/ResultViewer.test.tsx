import { describe, it, expect } from 'vitest'
import { renderWithProviders, screen } from '@/test/render'
import ResultViewer from './ResultViewer'
import type { ResultPageResponse } from '@/types'

function makeResultPage(overrides: Partial<ResultPageResponse> = {}): ResultPageResponse {
  return {
    run_id: 'run-1',
    pipeline_name: 'test-pipeline',
    status: 'success',
    format: 'html',
    stats: {
      status: 'success',
      status_display: '成功',
      pass_count: 3,
      fail_count: 0,
      blocked_count: 0,
      total_count: 3,
      started_at: '2024-01-01T00:00:00',
      finished_at: '2024-01-01T00:01:00',
      duration: '1m 0s',
    },
    html_content: '<h1>Test Result</h1><p>All tests passed.</p>',
    md_content: '# Test Result\n\nAll tests passed.',
    collector_mode: null,
    has_collector: false,
    collector_html: null,
    collector_md: null,
    generated_at: '2024-01-01T00:01:00',
    ...overrides,
  }
}

/** 结果正文容器（MarkdownContent/ResultSummary 的滚动区） */
function getResultBody(): Element | null {
  return document.querySelector('.flex-1.overflow-auto')
}

describe('<ResultViewer />', () => {
  it('renders native summary by default instead of injected html', () => {
    const data = makeResultPage()
    renderWithProviders(<ResultViewer data={data} />)
    expect(screen.getByText('执行结果')).toBeDefined()
    expect(screen.getByText('test-pipeline')).toBeDefined()
    expect(screen.getByText('100.0%')).toBeDefined()
    expect(screen.getByText('通过')).toBeDefined()
    expect(screen.getByText('失败')).toBeDefined()
    expect(screen.getByText('1m 0s')).toBeDefined()
    // 默认页不再注入后端的 html_content，避免外部样式污染
    expect(getResultBody()?.innerHTML).not.toContain('Test Result')
  })

  it('renders md content when format is md', () => {
    const data = makeResultPage({
      format: 'md',
      html_content: '',
      md_content: '# MD Title\n\nHello **world**.',
    })
    renderWithProviders(<ResultViewer data={data} />)
    expect(screen.getByText('执行结果')).toBeDefined()
    const htmlContent = getResultBody()
    expect(htmlContent?.innerHTML).toContain('MD Title')
    expect(htmlContent?.innerHTML).toContain('<strong>world</strong>')
  })

  it('renders only collector html when collector replaces default result', () => {
    const data = makeResultPage({
      has_collector: true,
      collector_mode: 'replace',
      collector_html: '<h1>ONLY COLLECTOR</h1>',
      collector_md: '# ONLY COLLECTOR',
    })
    renderWithProviders(<ResultViewer data={data} />)
    expect(screen.getByText('ONLY COLLECTOR')).toBeDefined()
    expect(screen.queryByText('通过率')).toBeNull()
  })

  it('renders collector markdown in replace mode when only collector_md is provided', () => {
    const data = makeResultPage({
      has_collector: true,
      collector_mode: 'replace',
      collector_html: null,
      collector_md: '## Collector MD\n\nReplaced **body**',
    })
    renderWithProviders(<ResultViewer data={data} />)
    expect(screen.getByText('Collector MD')).toBeDefined()
    expect(getResultBody()?.innerHTML).toContain('<strong>body</strong>')
    expect(screen.queryByText('通过率')).toBeNull()
  })

  it('renders native summary plus collector html in append mode', () => {
    const data = makeResultPage({
      has_collector: true,
      collector_mode: 'append',
      collector_html: '<h1>EXTRA CONTENT</h1>',
      collector_md: '# EXTRA CONTENT',
    })
    renderWithProviders(<ResultViewer data={data} />)
    expect(screen.getByText('通过率')).toBeDefined()
    expect(screen.getByText('EXTRA CONTENT')).toBeDefined()
  })

  it('sanitizes collector html', () => {
    const data = makeResultPage({
      has_collector: true,
      collector_mode: 'append',
      collector_html: '<h1>Safe</h1><script>alert("xss")</script>',
      collector_md: '',
    })
    renderWithProviders(<ResultViewer data={data} />)
    const container = getResultBody()
    expect(container?.innerHTML).not.toContain('<script')
    expect(container?.innerHTML).toContain('Safe')
  })

  it('sanitizes markdown html through MarkdownContent (no duplicate sanitize in ResultViewer)', () => {
    const data = makeResultPage({
      format: 'md',
      html_content: '',
      md_content: '# Safe Title\n\n<script>alert("xss")</script>\n\n<img src="http://example.com/a.png" onerror="alert(1)" alt="pic" />',
    })
    renderWithProviders(<ResultViewer data={data} />)
    const container = getResultBody()
    expect(container?.innerHTML).not.toContain('<script')
    expect(container?.innerHTML).not.toContain('onerror')
    expect(container?.innerHTML).toContain('Safe Title')
    expect(container?.innerHTML).toContain('example.com/a.png')
  })

  it('falls back to legacy html injection for old result.json without collector fields', () => {
    const data = makeResultPage({ has_collector: true, collector_mode: 'append' })
    delete data.collector_html
    delete data.collector_md
    renderWithProviders(<ResultViewer data={data} />)
    const container = getResultBody()
    expect(container?.innerHTML).toContain('Test Result')
  })

  it('shows collector badge when has_collector is true', () => {
    const data = makeResultPage({ has_collector: true, collector_mode: 'replace' })
    renderWithProviders(<ResultViewer data={data} />)
    const badge = screen.getByText('Replaced')
    expect(badge).toBeDefined()
    // 徽章可聚焦，键盘用户也能通过 Tooltip 读到替换/追加说明
    expect(badge).toHaveAttribute('tabindex', '0')
  })

  it('shows empty state when no data provided', () => {
    const data = makeResultPage({ html_content: '', md_content: '' })
    renderWithProviders(<ResultViewer data={data} />)
    expect(screen.getByText('执行结果')).toBeDefined()
  })

  it('shows 暂无结果数据 when data is null', () => {
    renderWithProviders(<ResultViewer data={null as unknown as ResultPageResponse} />)
    expect(screen.getByText('暂无结果数据')).toBeDefined()
  })
})
