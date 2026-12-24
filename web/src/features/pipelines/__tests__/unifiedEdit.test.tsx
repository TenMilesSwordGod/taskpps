import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderWithProviders, screen, fireEvent, waitFor, cleanup, act } from '@/test/render'
import { Routes, Route } from 'react-router-dom'
import type { PipelineDetail } from '@/types'
import { yamlToNodes } from '@/features/pipelines/workflow/yamlToNodes'

/**
 * v16 (2026-12-21，用户反馈「就不能一边看画布 一边编辑渲染吗？」) 契约测试：
 * 统一编辑模式内画布与 YAML 并排显示；YAML 合法改动实时重渲染画布，
 * 画布结构性改动实时同步 YAML 草稿；非法 YAML 保留上一次有效画布并锁定画布编辑；
 * YAML 面板可折叠（折叠后恢复节点面板以腾出画布宽度）。
 */

const RAW_YAML = `name: unified-edit
# 原始注释需要保留
pipelines:
  - name: build
    tasks:
      - name: compile
        command: make
`

const mockPipeline: PipelineDetail = {
  name: 'unified-edit',
  raw_content: RAW_YAML,
  pipelines: [
    {
      name: 'build',
      depends_on: [],
      tasks: [{ name: 'compile', command: 'make', env: {}, retry: 0, depends_on: [] }],
    },
  ],
}

const mutateById = vi.fn(
  (_content: string, opts?: { onSuccess?: () => void }) => opts?.onSuccess?.(),
)

// 2026-12：详情页新增最新执行/活跃 run 查询；本文件只测页面加载，隔离运行接口避免真实网络请求
vi.mock('@/api/runs', () => ({
  useLatestRun: () => ({ data: { items: [], total: 0 }, isLoading: false }),
  useActiveRun: () => ({ data: { items: [], total: 0 }, isLoading: false }),
  useRun: () => ({ data: undefined, isLoading: false }),
}))

vi.mock('@/api/pipelines', () => ({
  usePipelineById: () => ({ data: mockPipeline, isLoading: false }),
  usePipelineByFile: () => ({ data: undefined, isLoading: false }),
  usePipelines: () => ({ data: { items: [], folders: [] } }),
  useSavePipelineById: () => ({ mutate: (...args: unknown[]) => mutateById(...args), isPending: false }),
  useSavePipelineByFile: () => ({ mutate: vi.fn(), isPending: false }),
}))

vi.mock('@/hooks/useIsAdmin', () => ({ useIsAdmin: () => false }))
vi.mock('@/api/agents', () => ({ useAgentsWithConfig: () => ({ data: [] }) }))
vi.mock('@/api/credentials', () => ({ useCredentials: () => ({ data: [] }) }))

// 捕获 WorkflowEditor 收到的 pipeline / 回调，测试里模拟画布编辑与 dirty
const wfState: {
  pipelineName?: string
  readOnly: boolean
  onGraphChange?: (nodes: unknown[], edges: unknown[]) => void
  onDirtyChange?: (dirty: boolean) => void
  isDirty: boolean
} = { readOnly: false, isDirty: false }

vi.mock('@/features/pipelines/workflow/WorkflowEditor', async () => {
  const React = await import('react')
  const Mock = React.forwardRef(
    (props: Record<string, unknown>, ref: React.Ref<unknown>) => {
      wfState.pipelineName = (props.pipeline as PipelineDetail | undefined)?.name
      wfState.readOnly = !!props.readOnly
      wfState.onGraphChange = props.onGraphChange as typeof wfState.onGraphChange
      wfState.onDirtyChange = props.onDirtyChange as typeof wfState.onDirtyChange
      React.useImperativeHandle(ref, () => ({
        deleteNode: () => {},
        updateNode: () => {},
        markClean: () => {
          wfState.isDirty = false
        },
        get isDirty() {
          return wfState.isDirty
        },
      }))
      return React.createElement(
        'div',
        { 'data-testid': 'workflow-editor', 'data-readonly': props.readOnly ? 'true' : 'false' },
        (props.pipeline as PipelineDetail | undefined)?.name,
      )
    },
  )
  return { default: Mock, WorkflowEditorRef: null }
})

vi.mock('@/features/pipelines/workflow/NodePalette', () => ({ default: () => <div data-testid="node-palette" /> }))
vi.mock('@/features/pipelines/workflow/PropertyPanel', () => ({ default: () => <div /> }))
vi.mock('@/components/PipelineBreadcrumb', () => ({ default: () => <div /> }))
vi.mock('@/components/TriggerRunModal', () => ({
  default: (props: { open: boolean }) =>
    props.open ? <div data-testid="trigger-run-modal" /> : null,
}))
vi.mock('@/components/HelpPanel', () => ({ HelpPanel: () => <div /> }))

// YamlEditor 桩：捕获 props 并暴露 flushValue（冲刷 debounce 的真实契约）
const yamlState: {
  value: string
  onChange?: (value: string) => void
  onSave?: (content?: string) => void
  showSaveButton?: boolean
} = { value: '' }

vi.mock('@/features/pipelines/YamlEditor', async () => {
  const React = await import('react')
  const Mock = React.forwardRef(
    (props: Record<string, unknown>, ref: React.Ref<unknown>) => {
      yamlState.value = props.value as string
      yamlState.onChange = props.onChange as typeof yamlState.onChange
      yamlState.onSave = props.onSave as typeof yamlState.onSave
      yamlState.showSaveButton = props.showSaveButton as boolean | undefined
      React.useImperativeHandle(ref, () => ({
        scrollToLine: () => {},
        flushValue: () => {
          const next = `${props.value as string}\n# flushed`
          ;(props.onChange as ((v: string) => void) | undefined)?.(next)
          return next
        },
      }))
      return React.createElement(
        'div',
        { 'data-testid': 'yaml-editor' },
        props.value as string,
      )
    },
  )
  return { default: Mock }
})

const PipelineDetailPage = (await import('@/features/pipelines/PipelineDetailPage')).default

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/pipelines/:projectId/:definitionId" element={<PipelineDetailPage />} />
    </Routes>,
    { route: '/pipelines/proj-1/def-1' },
  )
}

async function openDirectEdit() {
  renderPage()
  const editor = await screen.findByTestId('yaml-editor')
  await waitFor(() => expect(yamlState.value).toBe(RAW_YAML))
  expect(screen.getByTestId('workflow-editor')).toBeInTheDocument()
  return editor
}

function setYaml(text: string) {
  act(() => {
    yamlState.onChange?.(text)
  })
}

function markCanvasDirtyWith(nodes: unknown[], edges: unknown[]) {
  act(() => {
    wfState.onGraphChange?.(nodes, edges)
    wfState.isDirty = true
    wfState.onDirtyChange?.(true)
  })
}

/**
 * v17 (2026-12-21，用户反馈「N8N 不需要专门的编辑模式」):
 * 打开详情页即直接编辑（画布 + YAML 默认并排），移除编辑/查看模式切换；
 * 改动先累积为草稿，手动点「保存」/ Ctrl+S 才落盘。
 */
describe('PipelineDetailPage v17 — 无需编辑模式，直接编辑并手动保存', () => {
  beforeEach(() => {
    mutateById.mockClear()
    wfState.isDirty = false
    wfState.pipelineName = undefined
    wfState.readOnly = false
    yamlState.value = ''
    yamlState.onChange = undefined
    yamlState.onSave = undefined
    yamlState.showSaveButton = undefined
  })
  afterEach(() => cleanup())

  it('打开页面即为可编辑工作台：无编辑/查看模式切换；画布与 YAML 默认并排且 YAML 可折叠', async () => {
    renderPage()

    // v17: 页面初始就是可编辑态，不再需要先点「编辑模式」；也没有「查看模式」出口
    expect(screen.queryByRole('button', { name: /编辑模式|查看模式/ })).not.toBeInTheDocument()
    const editor = await screen.findByTestId('yaml-editor')
    expect(editor).toBeInTheDocument()
    expect(screen.getByTestId('workflow-editor')).toBeInTheDocument()
    expect(wfState.readOnly).toBe(false)
    expect(yamlState.value).toBe(RAW_YAML)
    expect(yamlState.showSaveButton).toBe(false)
    expect(screen.getByRole('button', { name: /隐藏 YAML/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^保存$/ })).toBeDisabled()
    // YAML 面板打开时隐藏节点面板，避免 1440/1280 下画布被挤窄
    expect(screen.queryByTestId('node-palette')).not.toBeInTheDocument()

    // 折叠 YAML：画布仍在且继续可编辑，按钮切为「YAML 编辑器」
    // v23: 折叠 YAML 不再自动弹出节点面板（否则画布被挤窄）；节点面板由页头按钮显式开关
    fireEvent.click(screen.getByRole('button', { name: /隐藏 YAML/ }))
    await waitFor(() => expect(screen.queryByTestId('yaml-editor')).not.toBeInTheDocument())
    expect(screen.getByTestId('workflow-editor')).toBeInTheDocument()
    expect(screen.queryByTestId('node-palette')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /YAML 编辑器/ })).toHaveAttribute('aria-pressed', 'false')
    const paletteButton = screen.getByRole('button', { name: /节点面板/ })
    expect(paletteButton).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(paletteButton)
    expect(screen.getByTestId('node-palette')).toBeInTheDocument()
    expect(paletteButton).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(paletteButton)
    expect(screen.queryByTestId('node-palette')).not.toBeInTheDocument()

    // 重新展开：恢复画布 + YAML 上下分栏
    fireEvent.click(screen.getByRole('button', { name: /YAML 编辑器/ }))
    expect(await screen.findByTestId('yaml-editor')).toBeInTheDocument()
    expect(screen.getByTestId('workflow-editor')).toBeInTheDocument()
    expect(screen.queryByTestId('node-palette')).not.toBeInTheDocument()
  })

  it('YAML 合法改动实时重渲染画布；非法 YAML 保留上一次有效画布并锁定画布编辑', async () => {
    await openDirectEdit()

    // 合法 YAML → 画布立即跟随解析结果重渲染
    setYaml('name: live-render\npipelines:\n  - name: demo\n    tasks:\n      - name: live-task\n        command: echo live\n')
    await waitFor(() => expect(screen.getByTestId('workflow-editor').textContent).toBe('live-render'))
    expect(screen.getByTestId('workflow-editor')).toHaveAttribute('data-readonly', 'false')
    expect(screen.getByText('未保存')).toBeInTheDocument()
    expect(screen.getByText('YAML 校验通过')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /保存/ })).toBeEnabled()

    // 非法 YAML → 报错、画布保持上一次有效版本且变为只读
    setYaml('name: broken\n  bad: [')
    await waitFor(() => expect(screen.getByText('YAML 校验失败')).toBeInTheDocument())
    expect(screen.getByTestId('workflow-editor').textContent).toBe('live-render')
    expect(screen.getByTestId('workflow-editor')).toHaveAttribute('data-readonly', 'true')
    expect(screen.getByTestId('yaml-editor')).toBeInTheDocument()

    // 修复 YAML → 画布解除只读并跟随新结构
    setYaml('name: fixed-by-yaml\npipelines: []\n')
    await waitFor(() => expect(screen.getByText('YAML 校验通过')).toBeInTheDocument())
    expect(screen.getByTestId('workflow-editor').textContent).toBe('fixed-by-yaml')
    expect(screen.getByTestId('workflow-editor')).toHaveAttribute('data-readonly', 'false')
  })

  it('画布结构性改动实时同步到 YAML 草稿；折叠等无 YAML 变化的回调不污染草稿', async () => {
    await openDirectEdit()
    expect(yamlState.value).toBe(RAW_YAML)

    // 折叠/展开等不改变 YAML 的回调：canonical 相同 → 保留原始 YAML 与干净状态
    const sameGraph = yamlToNodes(mockPipeline)
    act(() => {
      wfState.onGraphChange?.(sameGraph.nodes, sameGraph.edges)
    })
    expect(yamlState.value).toBe(RAW_YAML)
    expect(screen.queryByText('未保存')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /保存/ })).toBeDisabled()

    // 画布结构性改动（改名）→ YAML 草稿实时更新并标脏
    const renamed: PipelineDetail = { ...mockPipeline, name: 'renamed-by-canvas' }
    const graph = yamlToNodes(renamed)
    markCanvasDirtyWith(graph.nodes, graph.edges)
    await waitFor(() => expect(yamlState.value).toContain('renamed-by-canvas'))
    expect(screen.getByText('未保存')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /保存/ })).toBeEnabled()
  })

  it('保存时冲刷 YAML editor 最新内容，成功后 dirty 清零（保存按钮回到禁用）', async () => {
    await openDirectEdit()

    setYaml('name: saved-latest\npipelines: []\n')
    fireEvent.click(screen.getByRole('button', { name: /^保存$/ }))

    await waitFor(() => expect(mutateById).toHaveBeenCalledTimes(1))
    const [content] = mutateById.mock.calls[0]
    expect(content).toContain('saved-latest')
    expect(content).toContain('# flushed')
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^保存$/ })).toBeDisabled()
    })
    expect(screen.queryByText('未保存')).not.toBeInTheDocument()
  })

  it('折叠 YAML 面板保留草稿、不弹退出确认；重新展开仍显示未保存草稿（可直接编辑）', async () => {
    await openDirectEdit()

    setYaml('name: draft\npipelines: []\n')
    expect(screen.getByText('未保存')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('workflow-editor').textContent).toBe('draft'))

    // v17: 没有退出编辑模式，折叠 YAML 只是工作区布局变化，不能丢弃草稿或弹确认
    fireEvent.click(screen.getByRole('button', { name: /隐藏 YAML/ }))
    await waitFor(() => expect(screen.queryByTestId('yaml-editor')).not.toBeInTheDocument())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByTestId('workflow-editor')).toBeInTheDocument()
    // v23: 折叠 YAML 不再自动恢复节点面板；需要时用页头「节点面板」显式打开
    expect(screen.queryByTestId('node-palette')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^保存$/ })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: /YAML 编辑器/ }))
    const reopened = await screen.findByTestId('yaml-editor')
    expect(reopened).toBeInTheDocument()
    expect(yamlState.value).toContain('name: draft')
    expect(screen.getByText('未保存')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /编辑模式|查看模式/ })).not.toBeInTheDocument()
  })

  it('直接编辑存在未保存草稿时触发运行先确认，确认后才打开运行弹窗', async () => {
    await openDirectEdit()
    setYaml('name: unsaved-run\npipelines: []\n')
    fireEvent.click(screen.getByRole('button', { name: /触发运行/ }))

    expect(
      await screen.findByText(/本次运行将使用服务器上最近保存的版本/),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('trigger-run-modal')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /仍要运行/ }))
    expect(await screen.findByTestId('trigger-run-modal')).toBeInTheDocument()
  })
})
