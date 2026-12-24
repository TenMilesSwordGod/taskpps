import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderWithProviders, screen, fireEvent, waitFor, cleanup } from '@/test/render'
import { Routes, Route } from 'react-router-dom'
import type { PipelineDetail } from '@/types'
import { parseYamlToPipeline } from '@/utils/yamlParser'

/**
 * Bug #39 RED 测试：[web] PDP 编辑模式保存输出的 YAML name=unnamed
 * （editNodes 未被初始填充）
 *
 * 数据流（见 .debug/bugfix-206-context.md）：
 *   PipelineDetailPage 维护 editNodes/editEdges（useState 初始 []）。
 *   进入编辑模式渲染 WorkflowEditor（内部用 yamlToNodes(pipeline) 解析节点）。
 *   保存时调用 nodesToYaml(editNodes, editEdges) → pipelineName =
 *     (pipelineNode?.data?.label) || 'unnamed'（nodesToYaml.ts:48-49）。
 *
 * 根因疑似：进入 editMode 时 PipelineDetailPage 未用 yamlToNodes(pipeline)
 * 初始化 editNodes/editEdges，且 WorkflowEditor 的 onGraphChange 仅在保存/连线
 * 时触发、初始不触发。于是 editNodes 始终为空 → 保存得到 name: unnamed。
 *
 * 本 RED 测试契约：打开详情页（v17 起无需进入编辑模式，直接编辑）后点「保存」，
 * 保存回调收到的 YAML 反序列化后的 pipeline.name 必须等于真实流水线名（非 'unnamed'），
 * 且包含 SubPipeline/Task。修复前 editNodes=[] → name='unnamed' → 断言失败（确定性 RED）。
 */

// ---------- 构造最小真实 pipeline（非 hardcode 兜底，是复刻合法数据结构）----------
const REAL_NAME = 'my-real-pipeline'
const mockPipeline: PipelineDetail = {
  name: REAL_NAME,
  pipelines: [
    {
      name: 'build',
      depends_on: [],
      tasks: [
        {
          name: 'compile',
          command: 'make',
          env: {},
          retry: 0,
          depends_on: [],
        },
      ],
    },
  ],
}

// ---------- 捕获保存内容的 mock ----------
const capturedContent: { value: string | null } = { value: null }
const mockSaveByIdMutate = vi.fn((content: string) => {
  capturedContent.value = content
})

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
  useSavePipelineById: () => ({ mutate: mockSaveByIdMutate, isPending: false }),
  useSavePipelineByFile: () => ({ mutate: vi.fn(), isPending: false }),
}))

// 编辑模式才渲染的重组件：mock 为简单容器，避免 ReactFlow/jsdom 测量问题。
// 关键：bug 在于 PipelineDetailPage 自身未初始化 editNodes，与 WorkflowEditor
// 内部渲染无关，因此 mock 后只依赖页面层初始化逻辑（即疑似修复点）。
// v3 (2026-07): 适配新契约 —— 页面保存按钮由 onDirtyChange 驱动 disabled，
// mock 需在挂载后标记 dirty 并实现 ref 方法（markClean/updateNode）。
vi.mock('@/features/pipelines/workflow/WorkflowEditor', async () => {
  const React = await import('react');
  const Mock = React.forwardRef(
    (
      props: { pipeline?: PipelineDetail; onDirtyChange?: (dirty: boolean) => void },
      ref: React.Ref<unknown>,
    ) => {
      React.useEffect(() => {
        props.onDirtyChange?.(true);
      }, [props.onDirtyChange]);
      React.useImperativeHandle(ref, () => ({
        deleteNode: () => {},
        updateNode: () => {},
        markClean: () => {},
        isDirty: true,
      }));
      return React.createElement('div', { 'data-testid': 'workflow-editor' }, props.pipeline?.name);
    },
  );
  return { default: Mock, WorkflowEditorRef: null };
})

vi.mock('@/features/pipelines/NodePalette', () => ({
  default: () => <div data-testid="node-palette" />,
}))

vi.mock('@/features/pipelines/PropertyPanel', () => ({
  default: () => <div data-testid="property-panel" />,
}))

// 初始（查看模式）与编辑模式统一为 WorkflowEditor（上方已 mock 为简单容器），
// v2 (2026-07): 旧只读 PipelineGraph 已删除，不再需要单独 mock。
vi.mock('@/features/pipelines/YamlEditor', () => ({
  default: () => <div data-testid="yaml-editor" />,
}))
vi.mock('@/components/PipelineBreadcrumb', () => ({
  default: () => <div data-testid="breadcrumb" />,
}))
vi.mock('@/components/TriggerRunModal', () => ({
  default: () => <div data-testid="trigger-run" />,
}))
vi.mock('@/components/HelpPanel', () => ({
  HelpPanel: () => <div data-testid="help-panel" />,
}))

// 页面模块必须在所有 vi.mock 之后导入
const PipelineDetailPage = (await import('@/features/pipelines/PipelineDetailPage')).default

/** v8 (2026-12): 迁移后统一用 renderWithProviders（Query/Theme/TooltipProvider/Router） */
function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/pipelines/:projectId/:definitionId" element={<PipelineDetailPage />} />
    </Routes>,
    { route: '/pipelines/proj-1/def-123' },
  )
}

describe('Bug#39 — PDP 编辑模式保存 YAML name 应为真实流水线名（非 unnamed）', () => {
  beforeEach(() => {
    capturedContent.value = null
    mockSaveByIdMutate.mockClear()
  })
  afterEach(() => cleanup())

  it('RED: 打开页面直接编辑并保存，输出 YAML 的 name 应等于真实流水线名', async () => {
    renderPage()

    // 1) v17: 页面打开即编辑；等待初始画布/YAML 草稿同步完成且 mock 画布已置脏
    // mock WorkflowEditor 挂载即 onDirtyChange(true) 置脏，保存按钮可用
    const saveBtn = await screen.findByRole('button', { name: /保存/ })
    await waitFor(() => expect(saveBtn).toBeEnabled())
    expect(screen.queryByText('编辑模式')).not.toBeInTheDocument()

    // 2) 点击「保存」
    fireEvent.click(saveBtn)

    // 3) 断言保存内容（修复前 editNodes=[] → name='unnamed'，此断言失败）
    expect(capturedContent.value).not.toBeNull()
    const parsed = parseYamlToPipeline(capturedContent.value!)
    expect(parsed.success).toBe(true)
    expect(parsed.pipeline?.name).toBe(REAL_NAME)
    expect(parsed.pipeline?.name).not.toBe('unnamed')
    // v8 (2026-12): 迁移后保存按钮由 foundation 的 shadcn Button 渲染（role=button 可访问）
    expect(screen.getByRole('button', { name: /保存/ })).toBeInTheDocument()
  })

  it('RED: 保存输出应含 SubPipeline(build) 与 Task(compile)，而非空', async () => {
    renderPage()

    const saveBtn = await screen.findByRole('button', { name: /保存/ })
    await waitFor(() => expect(saveBtn).toBeEnabled())
    fireEvent.click(saveBtn)

    expect(capturedContent.value).not.toBeNull()
    const parsed = parseYamlToPipeline(capturedContent.value!)
    expect(parsed.success).toBe(true)
    const subs = parsed.pipeline?.pipelines ?? []
    expect(subs.length).toBe(1)
    expect(subs[0].name).toBe('build')
    expect(subs[0].tasks[0].name).toBe('compile')
  })
})
