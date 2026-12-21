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
 * 契约（v15 2026-12-21 更新为统一编辑模式语义；v16 2026-12-21 改为画布+YAML 并排）：
 *   1. 编辑模式内 YAML 面板折叠/展开保留草稿；dirty 时退出 → 弹确认，确认后丢弃
 *   2. 退出后重新进入 → 恢复磁盘原文而不是已丢弃草稿
 *   3. 未修改时退出 → 直接退出无弹窗
 *   4. 保存成功 → dirty 清零，退出不再弹窗，重新进入显示已保存内容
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

function enterEditMode() {
  fireEvent.click(screen.getByRole('button', { name: /编辑模式/ }))
}

/** v16: 折叠/展开并排的 YAML 面板（编辑模式默认打开） */
function hideYamlPanel() {
  fireEvent.click(screen.getByRole('button', { name: /隐藏 YAML/ }))
}

function showYamlPanel() {
  fireEvent.click(screen.getByRole('button', { name: /YAML 编辑器/ }))
}

function leaveEditMode() {
  fireEvent.click(screen.getByRole('button', { name: /查看模式/ }))
}

async function openYamlInEditMode() {
  enterEditMode()
  return (await screen.findByTestId('yaml-value')).textContent ?? ''
}

describe('YAML 草稿保护（统一编辑模式并排渲染，v16）', () => {
  beforeEach(() => {
    mockPipeline.raw_content = undefined
    yamlMockState.onChange = null
    yamlMockState.onSave = null
    yamlMockState.value = ''
  })
  afterEach(() => {
    cleanup();
  })

  it('YAML 面板折叠/展开保留草稿；退出 dirty 需确认，取消保留、确认丢弃后重开为磁盘原文', async () => {
    renderPage()
    const original = await openYamlInEditMode()
    expect(original).toContain(REAL_NAME)

    // 用户编辑 → dirty
    fireEvent.click(screen.getByTestId('yaml-simulate-edit'))
    expect(screen.getByTestId('yaml-value').textContent).toBe(`${original}\n# user-edited`)
    expect(screen.getByText('未保存')).toBeInTheDocument()

    // 折叠 YAML 面板再展开：草稿不因面板卸载丢失，画布始终保留
    hideYamlPanel()
    await waitFor(() => expect(screen.queryByTestId('yaml-editor')).not.toBeInTheDocument())
    expect(screen.getByTestId('workflow-editor')).toBeInTheDocument()
    showYamlPanel()
    expect((await screen.findByTestId('yaml-value')).textContent).toBe(
      `${original}\n# user-edited`,
    )

    // 退出 → 必须出现确认对话框而不是静默丢弃
    leaveEditMode()
    await waitFor(() =>
      expect(screen.getByText(/退出编辑模式将丢失所有未保存的修改/)).toBeInTheDocument(),
    )
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()

    // 选择「继续编辑」（取消）→ 编辑器保持打开且草稿仍在
    fireEvent.click(screen.getByRole('button', { name: /继续编辑/ }))
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(),
    )
    expect(screen.getByTestId('yaml-value').textContent).toBe(`${original}\n# user-edited`)

    // 再次退出 → 这次点「确定退出」→ 显式丢弃
    leaveEditMode()
    await waitFor(() =>
      expect(screen.getByText(/退出编辑模式将丢失所有未保存的修改/)).toBeInTheDocument(),
    )
    fireEvent.click(screen.getByRole('button', { name: /确定退出/ }))
    await waitFor(() => expect(screen.queryByTestId('yaml-editor')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: /编辑模式/ })).toBeInTheDocument()

    // 重开 → 应为干净的已保存版本（不含用户编辑痕迹）
    const reopened = await openYamlInEditMode()
    expect(reopened).toBe(original)
  })

  it('未修改时退出编辑模式直接退出，不弹确认', async () => {
    renderPage()
    await openYamlInEditMode()
    leaveEditMode()
    await waitFor(() => expect(screen.queryByTestId('yaml-editor')).not.toBeInTheDocument())
    expect(screen.queryByText(/退出编辑模式将丢失所有未保存的修改/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /编辑模式/ })).toBeInTheDocument()
  })

  it('保存成功后 dirty 清零，退出不再弹确认且重新进入显示已保存内容', async () => {
    renderPage()
    await openYamlInEditMode()

    // 编辑置 dirty → 保存（onSuccess 同步触发）→ dirty 应清零
    fireEvent.click(screen.getByTestId('yaml-simulate-edit'))
    fireEvent.click(screen.getByTestId('yaml-simulate-save'))
    const savedDraft = yamlMockState.value
    await waitFor(() => expect(screen.queryByText('未保存')).not.toBeInTheDocument())

    leaveEditMode()
    await waitFor(() => expect(screen.queryByTestId('yaml-editor')).not.toBeInTheDocument())
    expect(screen.queryByText(/退出编辑模式将丢失所有未保存的修改/)).not.toBeInTheDocument()

    // 重新进入仍显示已保存内容（草稿=已保存内容）
    const reopened = await openYamlInEditMode()
    expect(reopened).toBe(savedDraft)
  })
})
