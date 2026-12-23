import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders, screen, waitFor, fireEvent, userEvent } from '@/test/render'
import { Routes, Route } from 'react-router-dom'

// Mocks（必须在 import 被测组件前声明）
const mockUseRun = vi.fn()
const mockUseCancelRun = vi.fn()
const mockUseRunConsole = vi.fn()
const mockUsePipelineSnapshot = vi.fn()
const mockUsePipeline = vi.fn()
const mockUseRetryVersions = vi.fn()
const mockUseResultPage = vi.fn()
const mockUseArtifacts = vi.fn()
const mockReconnect = vi.fn()
const mockUseRetryRun = vi.fn()
const mockUseDependencyTree = vi.fn()

vi.mock('@/api/runs', () => ({
  useRun: (id?: string) => mockUseRun(id),
  useCancelRun: () => mockUseCancelRun(),
  useRunConsole: () => mockUseRunConsole(),
  usePipelineSnapshot: (id?: string) => mockUsePipelineSnapshot(id),
  useRetryVersions: (id?: string) => mockUseRetryVersions(id),
  useResultPage: (id?: string) => mockUseResultPage(id),
  useArtifacts: (id?: string) => mockUseArtifacts(id),
  useRetryRun: () => mockUseRetryRun(),
  useDependencyTree: (...args: unknown[]) => mockUseDependencyTree(...args),
  hasActiveRetryVersions: (data?: {
    task_retries?: Record<string, Array<{ status: string; retry_version: number }>>
  }) =>
    Object.values(data?.task_retries ?? {}).some((records) =>
      records.some(
        (record) =>
          record.retry_version > 0 &&
          (record.status === 'pending' || record.status === 'running'),
      ),
    ),
}))

// usePipeline 不应被调用：#57 修复后禁止回退到当前 pipeline 文件
vi.mock('@/api/pipelines', () => ({
  usePipeline: (file?: string) => mockUsePipeline(file),
}))

// 捕获 TaskTree 收到的 pipeline，用于断言"用的是快照"
const mockTaskTreeProps = vi.fn()
vi.mock('./TaskTree', () => ({
  default: (props: Record<string, unknown>) => {
    mockTaskTreeProps(props)
    return (
      <div data-testid="task-tree" data-pipeline-id={(props.pipeline as { id?: string } | undefined)?.id ?? ''}>
        {/* 模拟真实 TaskTree 头部的收起按钮，验证页面把 onCollapse 接到了"收起"动作 */}
        {typeof props.onCollapse === 'function' && (
          <button data-testid="tree-collapse" aria-label="隐藏任务树" onClick={props.onCollapse as () => void} />
        )}
        {typeof props.onRetry === 'function' && (
          <button
            data-testid="tree-retry"
            onClick={() => (props.onRetry as (taskName: string) => void)('sub.taskA')}
          />
        )}
      </div>
    )
  },
}))

vi.mock('./LogViewer', () => ({
  default: () => <div data-testid="log-viewer" />,
}))

// Issue #113: 捕获 RunStagePanel 收到的 props，用于断言面板传入快照和任务运行记录
const mockRunStagePanelProps = vi.fn()
vi.mock('./ResultViewer', () => ({
  default: ({ data }: { data?: unknown }) => <div data-testid="result-viewer" data-has-data={String(!!data)} />,
}))

vi.mock('./RunStagePanel', () => ({
  default: (props: Record<string, unknown>) => {
    mockRunStagePanelProps(props)
    return <div data-testid="run-stage-panel" />
  },
}))

vi.mock('./hooks/useSSELogs', () => ({
  useSSELogs: () => ({
    logs: [],
    connected: false,
    clearLogs: vi.fn(),
    reconnect: mockReconnect,
    taskStatusMap: {},
  }),
}))

// v2 (2026-12): StatusTag 已由共享 StatusBadge 取代，测试不再 mock 旧包装器，
// 直接渲染真实 StatusBadge（依赖 TooltipProvider，renderWithProviders 已统一提供）
import RunDetailPage from './RunDetailPage'
import type { RunResponse, PipelineDetail } from '@/types'

/** 构造 run 响应 */
function makeRun(overrides: Partial<RunResponse> = {}): RunResponse {
  return {
    id: 'run-abc',
    pipeline_name: 'demo',
    pipeline_file: 'demo.yaml',
    definition_id: 'abc123def456',
    project_id: null,
    status: 'success',
    error: null,
    started_at: '2026-01-01T00:00:00Z',
    finished_at: '2026-01-01T00:01:00Z',
    created_at: '2026-01-01T00:00:00Z',
    params: {},
    env: {},
    tasks: [],
    ...overrides,
  }
}

/** 构造 pipeline 详情 */
function makePipeline(overrides: Partial<PipelineDetail> = {}): PipelineDetail {
  return {
    id: 'pipe-1',
    name: 'demo',
    file: 'demo.yaml',
    content: 'tasks: []',
    ...overrides,
  } as PipelineDetail
}

/** 统一渲染运行详情页（v2 2026-12: 由 renderWithProviders 提供 Router/Query/Tooltip/Toaster） */
function renderPage(id = 'run-abc') {
  return renderWithProviders(
    <Routes>
      <Route path="/runs/:id" element={<RunDetailPage />} />
    </Routes>,
    { route: `/runs/${id}` },
  )
}

describe('<RunDetailPage /> Issue #57 - 历史运行必须用快照', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRunStagePanelProps.mockClear()
    mockUseCancelRun.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    mockUseRunConsole.mockReturnValue({ data: null })
    mockUseRetryVersions.mockReturnValue({ data: undefined })
    mockUseResultPage.mockReturnValue({ data: undefined })
    mockUseArtifacts.mockReturnValue({ data: undefined, isLoading: false, error: null })
    mockUseDependencyTree.mockReturnValue({ data: undefined, isLoading: false })
    mockUseRetryRun.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ run_id: 'run-abc', retry_records: [] }),
      isPending: false,
    })
  })

  it('使用快照渲染 TaskTree，且不调用 usePipeline', async () => {
    const run = makeRun()
    const snapshot = makePipeline({ id: 'snapshot-v1' })
    mockUseRun.mockReturnValue({ data: run, isLoading: false })
    mockUsePipelineSnapshot.mockReturnValue({ data: snapshot, isLoading: false, error: null })

    renderPage()

    await waitFor(() => {
      expect(screen.getByTestId('task-tree')).toBeInTheDocument()
    })

    // 关键断言 1：TaskTree 收到的是 snapshot 的 pipeline
    expect(mockTaskTreeProps).toHaveBeenCalled()
    const lastProps = mockTaskTreeProps.mock.calls.at(-1)![0] as { pipeline: PipelineDetail }
    expect(lastProps.pipeline.id).toBe('snapshot-v1')

    // 关键断言 2：usePipeline 从未被调用（禁止回退到当前 pipeline 文件）
    expect(mockUsePipeline).not.toHaveBeenCalled()
  })

  it('快照加载中显示占位文案', async () => {
    mockUseRun.mockReturnValue({ data: makeRun(), isLoading: false })
    mockUsePipelineSnapshot.mockReturnValue({ data: undefined, isLoading: true, error: null })

    renderPage()

    await waitFor(() => {
      expect(screen.getByText(/加载历史快照中/i)).toBeInTheDocument()
    })
    // 此时不应渲染 TaskTree
    expect(screen.queryByTestId('task-tree')).not.toBeInTheDocument()
    // v8 (2026-12): 快照加载态用官方 Skeleton 占位，不再是一行纯文本
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0)
  })

  it('快照加载失败时显示错误占位', async () => {
    mockUseRun.mockReturnValue({ data: makeRun(), isLoading: false })
    mockUsePipelineSnapshot.mockReturnValue({ data: undefined, isLoading: false, error: new Error('boom') })

    renderPage()

    await waitFor(() => {
      expect(screen.getByText(/历史快照加载失败/i)).toBeInTheDocument()
    })
    // v8 (2026-12): 快照错误态用官方 Alert（ErrorState）承载
    expect(screen.getByRole('alert')).toBeInTheDocument()
    // 即便出错，也不应回退到 usePipeline
    expect(mockUsePipeline).not.toHaveBeenCalled()
  })

  it('右侧日志面板包裹在官方 Card 内（终端主题保留在 Card 内部）', async () => {
    mockUseRun.mockReturnValue({ data: makeRun(), isLoading: false })
    mockUsePipelineSnapshot.mockReturnValue({ data: makePipeline(), isLoading: false, error: null })

    renderPage()

    await waitFor(() => {
      expect(screen.getByTestId('log-viewer')).toBeInTheDocument()
    })
    expect(screen.getByTestId('log-viewer').closest('[data-slot="card"]')).not.toBeNull()
  })

  // v2 (2026-09): 头部重排 — 标题优先、操作右置，锁定信息层级与开关可访问性
  it('头部以运行名为标题、面包屑展示所属流水线，操作区位于标题之后', async () => {
    mockUseRun.mockReturnValue({ data: makeRun({ display_name: 'keen_bear', pipeline_name: 'test-pipeline' }), isLoading: false })
    mockUsePipelineSnapshot.mockReturnValue({ data: makePipeline(), isLoading: false, error: null })

    renderPage()

    const heading = await screen.findByRole('heading', { level: 1 })
    expect(heading).toHaveTextContent('keen_bear')
    expect(screen.getByText('test-pipeline')).toBeInTheDocument()

    // 操作按钮在标题之后（DOM 顺序），避免用户先看到操作再看到页面主体
    const refreshBtn = screen.getByRole('button', { name: /刷新/ })
    const position = heading.compareDocumentPosition(refreshBtn)
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('任务树收起入口位于树面板内，收起后在原位置提供展开入口', async () => {
    mockUseRun.mockReturnValue({ data: makeRun(), isLoading: false })
    mockUsePipelineSnapshot.mockReturnValue({ data: makePipeline(), isLoading: false, error: null })

    renderPage()

    await waitFor(() => {
      expect(screen.getByTestId('task-tree')).toBeInTheDocument()
    })
    // TaskTree 收到"收起"回调，按钮渲染在树面板内部（由 TaskTree 负责）
    expect(mockTaskTreeProps.mock.calls.at(-1)![0].onCollapse).toBeTypeOf('function')

    fireEvent.click(screen.getByTestId('tree-collapse'))

    // 收起后树卸载，原位置（左侧）保留展开按钮
    expect(screen.queryByTestId('task-tree')).not.toBeInTheDocument()
    const expandBtn = screen.getByRole('button', { name: '显示任务树' })
    fireEvent.click(expandBtn)
    expect(screen.getByTestId('task-tree')).toBeInTheDocument()
  })

  // v13 (2026-12-23): 用户反馈竖排文字 rail 仍不像正儿八经的侧边栏。
  // 收起态改为与全局 Sidebar 一致的 56px 图标轨：只在顶部保留一个明确的展开按钮，
  // 不再让整条 40×588 的 rail 充当按钮，也不再显示竖排中文标签。
  it('收起态渲染与全局侧栏一致的图标轨，顶部提供唯一展开按钮', async () => {
    mockUseRun.mockReturnValue({ data: makeRun(), isLoading: false })
    mockUsePipelineSnapshot.mockReturnValue({ data: makePipeline(), isLoading: false, error: null })

    renderPage()

    await waitFor(() => {
      expect(screen.getByTestId('task-tree')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByTestId('tree-collapse'))

    expect(screen.queryByTestId('task-tree')).not.toBeInTheDocument()
    const rail = screen.getByTestId('task-tree-rail')
    expect(rail.tagName).toBe('ASIDE')
    expect(rail).toHaveClass('w-14')
    expect(rail).toHaveClass('border-r')
    const expandBtn = screen.getByRole('button', { name: '显示任务树' })
    expect(rail).toContainElement(expandBtn)
    expect(rail.querySelectorAll('button')).toHaveLength(1)
    expect(rail).not.toHaveTextContent('任务树')

    fireEvent.click(expandBtn)
    expect(screen.getByTestId('task-tree')).toBeInTheDocument()
  })

  // v11 (2026-12): 页头元信息参考 Prefect 详情页，首屏直接给出耗时/开始时间/任务数（无需悬浮 tooltip）
  it('页头元信息展示进度、耗时、开始时间与任务数', async () => {
    mockUseRun.mockReturnValue({
      data: makeRun({
        display_name: 'keen_bear',
        // duration_ms 由服务端计算；页头元信息直接使用该字段（避免客户端时钟偏差）
        duration_ms: 60000,
        tasks: [
          {
            id: 'tr-1',
            run_id: 'run-abc',
            task_name: 'demo.build',
            subpipeline_name: 'demo',
            task_type: 'command',
            status: 'success',
            exit_code: 0,
            error: null,
            log_path: '',
            started_at: '2026-01-01T00:00:00Z',
            finished_at: '2026-01-01T00:00:10Z',
            created_at: '',
          },
          {
            id: 'tr-2',
            run_id: 'run-abc',
            task_name: 'demo.test',
            subpipeline_name: 'demo',
            task_type: 'command',
            status: 'failed',
            exit_code: 1,
            error: null,
            log_path: '',
            started_at: '2026-01-01T00:00:10Z',
            finished_at: '2026-01-01T00:00:20Z',
            created_at: '',
          },
        ] as never,
      }),
      isLoading: false,
    })
    mockUsePipelineSnapshot.mockReturnValue({ data: makePipeline(), isLoading: false, error: null })

    renderPage()

    expect(await screen.findByText('开始于')).toBeInTheDocument()
    expect(screen.getByText('01:00')).toBeInTheDocument()
    expect(screen.getByText('2 个任务')).toBeInTheDocument()
    // 任务进度：done 计入 failed，但徽标优先提示失败数（与 ProgressBadge 既有行为一致）
    expect(screen.getByTestId('progress-badge')).toHaveTextContent('1 失败')
  })

  it('Debug 切换按钮文案稳定，aria-pressed 反映状态', async () => {
    mockUseRun.mockReturnValue({ data: makeRun(), isLoading: false })
    mockUsePipelineSnapshot.mockReturnValue({ data: makePipeline(), isLoading: false, error: null })

    renderPage()

    const btn = await screen.findByRole('button', { name: 'Debug' })
    expect(btn).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(btn)

    expect(screen.getByRole('button', { name: 'Debug' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('Issue #113 / v3: 进度徽标悬浮展示执行节点面板，并传入快照和任务运行记录', async () => {
    const run = makeRun({
      tasks: [
        {
          id: 'tr-1',
          run_id: 'run-abc',
          task_name: 'demo.build',
          subpipeline_name: 'demo',
          task_type: 'command',
          status: 'success',
          exit_code: 0,
          error: null,
          log_path: '',
          started_at: null,
          finished_at: null,
          created_at: '',
        },
      ],
    })
    const snapshot = makePipeline({
      id: 'snapshot-v1',
      pipelines: [
        {
          name: 'demo',
          depends_on: [],
          tasks: [{ name: 'build', command: 'make', env: {}, retry: 0, depends_on: [] }],
        },
      ],
    })
    mockUseRun.mockReturnValue({ data: run, isLoading: false })
    mockUsePipelineSnapshot.mockReturnValue({ data: snapshot, isLoading: false, error: null })

    const user = userEvent.setup()
    renderPage()

    const badge = await screen.findByTestId('progress-badge')
    // 悬浮前不渲染节点面板，避免头部常驻占位
    expect(screen.queryByTestId('run-stage-panel')).not.toBeInTheDocument()

    // v2 (2026-12): 迁移到 Radix Popover 后以 pointer enter 触发（hover 会同时派发 pointer 事件）
    await user.hover(badge)

    await waitFor(() => {
      expect(screen.getByTestId('run-stage-panel')).toBeInTheDocument()
    })

    expect(mockRunStagePanelProps).toHaveBeenCalled()
    const lastProps = mockRunStagePanelProps.mock.calls.at(-1)![0] as { pipeline: PipelineDetail; taskRuns: unknown[] }
    expect(lastProps.pipeline.id).toBe('snapshot-v1')
    expect(lastProps.taskRuns).toHaveLength(1)
  })

  it('运行中显示取消运行，经 ConfirmDialog 确认后调用取消接口并提示成功', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({})
    mockUseCancelRun.mockReturnValue({ mutateAsync, isPending: false })
    mockUseRun.mockReturnValue({ data: makeRun({ status: 'running' }), isLoading: false })
    mockUsePipelineSnapshot.mockReturnValue({ data: makePipeline(), isLoading: false, error: null })

    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: /取消运行/ }))

    // Popconfirm 迁移为 ConfirmDialog（AlertDialog）：未确认前不触发接口
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('确认取消运行？')
    expect(mutateAsync).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '确认取消' }))

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith('run-abc')
    })
    expect(await screen.findByText('已取消运行')).toBeInTheDocument()
  })

  it('失败原因改为标题行内按需 Popover，不再渲染整行 Alert', async () => {
    mockUseRun.mockReturnValue({
      data: makeRun({ status: 'failed', error: '构建脚本退出码 2' }),
      isLoading: false,
    })
    mockUsePipelineSnapshot.mockReturnValue({ data: makePipeline(), isLoading: false, error: null })

    const user = userEvent.setup()
    renderPage()

    await waitFor(() => expect(screen.getByTestId('task-tree')).toBeInTheDocument())
    // v14: 失败原因不再以整行 Alert 出现在文档流里，也不默认展示错误正文
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText('构建脚本退出码 2')).not.toBeInTheDocument()

    const trigger = screen.getByRole('button', { name: '失败原因' })
    await user.click(trigger)
    expect(await screen.findByText('构建脚本退出码 2')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByText('构建脚本退出码 2')).not.toBeInTheDocument()
    })
  })

  it('成功状态即使带历史 error 也不展示失败原因入口', async () => {
    mockUseRun.mockReturnValue({
      data: makeRun({ status: 'success', error: '已经解决的旧失败' }),
      isLoading: false,
    })
    mockUsePipelineSnapshot.mockReturnValue({ data: makePipeline(), isLoading: false, error: null })

    renderPage()

    await waitFor(() => expect(screen.getByTestId('task-tree')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: '失败原因' })).not.toBeInTheDocument()
    expect(screen.queryByText('已经解决的旧失败')).not.toBeInTheDocument()
  })

  it('重试从运行中变为终态后刷新运行详情、重试版本并重连日志', async () => {
    mockUseRun.mockReturnValue({
      data: makeRun({ status: 'failed', error: '旧失败原因' }),
      isLoading: false,
    })
    mockUsePipelineSnapshot.mockReturnValue({ data: makePipeline(), isLoading: false, error: null })
    mockUseRetryVersions.mockReturnValue({
      data: {
        task_retries: {
          'sub.taskA': [{ id: 'r1', status: 'running', retry_version: 1 }],
        },
        selected: {},
      },
    })

    const { queryClient, rerender } = renderPage()
    await waitFor(() => expect(screen.getByTestId('task-tree')).toBeInTheDocument())
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    mockReconnect.mockClear()

    // 后台重试完成，后端自动选中成功版本
    mockUseRetryVersions.mockReturnValue({
      data: {
        task_retries: {
          'sub.taskA': [{ id: 'r1', status: 'success', retry_version: 1 }],
        },
        selected: { 'sub.taskA': 'r1' },
      },
    })
    rerender(
      <Routes>
        <Route path="/runs/:id" element={<RunDetailPage />} />
      </Routes>,
    )

    await waitFor(
      () => expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['run', 'run-abc'] }),
      { timeout: 1500 },
    )
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['retryVersions', 'run-abc'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['runs'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['runStats'] })
    expect(mockReconnect).toHaveBeenCalled()
  })

  it('快速重试在未观察到运行中状态时，触发后仍延迟刷新并重连日志', async () => {
    mockUseRun.mockReturnValue({
      data: makeRun({ status: 'failed', error: '旧失败原因' }),
      isLoading: false,
    })
    mockUsePipelineSnapshot.mockReturnValue({ data: makePipeline(), isLoading: false, error: null })
    mockUseRetryVersions.mockReturnValue({
      data: { task_retries: {}, selected: {} },
    })

    const { queryClient } = renderPage()
    await waitFor(() => expect(screen.getByTestId('task-tree')).toBeInTheDocument())
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    mockReconnect.mockClear()

    fireEvent.click(screen.getByTestId('tree-retry'))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /确认重试/ }))

    // 未观察到 running/pending 时，仍由 onRetryStarted 的延迟兜底触发刷新
    await waitFor(
      () => expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['run', 'run-abc'] }),
      { timeout: 2000 },
    )
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['retryVersions', 'run-abc'] })
    expect(mockReconnect).toHaveBeenCalled()
  })
})
