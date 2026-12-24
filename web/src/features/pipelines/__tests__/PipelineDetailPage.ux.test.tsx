/**
 * PipelineDetailPage（编辑模式 YAML 工作区）UX 补测（2026-09，QA 审计）。
 * v15 (2026-12-21，用户反馈): 查看模式严格只读，YAML 编辑收进统一编辑模式；
 * v16 (2026-12-21): 编辑模式默认画布 + YAML 并排展示，YAML 编辑器无需切换标签即可直接输入。
 * v17 (2026-12-21，用户反馈「N8N 不需要专门的编辑模式」): 移除编辑模式，打开页面即可直接编辑并手动保存。
 * 本文件覆盖的未保存标记/离开守卫/保存反馈契约保持，但不再需要先点击「编辑模式」。
 *
 * 覆盖维度：未保存状态可见性 / 离开守卫 / 保存反馈。
 * 背景：现有用例覆盖 raw_content 原文展示；但查看模式下修改 YAML 后
 * 无脏标记、无路由/关闭守卫、保存成功失败无断言，修改可能静默丢失。
 *
 * `it.fails` = 已确认缺陷（修复后改回 it，详见 .debug/qa-audit/report-web-ux-gaps.md）。
 * v2 (2026-09, issue #216): 未保存标记/离开守卫已实现，用例已转为常规断言。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderWithProviders, screen, fireEvent, cleanup } from '@/test/render'
import { Routes, Route } from 'react-router-dom'
import { toast } from 'sonner'
import type { PipelineDetail } from '@/types'

const RAW_YAML = `name: raw-fidelity
pipelines:
  - name: test
    tasks:
      - name: hello
        command: echo hello
`

const mockPipeline: PipelineDetail = {
  name: 'raw-fidelity',
  raw_content: RAW_YAML,
  pipelines: [
    {
      name: 'test',
      depends_on: [],
      tasks: [{ name: 'hello', command: 'echo hello', env: {}, retry: 0, depends_on: [] }],
    },
  ],
}

const mockMutateById = vi.fn()
const mockMutateByFile = vi.fn()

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
  useSavePipelineById: () => ({ mutate: mockMutateById, isPending: false }),
  useSavePipelineByFile: () => ({ mutate: mockMutateByFile, isPending: false }),
}))

vi.mock('@/hooks/useIsAdmin', () => ({ useIsAdmin: () => false }))
vi.mock('@/api/agents', () => ({ useAgentsWithConfig: () => ({ data: [] }) }))
vi.mock('@/api/credentials', () => ({ useCredentials: () => ({ data: [] }) }))

vi.mock('@/features/pipelines/workflow/WorkflowEditor', async () => {
  const React = await import('react')
  const Mock = React.forwardRef(() => React.createElement('div', { 'data-testid': 'workflow-editor' }))
  return { default: Mock }
})
vi.mock('@/features/pipelines/NodePalette', () => ({ default: () => <div /> }))
vi.mock('@/features/pipelines/PropertyPanel', () => ({ default: () => <div /> }))
vi.mock('@/components/PipelineBreadcrumb', () => ({ default: () => <div /> }))
vi.mock('@/components/TriggerRunModal', () => ({ default: () => <div /> }))

// 编辑器桩：可输入（触发 onChange）、可保存（触发 onSave），用于验证页面层契约
vi.mock('@/features/pipelines/YamlEditor', async () => {
  const React = await import('react')
  const Mock = React.forwardRef(
    (props: { value: string; onChange: (t: string) => void; onSave?: () => void }) =>
      React.createElement(
        'div',
        null,
        // 必须用 textarea：YAML 含换行，input 会静默吞掉 \n 导致内容断言失真
        React.createElement('textarea', {
          'aria-label': 'yaml-input',
          value: props.value,
          onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => props.onChange(e.target.value),
        }),
        React.createElement('button', { type: 'button', onClick: () => props.onSave?.() }, 'mock-save'),
      ),
  )
  return { default: Mock }
})

const PipelineDetailPage = (await import('@/features/pipelines/PipelineDetailPage')).default

/** v8 (2026-12): 迁移后统一走 renderWithProviders；保存反馈改由 sonner Toaster 承载 */
function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/pipelines/:projectId/:definitionId" element={<PipelineDetailPage />} />
    </Routes>,
    { route: '/pipelines/proj-1/def-12345678' },
  )
}

/** v17 (2026-12-21): 页面打开即直接编辑，YAML 面板默认并排打开，返回编辑器输入框 */
async function openEditor() {
  renderPage()
  return (await screen.findByLabelText('yaml-input')) as HTMLInputElement
}

beforeEach(() => {
  mockMutateById.mockReset()
  mockMutateByFile.mockReset()
})

afterEach(() => {
  // v8 (2026-12): 清理 sonner 全局队列，避免跨用例残留 toast DOM
  toast.dismiss()
  cleanup()
})

describe('<PipelineDetailPage /> 直接编辑 YAML UX-未保存状态', () => {
  it('UX-修改 YAML 后展示「未保存」标记，提示用户改动未落盘', async () => {
    const input = await openEditor()
    fireEvent.change(input, { target: { value: RAW_YAML + '\n# changed' } })

    const mark = screen.getByText('未保存')
    expect(mark).toBeInTheDocument()
    // v12 (2026-12-18): v10 去 AI 感后未保存提示改为红点 + 文本，不再使用描边胶囊 Badge
    expect(mark).toHaveClass('text-destructive')
    expect(mark.querySelector('span')).toHaveClass('bg-destructive')
  })

  it('UX-直接编辑存在未保存修改时注册 beforeunload 守卫，防止关闭标签页丢失', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const input = await openEditor()
    fireEvent.change(input, { target: { value: RAW_YAML + '\n# changed' } })

    expect(addSpy.mock.calls.some((c) => c[0] === 'beforeunload')).toBe(true)
    addSpy.mockRestore()
  })
})

describe('<PipelineDetailPage /> 直接编辑 YAML UX-保存反馈', () => {
  it('UX-保存触发接口且携带修改后的内容', async () => {
    const input = await openEditor()
    fireEvent.change(input, { target: { value: 'name: changed\npipelines: []\n' } })
    fireEvent.click(screen.getByText('mock-save'))

    expect(mockMutateById).toHaveBeenCalledWith('name: changed\npipelines: []\n', expect.any(Object))
    // v17 (2026-12-21): 直接编辑页头只保留 YAML 折叠 / 保存 / 触发运行，不再有编辑/查看模式切换
    expect(screen.getByRole('button', { name: /保存/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /编辑模式|查看模式|关闭编辑器/ })).not.toBeInTheDocument()
  })

  it('UX-保存成功后提示「已保存」', async () => {
    mockMutateById.mockImplementation((_content: string, opts?: { onSuccess?: () => void }) => opts?.onSuccess?.())
    const input = await openEditor()
    fireEvent.change(input, { target: { value: 'name: changed\npipelines: []\n' } })
    fireEvent.click(screen.getByText('mock-save'))

    // v8 (2026-12): AntD message → sonner toast，通过 renderWithProviders 内置 Toaster 断言可见反馈
    return expect(screen.findByText('已保存')).resolves.toBeInTheDocument()
  })

  it('UX-保存失败时提示失败原因且编辑器内容保留（不丢用户输入）', async () => {
    mockMutateById.mockImplementation((_content: string, opts?: { onError?: (e: Error) => void }) => opts?.onError?.(new Error('409 冲突')))
    const input = await openEditor()
    fireEvent.change(input, { target: { value: 'name: changed\npipelines: []\n' } })
    fireEvent.click(screen.getByText('mock-save'))

    return screen.findByText('保存失败: 409 冲突').then(() => {
      expect((screen.getByLabelText('yaml-input') as HTMLInputElement).value).toBe('name: changed\npipelines: []\n')
    })
  })

  it('UX-空内容保存给出明确错误反馈且不发请求（不静默失败）', async () => {
    const input = await openEditor()
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(screen.getByText('mock-save'))

    return screen.findByText('YAML 内容为空，无法保存').then(() => {
      expect(mockMutateById).not.toHaveBeenCalled()
    })
  })
})
