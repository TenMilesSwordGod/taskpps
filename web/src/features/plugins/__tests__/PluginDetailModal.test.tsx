/**
 * PluginDetailModal 测试（v3 2026-12 迁移新增）
 *
 * 为什么新增：
 * - 迁移后详情弹窗改为 shadcn Dialog + DetailList + Badge + MarkdownContent；
 * - 重点验证帮助信息统一经 sanitizeHtml 净化（旧实现直接注入 marked 输出，存在 XSS 风险），
 *   同时保证元数据字段、空帮助文案与关闭回调等既有行为不回归。
 */
import { describe, it, expect, vi } from 'vitest'
import { renderWithProviders, screen } from '@/test/render'
import PluginDetailModal from '../PluginDetailModal'
import type { PluginResponse } from '@/types'

function makePlugin(overrides: Partial<PluginResponse> = {}): PluginResponse {
  return {
    id: '1',
    name: 'git_plugin',
    type: 'ExecutorPlugin',
    version: '1.0.0',
    enabled: true,
    status: 'loaded',
    help_msg: 'Git plugin for pipeline tasks',
    config: '{}',
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
    ...overrides,
  }
}

describe('<PluginDetailModal />', () => {
  it('plugin 为空时不渲染弹窗内容', () => {
    renderWithProviders(<PluginDetailModal plugin={null} onClose={vi.fn()} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('帮助信息')).not.toBeInTheDocument()
  })

  it('展示插件元数据与帮助信息', () => {
    renderWithProviders(<PluginDetailModal plugin={makePlugin()} onClose={vi.fn()} />)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'git_plugin' })).toBeInTheDocument()
    expect(screen.getByText('类型')).toBeInTheDocument()
    expect(screen.getByText('执行器')).toBeInTheDocument()
    expect(screen.getByText('版本')).toBeInTheDocument()
    expect(screen.getByText('1.0.0')).toBeInTheDocument()
    expect(screen.getByText('启用')).toBeInTheDocument()
    expect(screen.getByText('已启用')).toBeInTheDocument()
    expect(screen.getByText('运行状态')).toBeInTheDocument()
    // v4 (2026-12): 运行状态中文化（loaded → 已加载），不再直接展示后端英文枚举
    expect(screen.getByText('已加载')).toBeInTheDocument()
    expect(screen.queryByText('loaded')).not.toBeInTheDocument()
    expect(screen.getByText('创建时间')).toBeInTheDocument()
    expect(screen.getByText('帮助信息')).toBeInTheDocument()
    expect(screen.getByText('Git plugin for pipeline tasks')).toBeInTheDocument()
  })

  it('禁用插件的启用状态展示为「已关闭」', () => {
    renderWithProviders(
      <PluginDetailModal plugin={makePlugin({ enabled: false })} onClose={vi.fn()} />,
    )
    expect(screen.getByText('已关闭')).toBeInTheDocument()
  })

  it('帮助信息按 Markdown 渲染并净化脚本/事件属性/危险链接', () => {
    const dirty = [
      '## 使用说明',
      '',
      '**加粗说明**',
      '',
      '<script>alert("xss")</script>',
      '<img src="x" onerror="alert(1)" alt="坏图" />',
      '<a href="javascript:alert(2)">危险链接</a>',
    ].join('\n')
    renderWithProviders(
      <PluginDetailModal plugin={makePlugin({ help_msg: dirty })} onClose={vi.fn()} />,
    )

    // 注意：next-themes 会在页面注入主题脚本，净化断言需限定在弹窗内容内，避免误伤全局脚本
    const dialog = screen.getByRole('dialog')
    expect(screen.getByRole('heading', { name: '使用说明' })).toBeInTheDocument()
    expect(screen.getByText('加粗说明').tagName).toBe('STRONG')
    expect(dialog.querySelector('script')).toBeNull()
    expect(dialog.querySelector('[onerror]')).toBeNull()
    expect(dialog.querySelector('a[href^="javascript:"]')).toBeNull()
    expect(screen.getByText('危险链接')).toBeInTheDocument()
  })

  it('help_msg 为空时展示「(无帮助信息)」', () => {
    renderWithProviders(
      <PluginDetailModal plugin={makePlugin({ help_msg: '' })} onClose={vi.fn()} />,
    )
    expect(screen.getByText('(无帮助信息)')).toBeInTheDocument()
  })

  it('点击关闭按钮触发 onClose', () => {
    const onClose = vi.fn()
    renderWithProviders(<PluginDetailModal plugin={makePlugin()} onClose={onClose} />)

    screen.getByRole('button', { name: 'Close' }).click()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // v4 (2026-12): 真实后端类型别名（executor）映射为「执行器」；未知状态安全回退原文
  it('executor 类型映射为「执行器」，未知状态回退原始值', () => {
    renderWithProviders(
      <PluginDetailModal
        plugin={makePlugin({
          type: 'executor' as PluginResponse['type'],
          status: 'some_future_state',
        })}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByText('执行器')).toBeInTheDocument()
    expect(screen.queryByText('executor')).not.toBeInTheDocument()
    expect(screen.getByText('some_future_state')).toBeInTheDocument()
  })
})
