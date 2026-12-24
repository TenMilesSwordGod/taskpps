import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderWithProviders, screen, fireEvent, waitFor, cleanup } from '@/test/render'
import { forwardRef, useImperativeHandle } from 'react'
import { Routes, Route } from 'react-router-dom'
import type { PipelineDetail } from '@/types'

/**
 * v6 (2026-08): critique P1 — YAML 通道存在静默数据丢失路径
 *
 * 根因：handleToggleEditor 每次打开都用 pipelineToYaml(pipeline) 覆盖 yamlText，
 * 「打字→没保存→关闭→重开」草稿静默蒸发；且关闭无任何确认——与编辑模式
 * （有确认+beforeunload）双标。
 *
 * 契约（v15 2026-12-21 更新为统一编辑模式语义；v16 2026-12-21 改为画布+YAML 并排；
 * v17 2026-12-21 用户反馈「N8N 不需要专门的编辑模式」移除模式切换）：
 *   1. 打开页面直接编辑，YAML 面板默认并排；折叠/展开 YAML 面板保留草稿、不弹退出确认
 *   2. 草稿保留在页面状态，只有手动保存才写回后端
 *   3. 未修改时保存按钮禁用、无未保存标记
 *   4. 保存成功 → dirty 清零，折叠/展开仍显示已保存内容（不丢注释/格式）
 */

const REAL_NAME = 'draft-guard-pipeline'
const mockPipeline: PipelineDetail = {
  name: REAL_NAME,
  pipelines: [
    {
      name: 'build',
      depends_on: [],
      tasks: [
        { name: 'compile', command: 'make', env: {}, retry: 0, depends_on: [] },
      ],
    },
  ],
}

// 保存 mutation mock：记录调用并同步触发 onSuccess；同时更新数据源模拟服务端已保存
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
  useSavePipelineById: () => ({
    mutate: (content: string, opts?: { onSuccess?: () => void }) => {
      // v15 (2026-12-21): 模拟保存成功后 refetch 回磁盘原文，退出再进入应看到已保存版本
      mockPipeline.raw_content = content
      opts?.onSuccess?.()
    },
    isPending: false,
  }),
  useSavePipelineByFile: () => ({ mutate: vi.fn(), isPending: false }),
}))

vi.mock('@/hooks/useIsAdmin', () => ({ useIsAdmin: () => false }))
vi.mock('@/api/agents', () => ({ useAgentsWithConfig: () => ({ data: [] }) }))
vi.mock('@/api/credentials', () => ({ useCredentials: () => ({ data: [] }) }))

// YamlEditor mock：暴露 value / 触发 onChange / 触发 onSave 的最小面
const yamlMockState: {
  value: string
  onChange: ((v: string) => void) | null
  onSave: (() => void) | null
} = { value: '', onChange: null, onSave: null }
vi.mock('@/features/pipelines/YamlEditor', () => ({
  default: function YamlEditorMock(props: {
    value: string
    onChange: (v: string) => void
    onSave?: () => void
  }) {
    yamlMockState.value = props.value
    yamlMockState.onChange = props.onChange
    yamlMockState.onSave = props.onSave ?? null
    return (
      <div data-testid="yaml-editor">
        <span data-testid="yaml-value">{props.value}</span>
        <button
          data-testid="yaml-simulate-edit"
          onClick={() => props.onChange(`${props.value}\n# user-edited`)}
        >
          simulate-edit
        </button>
        {props.onSave && (
          // v7 (2026-08): onSave 签名改为可选内容参数，避免把 click 事件当内容传入
          <button data-testid="yaml-simulate-save" onClick={() => props.onSave?.()}>
            simulate-save
          </button>
        )}
      </div>
    )
  },
}))

vi.mock('@/features/pipelines/PipelineGraph', () => ({
  default: () => <div data-testid="pipeline-graph" />,
}))
vi.mock('@/features/pipelines/workflow/WorkflowEditor', async () => {
  const React = await import('react')
  return {
    default: forwardRef((_props: Record<string, unknown>, ref) => {
      useImperativeHandle(ref, () => ({
        deleteNode: () => {},
        updateNode: () => {},
        markClean: () => {},
        isDirty: false,
      }))
      return React.createElement('div', { 'data-testid': 'workflow-editor' })
    }),
    WorkflowEditorRef: null,
  }
})
vi.mock('@/features/pipelines/workflow/NodePalette', () => ({ default: () => null }))
vi.mock('@/features/pipelines/workflow/PropertyPanel', () => ({ default: () => null }))
vi.mock('@/components/PipelineBreadcrumb', () => ({ default: () => <div /> }))
vi.mock('@/components/TriggerRunModal', () => ({ default: () => <div /> }))
vi.mock('@/components/HelpPanel', () => ({ HelpPanel: () => <div /> }))

const PipelineDetailPage = (await import('@/features/pipelines/PipelineDetailPage')).default

/** v8 (2026-12): 迁移后统一走 renderWithProviders；确认弹窗改为 Radix AlertDialog */
function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/pipelines/:projectId/:definitionId" element={<PipelineDetailPage />} />
    </Routes>,
    { route: '/pipelines/proj-1/def-draft' },
  )
}

/** v17: 打开页面直接编辑；YAML 面板默认并排打开 */
async function openYamlDirect() {
  renderPage()
  const editor = await screen.findByTestId('yaml-value')
  return editor.textContent ?? ''
}

function hideYamlPanel() {
  fireEvent.click(screen.getByRole('button', { name: /隐藏 YAML/ }))
}

function showYamlPanel() {
  fireEvent.click(screen.getByRole('button', { name: /^YAML 编辑器$/ }))
}

describe('YAML 草稿保护（直接编辑并排渲染，v17）', () => {
  beforeEach(() => {
    mockPipeline.raw_content = undefined
    yamlMockState.onChange = null
    yamlMockState.onSave = null
    yamlMockState.value = ''
  })
  afterEach(() => {
    cleanup();
  })

  it('打开即可编辑并与 YAML 并排；折叠/展开 YAML 面板保留草稿且不弹确认', async () => {
    renderPage()
    // v17: 无需先点编辑模式；页面初始即可编辑、画布与 YAML 并排，无编辑/查看切换按钮
    expect(screen.queryByRole('button', { name: /编辑模式|查看模式/ })).not.toBeInTheDocument()
    const original = (await screen.findByTestId('yaml-value')).textContent ?? ''
    expect(original).toContain(REAL_NAME)
    expect(screen.getByTestId('workflow-editor')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^保存$/ })).toBeDisabled()
    expect(screen.queryByText('未保存')).not.toBeInTheDocument()

    // 用户编辑 → dirty，保存按钮启用
    fireEvent.click(screen.getByTestId('yaml-simulate-edit'))
    expect(screen.getByTestId('yaml-value').textContent).toBe(`${original}\n# user-edited`)
    expect(screen.getByText('未保存')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^保存$/ })).toBeEnabled()

    // 折叠 YAML 面板再展开：草稿不因面板卸载丢失，画布始终保留，不出现丢弃确认
    hideYamlPanel()
    await waitFor(() => expect(screen.queryByTestId('yaml-editor')).not.toBeInTheDocument())
    expect(screen.getByTestId('workflow-editor')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByText('未保存')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^保存$/ })).toBeEnabled()
    showYamlPanel()
    expect((await screen.findByTestId('yaml-value')).textContent).toBe(
      `${original}\n# user-edited`,
    )
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('初始未修改时保存按钮禁用、无未保存标记；折叠/展开面板不改变磁盘原文', async () => {
    const initial = await openYamlDirect()
    expect(initial).toContain(REAL_NAME)
    expect(screen.getByRole('button', { name: /^保存$/ })).toBeDisabled()
    expect(screen.queryByText('未保存')).not.toBeInTheDocument()

    hideYamlPanel()
    await waitFor(() => expect(screen.queryByTestId('yaml-editor')).not.toBeInTheDocument())
    showYamlPanel()
    expect((await screen.findByTestId('yaml-value')).textContent).toContain(REAL_NAME)
    expect(screen.queryByText('未保存')).not.toBeInTheDocument()
  })

  it('保存成功后 dirty 清零；折叠/展开仍显示已保存内容且重新打开不丢草稿', async () => {
    await openYamlDirect()

    // 编辑置 dirty → 保存（onSuccess 同步触发）→ dirty 应清零
    fireEvent.click(screen.getByTestId('yaml-simulate-edit'))
    fireEvent.click(screen.getByTestId('yaml-simulate-save'))
    const savedDraft = yamlMockState.value
    await waitFor(() => expect(screen.queryByText('未保存')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^保存$/ })).toBeDisabled()

    // 直接编辑下没有“退出编辑模式”；折叠/展开只切布局，内容保持刚保存的版本
    hideYamlPanel()
    await waitFor(() => expect(screen.queryByTestId('yaml-editor')).not.toBeInTheDocument())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    showYamlPanel()
    const reopened = (await screen.findByTestId('yaml-value')).textContent ?? ''
    expect(reopened).toBe(savedDraft)
    expect(screen.queryByText('未保存')).not.toBeInTheDocument()
  })
})
