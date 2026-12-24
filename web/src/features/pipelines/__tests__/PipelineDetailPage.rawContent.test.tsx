import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderWithProviders, screen, cleanup } from '@/test/render'
import { Routes, Route } from 'react-router-dom'
import type { PipelineDetail } from '@/types'

/**
 * 回归测试（2026-09）：Web「YAML 编辑器」必须优先展示文件原文 raw_content。
 *
 * 背景：此前编辑器内容由 /by-id 返回的已解析模型 pipelineToYaml 重新序列化，
 * Pydantic schema 未声明的字段（如用户流水线里的裸 `task:` 步骤列表）被静默丢弃，
 * 用户看到的内容与真实文件不一致。
 *
 * 契约：存在 raw_content 时，打开流水线详情直接并排显示的 YAML 编辑器
 * CodeMirror 收到的 value 必须等于 raw_content；缺失时才回退 pipelineToYaml。
 * v15 (2026-12-21，用户反馈): 查看模式不再有独立「YAML 编辑器」入口，YAML 编辑收进编辑模式。
 * v16 (2026-12-21): 编辑模式默认画布 + YAML 并排展示，不再需要切换分段工作区。
 * v17 (2026-12-21，用户反馈): 移除独立编辑模式，页面打开即可直接编辑（画布 + YAML 默认并排）。
 */

const RAW_YAML = `name: raw-fidelity
pipelines:
  - name: test
    tasks:
      - name: hello
        command: echo "Hello from taskpps"
        retry: 0
      - name: steps-task
        task:
          - run: ls
        retry: 0
`

const mockPipeline: PipelineDetail = {
  name: 'raw-fidelity',
  raw_content: RAW_YAML,
  pipelines: [
    {
      name: 'test',
      depends_on: [],
      tasks: [
        { name: 'hello', command: 'echo "Hello from taskpps"', env: {}, retry: 0, depends_on: [] },
        // 模型侧 task 字段已被后端丢弃：编辑器不应依赖它
        { name: 'steps-task', env: {}, retry: 0, depends_on: [] },
      ],
    },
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

// 权限与项目配置接口：本用例只关心原文展示，避免真实网络请求
vi.mock('@/hooks/useIsAdmin', () => ({ useIsAdmin: () => false }))
vi.mock('@/api/agents', () => ({ useAgentsWithConfig: () => ({ data: [] }) }))
vi.mock('@/api/credentials', () => ({ useCredentials: () => ({ data: [] }) }))

// 画布组件依赖 ReactFlow 测量，jsdom 下 mock 为容器
vi.mock('@/features/pipelines/workflow/WorkflowEditor', async () => {
  const React = await import('react')
  const Mock = React.forwardRef(() => React.createElement('div', { 'data-testid': 'workflow-editor' }))
  return { default: Mock }
})
vi.mock('@/features/pipelines/NodePalette', () => ({ default: () => <div /> }))
vi.mock('@/features/pipelines/PropertyPanel', () => ({ default: () => <div /> }))
vi.mock('@/components/PipelineBreadcrumb', () => ({ default: () => <div /> }))
vi.mock('@/components/TriggerRunModal', () => ({ default: () => <div /> }))

// 捕获编辑器实际收到的 value（forwardRef：页面会传 ref，避免 React 警告）
vi.mock('@/features/pipelines/YamlEditor', async () => {
  const React = await import('react')
  const Mock = React.forwardRef(
    (props: { value: string }) =>
      React.createElement('div', { 'data-testid': 'yaml-editor' }, props.value),
  )
  return { default: Mock }
})

const PipelineDetailPage = (await import('@/features/pipelines/PipelineDetailPage')).default

/** v8 (2026-12): 迁移后统一走 renderWithProviders，路由参数通过 Routes 注入 */
function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/pipelines/:projectId/:definitionId" element={<PipelineDetailPage />} />
    </Routes>,
    { route: '/pipelines/proj-1/def-123' },
  )
}

describe('PipelineDetailPage — YAML 编辑器展示文件原文', () => {
  afterEach(() => cleanup())

  it('存在 raw_content 时编辑器展示原文（保留 task: 等模型未声明字段）', async () => {
    renderPage()

    // v17: 无编辑/查看模式切换，直接进入可编辑工作台；YAML 面板默认并排打开
    expect(screen.queryByRole('button', { name: /编辑模式|查看模式/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '隐藏 YAML' })).toBeInTheDocument()

    // v14 (2026-12): 编辑器按需加载，等待 Suspense 解析完成
    const editor = await screen.findByTestId('yaml-editor')
    expect(editor.textContent).toContain('task:')
    expect(editor.textContent).toContain('run: ls')
    expect(editor.textContent).toBe(RAW_YAML)
  })
})
