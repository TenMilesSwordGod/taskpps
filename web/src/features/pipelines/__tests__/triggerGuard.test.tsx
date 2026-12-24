import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderWithProviders, screen, fireEvent, waitFor, cleanup } from '@/test/render'
import { forwardRef, useImperativeHandle } from 'react'
import { Routes, Route } from 'react-router-dom'
import type { PipelineDetail } from '@/types'

/**
 * v6 (2026-08): critique P2 — 高风险时机错位。
 *
 * 可编辑画布存在未保存修改（isDirty）时「触发运行」仍可直接执行，
 * 跑的是服务器上已保存的旧版本，无任何提示——用户以为跑的是刚改的流程。
 *
 * 契约：
 *   1. 非 dirty：点击直接打开运行弹窗
 *   2. dirty：先弹确认「画布有未保存的修改」；点「仍要运行」才打开弹窗
 */

const mockPipeline: PipelineDetail = {
  name: 'trigger-guard',
  pipelines: [
    { name: 'build', depends_on: [], tasks: [{ name: 't1', command: 'echo', env: {}, retry: 0, depends_on: [] }] },
  ],
}

// 2026-12：详情页新增最新执行/活跃 run 查询；本文件只测页面加载，隔离运行接口避免真实网络请求
vi.mock('@/api/runs', () => ({
  useLatestRun: () => ({ data: { items: [], total: 0 }, isLoading: false }),
  useActiveRun: () => ({ data: { items: [], total: 0 }, isLoading: false }),
  useRun: () => ({ data: undefined, isLoading: false }),
}))

vi.mock('@/api/pipelines', () => ({
  usePipelineById: () => ({ data: mockPipeline, isLoading: false }),
  usePipelineByFile: () => ({ data: undefined, isLoading: false }),
  // v12 (2026-12): 详情页标题元信息会读取列表缓存（匹配文件路径/最近运行）；测试里返回空列表
  usePipelines: () => ({ data: { items: [], folders: [] } }),
  useSavePipelineById: () => ({ mutate: vi.fn(), isPending: false }),
  useSavePipelineByFile: () => ({ mutate: vi.fn(), isPending: false }),
}))

// 画布 dirty 开关（测试内切换；v17 起页面始终可直接编辑）
const editorDirtyState = { value: false }

vi.mock('@/features/pipelines/workflow/WorkflowEditor', () => ({
  default: forwardRef((_props: Record<string, unknown>, ref) => {
    useImperativeHandle(ref, () => ({
      deleteNode: () => {},
      get isDirty() {
        return editorDirtyState.value
      },
    }))
    return <div data-testid="workflow-editor" />
  }),
  WorkflowEditorRef: null,
}))
vi.mock('@/features/pipelines/workflow/NodePalette', () => ({ default: () => null }))
vi.mock('@/features/pipelines/workflow/PropertyPanel', () => ({ default: () => null }))

// TriggerRunModal mock：记录 open prop
const triggerModalState = { openCount: 0 }
vi.mock('@/components/TriggerRunModal', () => ({
  default: (props: { open: boolean }) => {
    if (props.open && triggerModalState.openCount === 0) triggerModalState.openCount += 1
    else if (props.open) triggerModalState.openCount += 1
    return props.open ? <div data-testid="trigger-run-modal" /> : null
  },
}))
vi.mock('@/features/pipelines/PipelineGraph', () => ({ default: () => <div data-testid="pipeline-graph" /> }))
vi.mock('@/features/pipelines/YamlEditor', () => ({ default: () => <div data-testid="yaml-editor" /> }))
vi.mock('@/components/PipelineBreadcrumb', () => ({ default: () => <div /> }))
vi.mock('@/components/HelpPanel', () => ({ HelpPanel: () => <div /> }))

const PipelineDetailPage = (await import('@/features/pipelines/PipelineDetailPage')).default

/** v8 (2026-12): 迁移后统一走 renderWithProviders；确认弹窗改由 Radix AlertDialog 承载 */
function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/pipelines/:projectId/:definitionId" element={<PipelineDetailPage />} />
    </Routes>,
    { route: '/pipelines/proj-1/def-trig' },
  )
}

async function waitEditorAndClickTrigger() {
  // v17: 打开详情页直接进入可编辑画布，无需点击「编辑模式」
  await waitFor(() => expect(screen.getByTestId('workflow-editor')).toBeInTheDocument())
  fireEvent.click(screen.getByRole('button', { name: /触发运行/ }))
}

describe('触发运行 — 脏状态守卫（critique P2）', () => {
  beforeEach(() => {
    editorDirtyState.value = false
    triggerModalState.openCount = 0
  })
  afterEach(() => {
    cleanup()
  })

  it('RED: 非 dirty 时点击触发运行，直接打开运行弹窗', async () => {
    renderPage()
    await waitEditorAndClickTrigger()
    await waitFor(() => expect(screen.getByTestId('trigger-run-modal')).toBeInTheDocument())
    // 不应出现确认对话框
    expect(screen.queryByText(/未保存的修改.*将使用/)).not.toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('RED: dirty 时点击触发运行先弹确认；点「仍要运行」后才打开弹窗', async () => {
    editorDirtyState.value = true
    renderPage()
    await waitEditorAndClickTrigger()

    // 确认对话框出现，且运行弹窗尚未打开
    await waitFor(() =>
      expect(screen.getByText(/本次运行将使用服务器上最近保存的版本/)).toBeInTheDocument(),
    )
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(screen.queryByTestId('trigger-run-modal')).not.toBeInTheDocument()

    // 明确选择仍要运行 → 打开运行弹窗
    fireEvent.click(screen.getByRole('button', { name: /仍要运行/ }))
    await waitFor(() => expect(screen.getByTestId('trigger-run-modal')).toBeInTheDocument())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('RED: dirty 确认框中取消则不打开运行弹窗', async () => {
    editorDirtyState.value = true
    renderPage()
    await waitEditorAndClickTrigger()
    await waitFor(() =>
      expect(screen.getByText(/本次运行将使用服务器上最近保存的版本/)).toBeInTheDocument(),
    )
    fireEvent.click(screen.getByRole('button', { name: /返回保存/ }))
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(),
    )
    expect(screen.queryByTestId('trigger-run-modal')).not.toBeInTheDocument()
  })

  // v17 (2026-12-21，用户反馈「N8N 不需要专门的编辑模式」): 移除编辑/查看切换后的直接编辑契约
  it('直接编辑页面不再有编辑/查看模式切换；YAML 面板可折叠且画布保持可编辑', async () => {
    renderPage()
    await waitFor(() => expect(screen.getByTestId('workflow-editor')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /编辑模式|查看模式/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /隐藏 YAML/ })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: /隐藏 YAML/ }))
    await waitFor(() => expect(screen.queryByTestId('yaml-editor')).not.toBeInTheDocument())
    expect(screen.getByTestId('workflow-editor')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^YAML 编辑器$/ })).toHaveAttribute('aria-pressed', 'false')
  })
})
