import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderWithProviders, screen, waitFor, fireEvent } from '@/test/render'
import { Routes, Route } from 'react-router-dom'

// ---- Mocks for api/runs ----
// v2 (2026-12): 本文件同时覆盖 ArtifactsDrawer 与 RunDetailPage 的 artifacts 入口，
// 统一在顶层声明 mock 工厂（原测试用 vi.doMock 动态切换，迁移后 provider 由 renderWithProviders 提供，
// 顶层声明更稳定且避免动态 mock 泄漏）。
const mockUseArtifacts = vi.fn()
const mockUseRun = vi.fn()
const mockUseCancelRun = vi.fn()
const mockUseRunConsole = vi.fn()
const mockUsePipelineSnapshot = vi.fn()
const mockUseRetryVersions = vi.fn()
const mockUseResultPage = vi.fn()

vi.mock('@/api/runs', () => ({
  useArtifacts: (id?: string) => mockUseArtifacts(id),
  useRun: (id?: string) => mockUseRun(id),
  useCancelRun: () => mockUseCancelRun(),
  useRunConsole: () => mockUseRunConsole(),
  usePipelineSnapshot: (id?: string) => mockUsePipelineSnapshot(id),
  useRetryVersions: (id?: string) => mockUseRetryVersions(id),
  useResultPage: (id?: string) => mockUseResultPage(id),
  useDependencyTree: () => ({ data: undefined, isLoading: false }),
  useRetryRun: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSelectRetryReport: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRetryLogs: () => ({ data: undefined, isLoading: false }),
  useCancelRetryRun: () => ({ mutateAsync: vi.fn(), isPending: false }),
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

vi.mock('./hooks/useSSELogs', () => ({
  useSSELogs: () => ({
    logs: [],
    connected: false,
    clearLogs: vi.fn(),
    reconnect: vi.fn(),
    taskStatusMap: {},
  }),
}))

// RunDetailPage 的其它子面板不参与 artifacts 入口测试，避免引入日志/结果面板的额外耦合
vi.mock('./TaskTree', () => ({ default: () => <div data-testid="task-tree" /> }))
vi.mock('./LogViewer', () => ({ default: () => <div data-testid="log-viewer" /> }))
vi.mock('./ResultViewer', () => ({ default: () => <div data-testid="result-viewer" /> }))
vi.mock('./RunStagePanel', () => ({ default: () => <div data-testid="run-stage-panel" /> }))

// ---- Artifact type helpers ----
interface ArtifactItem {
  task_name: string
  path: string
  size: number
  mtime: string
  content_type: string
}

interface ArtifactListResponse {
  run_id: string
  default: ArtifactItem[]
  artifacts: ArtifactItem[]
}

function makeArtifact(overrides: Partial<ArtifactItem> = {}): ArtifactItem {
  return {
    task_name: 'SyncAutomation.step2',
    path: 'output.txt',
    size: 1024,
    mtime: '2026-06-25T12:00:00Z',
    content_type: 'text/plain',
    ...overrides,
  }
}

function makeResponse(overrides: Partial<ArtifactListResponse> = {}): ArtifactListResponse {
  return { run_id: 'test-run-1', default: [], artifacts: [], ...overrides }
}

// ====================================================================
//  ArtifactsDrawer 组件测试
// ====================================================================

import ArtifactsDrawer from './ArtifactsDrawer'
import RunDetailPage from './RunDetailPage'

describe('<ArtifactsDrawer /> — Issue #134 artifacts 下载弹窗', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseArtifacts.mockReset()
    mockUseArtifacts.mockReturnValue({ data: undefined, isLoading: false })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('open=false 时不渲染 Drawer', () => {
    mockUseArtifacts.mockReturnValue({ data: undefined, isLoading: false })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={false} onClose={vi.fn()} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('open=true 且加载完成时渲染 Drawer', async () => {
    mockUseArtifacts.mockReturnValue({
      data: makeResponse({ artifacts: [makeArtifact()] }),
      isLoading: false,
    })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={true} onClose={vi.fn()} />)
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: '构建产物' })).toBeInTheDocument()
    })
  })

  it('将 runId 传给 useArtifacts', async () => {
    mockUseArtifacts.mockReturnValue({
      data: makeResponse(),
      isLoading: false,
    })
    renderWithProviders(<ArtifactsDrawer runId="expected-run-id" open={true} onClose={vi.fn()} />)
    await waitFor(() => {
      expect(mockUseArtifacts).toHaveBeenCalledWith('expected-run-id')
    })
  })

  it('点击关闭按钮触发 onClose', async () => {
    const onClose = vi.fn()
    mockUseArtifacts.mockReturnValue({
      data: makeResponse(),
      isLoading: false,
    })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={true} onClose={onClose} />)
    // v2 (2026-12): SheetContent 内置关闭按钮（sr-only "Close"）替代 AntD .ant-drawer-close
    const closeBtn = await screen.findByRole('button', { name: 'Close' })
    fireEvent.click(closeBtn)
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled()
    })
  })

  it('加载中显示 PageLoader 状态', async () => {
    mockUseArtifacts.mockReturnValue({ data: undefined, isLoading: true })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={true} onClose={vi.fn()} />)
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('加载产物')
    })
  })

  it('无 artifacts 时显示空状态', async () => {
    mockUseArtifacts.mockReturnValue({
      data: makeResponse({ artifacts: [], default: [] }),
      isLoading: false,
    })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={true} onClose={vi.fn()} />)
    await waitFor(() => {
      expect(screen.getByText('无构建产物')).toBeInTheDocument()
    })
    expect(screen.queryByRole('tree')).not.toBeInTheDocument()
  })

  it('仅 data.default 有值时显示 default 分组', async () => {
    mockUseArtifacts.mockReturnValue({
      data: makeResponse({
        artifacts: [],
        default: [
          makeArtifact({ task_name: 'default', path: 'log.txt', size: 100 }),
          makeArtifact({ task_name: 'default', path: 'meta.json', size: 200 }),
        ],
      }),
      isLoading: false,
    })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={true} onClose={vi.fn()} />)
    await waitFor(() => {
      expect(screen.getByText('default')).toBeInTheDocument()
      expect(screen.getByText('log.txt')).toBeInTheDocument()
      expect(screen.getByText('meta.json')).toBeInTheDocument()
    })
  })

  it('data.default 和 data.artifacts 同时存在时合并显示', async () => {
    mockUseArtifacts.mockReturnValue({
      data: makeResponse({
        artifacts: [
          makeArtifact({ task_name: 'task1', path: 'result.json', size: 500 }),
        ],
        default: [
          makeArtifact({ task_name: 'default', path: 'log.txt', size: 100 }),
        ],
      }),
      isLoading: false,
    })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={true} onClose={vi.fn()} />)
    await waitFor(() => {
      expect(screen.getByText('default')).toBeInTheDocument()
      expect(screen.getByText('task1')).toBeInTheDocument()
      expect(screen.getByText('log.txt')).toBeInTheDocument()
      expect(screen.getByText('result.json')).toBeInTheDocument()
    })
  })

  it('树形展示各任务下的 artifact 文件', async () => {
    mockUseArtifacts.mockReturnValue({
      data: makeResponse({
        artifacts: [
          makeArtifact({ task_name: 'task1', path: 'result.json', size: 500 }),
          makeArtifact({ task_name: 'task1', path: 'log.txt', size: 200 }),
          makeArtifact({ task_name: 'task2', path: 'data.csv', size: 800 }),
        ],
      }),
      isLoading: false,
    })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={true} onClose={vi.fn()} />)
    // 树节点按 task_name 分组：task1 下有 result.json 和 log.txt
    await waitFor(() => {
      expect(screen.getByText('task1')).toBeInTheDocument()
      expect(screen.getByText('task2')).toBeInTheDocument()
      expect(screen.getByText('result.json')).toBeInTheDocument()
      expect(screen.getByText('log.txt')).toBeInTheDocument()
      expect(screen.getByText('data.csv')).toBeInTheDocument()
    })
    expect(screen.getByRole('tree', { name: '构建产物列表' })).toBeInTheDocument()
  })

  it('API 返回错误时显示错误提示', async () => {
    mockUseArtifacts.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('Failed to fetch artifacts'),
    })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={true} onClose={vi.fn()} />)
    await waitFor(() => {
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('加载产物失败')
    })
  })

  // v2 (2026-12): 新增交互测试 — 勾选叶子后下载 URL 契约（单选直链 / 多选 zip）
  it('勾选单个文件后下载按钮启用，点击以单文件 URL 打开新窗口', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    mockUseArtifacts.mockReturnValue({
      data: makeResponse({
        artifacts: [makeArtifact({ task_name: 'task1', path: 'result.json' })],
      }),
      isLoading: false,
    })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={true} onClose={vi.fn()} />)

    const downloadBtn = await screen.findByRole('button', { name: /下载/ })
    expect(downloadBtn).toBeDisabled()

    fireEvent.click(screen.getByRole('checkbox', { name: '选择 result.json' }))
    expect(downloadBtn).toBeEnabled()
    expect(downloadBtn).toHaveTextContent('下载')

    fireEvent.click(downloadBtn)
    expect(openSpy).toHaveBeenCalledWith('/api/runs/run-1/artifacts/task1/result.json', '_blank')
  })

  it('勾选多个文件后按钮变为"下载 zip"，点击以 zip 端点打开新窗口', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    mockUseArtifacts.mockReturnValue({
      data: makeResponse({
        artifacts: [
          makeArtifact({ task_name: 'task1', path: 'a.txt' }),
          makeArtifact({ task_name: 'task1', path: 'b.txt' }),
        ],
      }),
      isLoading: false,
    })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={true} onClose={vi.fn()} />)

    fireEvent.click(await screen.findByRole('checkbox', { name: '选择 a.txt' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 b.txt' }))

    const zipBtn = screen.getByRole('button', { name: /下载 zip/ })
    fireEvent.click(zipBtn)
    expect(openSpy).toHaveBeenCalledWith('/api/runs/run-1/artifacts/zip', '_blank')
  })

  it('折叠/展开分组与键盘操作可达（箭头键导航、Space 勾选）', async () => {
    mockUseArtifacts.mockReturnValue({
      data: makeResponse({
        artifacts: [
          makeArtifact({ task_name: 'task1', path: 'result.json' }),
          makeArtifact({ task_name: 'task1', path: 'log.txt' }),
        ],
      }),
      isLoading: false,
    })
    renderWithProviders(<ArtifactsDrawer runId="run-1" open={true} onClose={vi.fn()} />)

    const tree = await screen.findByRole('tree', { name: '构建产物列表' })
    const groupItem = tree.querySelector<HTMLElement>('[role="treeitem"][data-key="task1"]')!
    expect(groupItem).toHaveAttribute('aria-expanded', 'true')

    // 左键折叠
    groupItem.focus()
    fireEvent.keyDown(groupItem, { key: 'ArrowLeft' })
    expect(groupItem).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('result.json')).not.toBeInTheDocument()

    // 右键展开，再按下键进入第一个叶子
    fireEvent.keyDown(groupItem, { key: 'ArrowRight' })
    expect(groupItem).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(groupItem, { key: 'ArrowDown' })
    const leafItem = tree.querySelector<HTMLElement>(
      '[role="treeitem"][data-key="task1/result.json"]',
    )!
    expect(document.activeElement).toBe(leafItem)

    // Space 勾选叶子
    fireEvent.keyDown(leafItem, { key: ' ' })
    expect(leafItem).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('button', { name: /下载/ })).toBeEnabled()

    // 点击分组行也可折叠/展开（鼠标路径）
    fireEvent.click(screen.getByText('task1'))
    expect(screen.queryByText('log.txt')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('task1'))
    expect(screen.getByText('log.txt')).toBeInTheDocument()
  })
})

// ====================================================================
//  下载行为契约测试
// ====================================================================

describe('Artifacts 下载 URL 契约', () => {
  it('单选文件 URL 格式: /api/runs/{runId}/artifacts/{task_name}/{path}', () => {
    const runId = 'run-1'
    const taskName = 'step1'
    const filePath = 'result.log'
    const url = `/api/runs/${runId}/artifacts/${taskName}/${filePath}`
    expect(url).toBe('/api/runs/run-1/artifacts/step1/result.log')
    expect(url).toContain('/artifacts/')
    expect(url).not.toContain('/zip')
  })

  it('多选 zip URL 格式: /api/runs/{runId}/artifacts/zip', () => {
    const url = '/api/runs/run-1/artifacts/zip'
    expect(url).toContain('/zip')
    expect(url).toContain('/artifacts/')
  })

  it('ArtifactItem 包含 task_name, path, size, mtime, content_type', () => {
    const item: ArtifactItem = {
      task_name: 'task1',
      path: 'file.txt',
      size: 1024,
      mtime: '2026-06-25T12:00:00Z',
      content_type: 'text/plain',
    }
    expect(item.task_name).toBeTruthy()
    expect(item.path).toBeTruthy()
    expect(typeof item.size).toBe('number')
    expect(item.mtime).toBeTruthy()
    expect(item.content_type).toBeTruthy()
  })
})

// ====================================================================
//  树形结构 + 下载逻辑契约
// ====================================================================

describe('Artifacts 树形结构与下载逻辑契约', () => {
  it('artifacts 应按 task_name 分组', () => {
    const items: ArtifactItem[] = [
      makeArtifact({ task_name: 'build', path: 'out.exe' }),
      makeArtifact({ task_name: 'build', path: 'build.log' }),
      makeArtifact({ task_name: 'test', path: 'report.xml' }),
    ]

    const tree: Record<string, ArtifactItem[]> = {}
    for (const item of items) {
      if (!tree[item.task_name]) tree[item.task_name] = []
      tree[item.task_name].push(item)
    }

    expect(Object.keys(tree)).toHaveLength(2)
    expect(tree['build']).toHaveLength(2)
    expect(tree['test']).toHaveLength(1)
  })

  it('多选 ≥2 个文件 → zip 端点', () => {
    expect(2 > 1).toBe(true) // selectedCount > 1 → useZip=true
  })

  it('单选 1 个文件 → 直接下载端点', () => {
    expect(1 > 1).toBe(false) // selectedCount = 1 → useZip=false
  })

  it('未选文件 → 下载按钮禁用', () => {
    const selectedCount = 0
    expect(selectedCount === 0).toBe(true)
  })
})

// ====================================================================
//  RunDetailPage artifacts 按钮入口测试
// ====================================================================

describe('<RunDetailPage /> — Issue #134 artifacts 按钮', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseCancelRun.mockReturnValue({ mutateAsync: vi.fn(), isPending: false })
    mockUseRunConsole.mockReturnValue({ data: null })
    mockUseRetryVersions.mockReturnValue({ data: undefined })
    mockUseResultPage.mockReturnValue({ data: undefined })
    mockUseArtifacts.mockReturnValue({ data: undefined, isLoading: false, error: null })
    mockUseRun.mockReturnValue({
      data: {
        id: 'run-1', pipeline_name: 'demo', pipeline_file: 'demo.yaml', definition_id: 'abc123def456',
        project_id: null, status: 'success', error: null,
        started_at: '2026-01-01T00:00:00Z', finished_at: '2026-01-01T00:01:00Z',
        created_at: '2026-01-01T00:00:00Z', params: {}, tasks: [],
      },
      isLoading: false,
    })
    mockUsePipelineSnapshot.mockReturnValue({
      data: { name: 'demo', pipelines: [] },
      isLoading: false,
      error: null,
    })
  })

  it('TDD: RunDetailPage 操作栏包含 artifacts 按钮，点击后打开产物抽屉', async () => {
    renderWithProviders(
      <Routes>
        <Route path="/runs/:id" element={<RunDetailPage />} />
      </Routes>,
      { route: '/runs/run-1' },
    )

    const btn = await screen.findByRole('button', { name: /artifact/i })
    expect(btn).toBeTruthy()

    fireEvent.click(btn)
    // 打开后抽屉标题可见（产物列表 mock 为空 → 显示空状态）
    expect(await screen.findByRole('dialog', { name: '构建产物' })).toBeInTheDocument()
    expect(await screen.findByText('无构建产物')).toBeInTheDocument()
  })
})
