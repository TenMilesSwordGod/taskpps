import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, within, renderWithProviders, userEvent } from '@/test/render'
import PipelineListPage from './PipelineListPage'
import type { PipelineListResponse, PipelineSummary } from '@/types'

/**
 * 流水线列表页测试（v2 2026-12 重写，适配 shadcn 树表/RHF 弹窗/ConfirmDialog）
 *
 * 为什么重写：
 * - 旧测试大量断言 AntD Table 内部 DOM（.ant-table-expanded-row / .pipeline-expand-icon 等）；
 * - 新实现用语义表格 + 展平可见行，测试改用 role/accessible name 与真实交互验证同一批行为：
 *   最近运行/状态/操作人列、展开收起与默认展开、空文件夹、多项目同名文件、
 *   搜索/空态/错误/加载、非法 YAML 跳转、删除确认、行内触发运行与可访问名称。
 */
const mocks = vi.hoisted(() => ({
  usePipelines: vi.fn(),
  deletePipeline: vi.fn(),
  deleteFolder: vi.fn(),
}))

vi.mock('@/api/pipelines', () => ({
  usePipelines: () => mocks.usePipelines(),
  useDeletePipeline: () => ({ mutateAsync: mocks.deletePipeline, isPending: false }),
  useDeleteFolder: () => ({ mutateAsync: mocks.deleteFolder, isPending: false }),
}))

vi.mock('@/components/TriggerRunModal', () => ({
  default: (props: { open: boolean; defaultDefinitionId?: string; defaultProjectId?: string | null }) =>
    props.open ? (
      <div data-testid="trigger-modal">
        {`trigger:${props.defaultDefinitionId ?? 'none'}:${props.defaultProjectId ?? 'none'}`}
      </div>
    ) : null,
}))
vi.mock('./components/CreatePipelineModal', () => ({
  default: ({ open }: { open: boolean }) => (open ? <div>create-pipeline-modal</div> : null),
}))
vi.mock('./components/CreateFolderModal', () => ({
  default: ({ open }: { open: boolean }) => (open ? <div>create-folder-modal</div> : null),
}))
vi.mock('./components/RegisterProjectModal', () => ({
  default: ({ open }: { open: boolean }) => (open ? <div>register-project-modal</div> : null),
}))
vi.mock('./components/RenameModal', () => ({
  default: (props: { open: boolean; kind: string; projectId: string | null; current: string }) =>
    props.open ? (
      <div data-testid="rename-modal">{`rename:${props.kind}:${props.projectId}:${props.current}`}</div>
    ) : null,
}))

function makePipeline(overrides: Partial<PipelineSummary> = {}): PipelineSummary {
  return {
    id: 'def-1',
    name: 'demo',
    file: 'demo.yaml',
    folder: '',
    project_id: 'p1',
    project_name: 'Demo',
    task_count: 3,
    subpipeline_count: 1,
    last_run: null,
    last_operator: null,
    last_operator_nickname: null,
    // 后端 success_rate 是 0–100 的百分比值（server/taskpps/api/pipelines.py）
    success_rate: 80,
    recent_runs: [],
    valid: true,
    validation_error: null,
    ...overrides,
  }
}

function mockList(data: Partial<PipelineListResponse> | undefined, extra: Record<string, unknown> = {}) {
  mocks.usePipelines.mockReturnValue({
    data: data ? { items: [], folders: [], ...data } : undefined,
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
    ...extra,
  })
}

function getTable() {
  return screen.getByRole('table', { name: '流水线列表' })
}

function getRowByText(text: string) {
  const table = getTable()
  return within(table).getByText(text).closest('tr') as HTMLTableRowElement
}

beforeEach(() => {
  mocks.usePipelines.mockReset()
  mocks.deletePipeline.mockReset().mockResolvedValue({ status: 'ok' })
  mocks.deleteFolder.mockReset().mockResolvedValue({ status: 'ok' })
  mockList({ items: [], folders: [] })
})

describe('PipelineListPage 最近运行时间 / 状态 / 操作人列（Issue #105）', () => {
  it('有 last_run 时分别展示时间、状态徽章与操作人昵称', () => {
    mockList({
      items: [
        makePipeline({
          last_run: { id: 'run-1', status: 'success', created_at: '2026-09-27T10:05:00+08:00' },
          last_operator: 'alice',
          last_operator_nickname: '爱丽丝',
          success_rate: 100,
          recent_runs: [
            { id: 'run-1', created_at: '2026-09-27T10:05:00+08:00', task_summary: { success: 1 } },
          ],
        }),
      ],
    })
    renderWithProviders(<PipelineListPage />)
    const row = getRowByText('demo')
    expect(within(row).getByText('09-27 10:05')).toBeInTheDocument()
    expect(within(row).getByText('成功')).toBeInTheDocument()
    expect(within(row).getByText('爱丽丝')).toBeInTheDocument()
    // v12 (2026-12-18): 4 列收敛后不再有健康度矩阵与成功率 sparkline 列
    expect(within(row).queryByTestId('run-health-matrix')).not.toBeInTheDocument()
    expect(within(row).queryByText(/通过$/)).not.toBeInTheDocument()
  })

  // v12 (2026-12-18，第五轮 Apple × Vercel/Linear 去 AI 感):
  // 官方数据表收敛为 4 列（名称 / 任务 / 最近运行 / 操作）；未运行过的流水线在最近运行列写「未运行」。
  it('收敛为 4 列，无 last_run 时最近运行显示「未运行」，不再有最近 5 次与成功率列', () => {
    mockList({ items: [makePipeline()] })
    renderWithProviders(<PipelineListPage />)
    expect(screen.getAllByRole('columnheader').map((el) => el.textContent)).toEqual([
      '名称',
      '任务',
      '最近运行',
      '操作',
    ])
    const cells = within(getRowByText('demo')).getAllByRole('cell')
    expect(cells).toHaveLength(4)
    expect(cells[0]).toHaveTextContent('demo.yaml')
    expect(cells[1]).toHaveTextContent('3 个任务')
    expect(cells[1]).toHaveTextContent('1 条子流水线')
    expect(cells[2]).toHaveTextContent('未运行')
    expect(screen.queryByRole('columnheader', { name: '最近 5 次' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: '成功率' })).not.toBeInTheDocument()
  })

  // v12 (2026-12-18): 任务列只属于真实流水线叶子行；项目/文件夹行在任务列展示真实聚合计数，
  // 最近运行列留空（不再铺 "--" 占位墙或彩色矩阵）。
  it('非 pipeline 行的最近运行列留空，项目与文件夹行保留真实聚合计数', () => {
    mockList({
      items: [
        makePipeline({ id: 'def-1', name: 'a', file: 'a.yaml', folder: 'debug' }),
        makePipeline({ id: 'def-2', name: 'b', file: 'b.yaml', folder: 'debug' }),
      ],
    })
    renderWithProviders(<PipelineListPage />)
    const projectRow = getRowByText('Demo')
    const projectCells = within(projectRow).getAllByRole('cell')
    expect(projectCells).toHaveLength(4)
    expect(projectCells[1]).toHaveTextContent('1 个文件夹')
    expect(projectCells[1]).toHaveTextContent('2 条流水线')
    expect(projectCells[2].textContent).toBe('')
    const folderRow = getRowByText('debug/')
    const folderCells = within(folderRow).getAllByRole('cell')
    expect(folderCells[1]).toHaveTextContent('2 个文件')
    expect(folderCells[2].textContent).toBe('')
    expect(getTable()).not.toHaveTextContent('--')
  })

  it('非法 YAML 行保留 warning 图标按钮；合法行不再输出 YAML 合法按钮（减少图标噪音）', () => {
    mockList({
      items: [
        makePipeline({
          id: '',
          name: 'broken',
          file: 'broken.yaml',
          valid: false,
          validation_error: { message: 'bad yaml', line: 2 },
        }),
      ],
    })
    renderWithProviders(<PipelineListPage />)
    const row = getRowByText('broken')
    expect(within(row).getByRole('button', { name: 'YAML 校验失败' })).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: 'YAML 合法' })).not.toBeInTheDocument()
  })

  it('部分完成/已取消状态使用对应中文标签', () => {
    mockList({
      items: [
        makePipeline({
          id: 'def-p',
          name: 'partial-pipe',
          file: 'partial.yaml',
          last_run: { id: 'r1', status: 'partial', created_at: '2026-09-27T10:00:00' },
        }),
        makePipeline({
          id: 'def-c',
          name: 'cancelled-pipe',
          file: 'cancelled.yaml',
          last_run: { id: 'r2', status: 'cancelled', created_at: '2026-09-27T11:00:00' },
        }),
      ],
    })
    renderWithProviders(<PipelineListPage />)
    expect(within(getRowByText('partial-pipe')).getByText('部分完成')).toBeInTheDocument()
    expect(within(getRowByText('cancelled-pipe')).getByText('已取消')).toBeInTheDocument()
  })
})

describe('PipelineListPage 展开 / 折叠', () => {
  it('项目默认展开（≤10 条）且可收起/展开，展开按钮 aria-expanded 同步', async () => {
    mockList({ items: [makePipeline()] })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    const collapseBtn = screen.getByRole('button', { name: '收起 Demo' })
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByText('demo')).toBeInTheDocument()

    await user.click(collapseBtn)
    expect(screen.queryByRole('link', { name: 'demo' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '展开 Demo' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )

    await user.click(screen.getByRole('button', { name: '展开 Demo' }))
    expect(screen.getByRole('link', { name: 'demo' })).toBeInTheDocument()
  })

  it('超过 10 条流水线的项目默认收起', async () => {
    const items = Array.from({ length: 11 }, (_, i) =>
      makePipeline({ id: `def-${i}`, name: `pipe-${i}`, file: `pipe-${i}.yaml` }),
    )
    mockList({ items })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    expect(screen.getByRole('button', { name: '展开 Demo' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'pipe-0' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '展开 Demo' }))
    expect(screen.getByRole('link', { name: 'pipe-0' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'pipe-10' })).toBeInTheDocument()
  })

  // v4 (2026-12): 第二轮 critique P1 —— 默认展开非空文件夹，让首屏直接露出真实流水线；
  // 空文件夹仍保持收起（没有可展开内容），可展开的 0 条行继续保留。
  it('非空文件夹随项目默认展开；可收起/展开，空文件夹展示为可展开的 0 条行', async () => {
    mockList({
      items: [makePipeline({ id: 'def-1', name: 'deploy-prod', file: 'deploy.yaml', folder: 'deploy' })],
      folders: [
        { project_id: 'p1', project_name: 'Demo', folder: 'empty-folder' },
      ],
    })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    expect(screen.getByRole('link', { name: 'deploy-prod' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '收起 deploy' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    const folderRow = getRowByText('deploy/')
    expect(within(folderRow).getByText('1')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '收起 deploy' }))
    expect(screen.queryByRole('link', { name: 'deploy-prod' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '展开 deploy' }))
    expect(screen.getByRole('link', { name: 'deploy-prod' })).toBeInTheDocument()

    const emptyRow = getRowByText('empty-folder/')
    expect(within(emptyRow).getByText('0')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '展开 empty-folder' }),
    ).toBeInTheDocument()
  })

  it('折叠项目时同时清除其下文件夹的展开状态（避免重新展开时多出内容）', async () => {
    mockList({
      items: [makePipeline({ id: 'def-1', name: 'deploy-prod', file: 'deploy.yaml', folder: 'deploy' })],
    })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    expect(screen.getByRole('link', { name: 'deploy-prod' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '收起 deploy' }))
    expect(screen.queryByRole('link', { name: 'deploy-prod' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '收起 Demo' }))
    await user.click(screen.getByRole('button', { name: '展开 Demo' }))
    expect(screen.getByRole('button', { name: '展开 deploy' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'deploy-prod' })).not.toBeInTheDocument()
  })

  it('多个项目含同名 file 的流水线时，各项目可独立展开/折叠', async () => {
    mockList({
      items: [
        makePipeline({ id: 'def-a', name: 'A 的部署', file: 'deploy.yaml', project_id: 'pa', project_name: '项目A' }),
        makePipeline({ id: 'def-b', name: 'B 的部署', file: 'deploy.yaml', project_id: 'pb', project_name: '项目B' }),
      ],
    })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    expect(screen.getByRole('link', { name: 'A 的部署' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'B 的部署' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '收起 项目A' }))
    expect(screen.queryByRole('link', { name: 'A 的部署' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'B 的部署' })).toBeInTheDocument()
  })

  it('非法 YAML 行使用文件路由、显示校验失败图标与详情，并保持多行 key 稳定', async () => {
    const items = [
      makePipeline({
        id: '',
        name: 'bad-one',
        file: 'bad-one.yaml',
        folder: 'broken',
        valid: false,
        validation_error: { message: 'YAML 解析错误', path: 'tasks[0]', line: 3, column: 5 },
      }),
      makePipeline({
        id: '',
        name: 'bad-two',
        file: 'bad-two.yaml',
        folder: 'broken',
        valid: false,
        validation_error: null,
      }),
    ]
    mockList({ items })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)

    const link = screen.getByRole('link', { name: 'bad-one' })
    expect(link).toHaveAttribute('href', '/pipelines/p1/_file_/bad-one.yaml')
    const warningButtons = screen.getAllByRole('button', { name: 'YAML 校验失败' })
    expect(warningButtons).toHaveLength(2)
    await user.hover(warningButtons[0])
    expect(await screen.findByText(/YAML 解析错误/)).toBeInTheDocument()
    expect(screen.getByText(/行 3/)).toBeInTheDocument()
    expect(screen.getByText(/tasks\[0\]/)).toBeInTheDocument()

    // 反复折叠/展开不会出现重复行
    await user.click(screen.getByRole('button', { name: '收起 broken' }))
    await user.click(screen.getByRole('button', { name: '展开 broken' }))
    expect(screen.getAllByRole('link', { name: 'bad-one' })).toHaveLength(1)
    expect(screen.getAllByRole('link', { name: 'bad-one.yaml' })).toHaveLength(1)
    expect(screen.getAllByRole('link', { name: 'bad-two' })).toHaveLength(1)
  })
})

describe('PipelineListPage 搜索 / 空态 / 错误 / 加载', () => {
  it('按名称/文件过滤，刷新后重新展示全部', async () => {
    mockList({
      items: [
        makePipeline({ id: 'def-1', name: 'deploy-prod', file: 'deploy.yaml' }),
        makePipeline({ id: 'def-2', name: 'unit-test', file: 'test.yaml' }),
      ],
    })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    const search = screen.getByPlaceholderText('搜索流水线名称或文件')
    await user.type(search, 'deploy')
    await waitFor(() => expect(screen.queryByRole('link', { name: 'unit-test' })).not.toBeInTheDocument())
    expect(screen.getByRole('link', { name: 'deploy-prod' })).toBeInTheDocument()

    await user.clear(search)
    expect(await screen.findByRole('link', { name: 'unit-test' })).toBeInTheDocument()
  })

  it('搜索无结果时展示「无匹配的流水线」并可一键清除搜索', async () => {
    mockList({ items: [makePipeline()] })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    await user.type(screen.getByPlaceholderText('搜索流水线名称或文件'), '不存在')
    expect(await screen.findByText('无匹配的流水线')).toBeInTheDocument()
    const clear = screen.getByRole('button', { name: '清除搜索' })
    await user.click(clear)
    expect(await screen.findByRole('link', { name: 'demo' })).toBeInTheDocument()
  })

  it('无流水线时展示「还没有流水线」与新建/注册引导', async () => {
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    expect(screen.getByText('还没有流水线')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /注册项目目录/ })).toBeInTheDocument()
    // 空态里的新建流水线按钮
    const newButtons = screen.getAllByRole('button', { name: /新建流水线/ })
    await user.click(newButtons[newButtons.length - 1])
    expect(screen.getByText('create-pipeline-modal')).toBeInTheDocument()
  })

  it('接口失败且无数据时展示错误态与重试按钮，不伪装成空列表', async () => {
    const refetch = vi.fn()
    mockList(undefined, { error: new Error('500 Internal Server Error'), refetch })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    expect(screen.getByText('流水线加载失败')).toBeInTheDocument()
    expect(screen.getByText('500 Internal Server Error')).toBeInTheDocument()
    expect(screen.queryByText('还没有流水线')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /重试/ }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('首次加载时展示骨架行（aria-busy）而不是空态', () => {
    mockList(undefined, { isLoading: true })
    renderWithProviders(<PipelineListPage />)
    expect(screen.getByRole('table', { name: '流水线列表加载中' })).toBeInTheDocument()
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0)
    expect(screen.queryByText('还没有流水线')).not.toBeInTheDocument()
  })
})

describe('PipelineListPage 工具栏与行操作', () => {
  it('行内「触发运行」仅图标按钮具有可访问名称，并传当前流水线信息给弹窗', async () => {
    mockList({ items: [makePipeline({ id: 'def-9', project_id: 'p9' })] })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    const table = getTable()
    const rowTrigger = within(table).getByRole('button', { name: '触发运行' })
    await user.click(rowTrigger)
    expect(screen.getByTestId('trigger-modal')).toHaveTextContent('trigger:def-9:p9')
  })

  it('工具栏「新建」下拉可打开新建流水线/文件夹/注册项目弹窗', async () => {
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    const newButton = screen.getByRole('button', { name: '新建' })

    await user.click(newButton)
    await user.click(await screen.findByRole('menuitem', { name: /新建流水线/ }))
    expect(screen.getByText('create-pipeline-modal')).toBeInTheDocument()

    await user.click(newButton)
    await user.click(await screen.findByRole('menuitem', { name: /新建文件夹/ }))
    expect(screen.getByText('create-folder-modal')).toBeInTheDocument()

    await user.click(newButton)
    await user.click(await screen.findByRole('menuitem', { name: /注册项目目录/ }))
    expect(screen.getByText('register-project-modal')).toBeInTheDocument()
  })

  // v4 (2026-12): 第二轮 critique P3 —— 列表级「触发运行」没有目标上下文，已移除；
  // 触发运行只保留在每条真实流水线行的行操作中（无流水线时页面上不应出现该按钮）。
  it('列表级不再提供无目标「触发运行」，触发入口只存在于流水线行内', () => {
    mockList({ items: [makePipeline()] })
    renderWithProviders(<PipelineListPage />)
    const triggers = screen.getAllByRole('button', { name: '触发运行' })
    expect(triggers).toHaveLength(1)
    expect(getTable()).toContainElement(triggers[0])
  })

  it('行「更多操作」提供重命名与删除；重命名打开对应弹窗', async () => {
    mockList({
      items: [makePipeline({ id: 'def-1', folder: 'deploy', file: 'deploy/demo.yaml', name: 'deploy-demo' })],
    })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    const row = getRowByText('deploy-demo')
    await user.click(within(row).getByRole('button', { name: '更多操作' }))
    expect(await screen.findByRole('menuitem', { name: /重命名/ })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /删除/ })).toBeInTheDocument()

    await user.click(screen.getByRole('menuitem', { name: /重命名/ }))
    expect(screen.getByTestId('rename-modal')).toHaveTextContent('rename:pipeline:p1:deploy/demo.yaml')
  })

  it('文件夹「更多操作」重命名传入 folder 信息', async () => {
    mockList({
      items: [makePipeline({ id: 'def-1', folder: 'deploy', file: 'deploy/demo.yaml', name: 'deploy-demo' })],
    })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    const folderRow = getRowByText('deploy/')
    await user.click(within(folderRow).getByRole('button', { name: '更多操作' }))
    await user.click(await screen.findByRole('menuitem', { name: /重命名/ }))
    expect(screen.getByTestId('rename-modal')).toHaveTextContent('rename:folder:p1:deploy')
  })

  it('删除流水线：ConfirmDialog 确认后调用接口并关闭', async () => {
    mockList({ items: [makePipeline({ id: 'def-1', file: 'demo.yaml' })] })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    const row = getRowByText('demo')
    await user.click(within(row).getByRole('button', { name: '更多操作' }))
    await user.click(await screen.findByRole('menuitem', { name: /删除/ }))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('删除流水线')).toBeInTheDocument()
    expect(within(dialog).getByText(/确定删除「demo」\(demo\.yaml\)/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '删除' }))

    await waitFor(() => expect(mocks.deletePipeline).toHaveBeenCalledWith({ projectId: 'p1', file: 'demo.yaml' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('删除失败时保留确认框，重试成功后关闭', async () => {
    mockList({ items: [makePipeline()] })
    mocks.deletePipeline
      .mockRejectedValueOnce(new Error('删除被拒绝'))
      .mockResolvedValueOnce({ status: 'ok' })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    const row = getRowByText('demo')
    await user.click(within(row).getByRole('button', { name: '更多操作' }))
    await user.click(await screen.findByRole('menuitem', { name: /删除/ }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: '删除' }))
    expect(await screen.findByText('删除被拒绝')).toBeInTheDocument()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: /删除/ })).toBeEnabled())
    await user.click(within(dialog).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(mocks.deletePipeline).toHaveBeenCalledTimes(2)
  })

  it('删除包含子文件夹的文件夹：recursive=true 且提示影响数量', async () => {
    mockList({
      items: [
        makePipeline({ id: 'def-1', name: 'deploy-prod', file: 'deploy/prod.yaml', folder: 'deploy' }),
        makePipeline({ id: 'def-2', name: 'deploy-test', file: 'deploy/test.yaml', folder: 'deploy' }),
      ],
    })
    const user = userEvent.setup()
    renderWithProviders(<PipelineListPage />)
    const folderRow = getRowByText('deploy/')
    await user.click(within(folderRow).getByRole('button', { name: '更多操作' }))
    await user.click(await screen.findByRole('menuitem', { name: /删除/ }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/包含 2 条流水线/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '删除' }))
    await waitFor(() =>
      expect(mocks.deleteFolder).toHaveBeenCalledWith({
        projectId: 'p1',
        folder: 'deploy',
        recursive: true,
      }),
    )
  })
})
