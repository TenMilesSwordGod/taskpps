import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, within, renderWithProviders, userEvent, fireEvent } from '@/test/render'
import { Route, Routes } from 'react-router-dom'
import PipelineListPage from './PipelineListPage'
import type { PipelineListResponse, PipelineSummary } from '@/types'

/**
 * 流水线多级路由页面测试（v13 2026-12，用户要求「换成多级路由，可以点进去」）
 *
 * 为什么重写旧树表测试：
 * - 旧实现把项目/文件夹/流水线都展开在同一页，测试围绕“展开/收起”与默认展开；
 * - 新实现拆成 /pipelines（项目）、/pipelines/:projectId（项目目录）、
 *   /pipelines/:projectId/folder/*（文件夹目录）三级路由，每页只显示当前层，
 *   测试改为验证真实路由匹配、面包屑、深层跳转、作用域搜索与各层行操作。
 */
const mocks = vi.hoisted(() => ({
  usePipelines: vi.fn(),
  useProjects: vi.fn(),
  deletePipeline: vi.fn(),
  deleteFolder: vi.fn(),
}))

vi.mock('@/api/pipelines', () => ({
  usePipelines: () => mocks.usePipelines(),
  useDeletePipeline: () => ({ mutateAsync: mocks.deletePipeline, isPending: false }),
  useDeleteFolder: () => ({ mutateAsync: mocks.deleteFolder, isPending: false }),
}))

vi.mock('@/api/projects', () => ({
  useProjects: () => mocks.useProjects(),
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
  default: (props: { open: boolean; defaultProjectId?: string; defaultFolder?: string }) =>
    props.open ? (
      <div data-testid="create-pipeline-modal">
        {`pipeline:${props.defaultProjectId ?? 'none'}:${props.defaultFolder ?? 'none'}`}
      </div>
    ) : null,
}))
vi.mock('./components/CreateFolderModal', () => ({
  default: (props: { open: boolean; defaultProjectId?: string }) =>
    props.open ? (
      <div data-testid="create-folder-modal">{`folder:${props.defaultProjectId ?? 'none'}`}</div>
    ) : null,
}))
vi.mock('./components/RegisterProjectModal', () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="register-project-modal">register</div> : null,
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

function makeProject(id: string, name: string) {
  return {
    id,
    name,
    workdir: `/tmp/${id}`,
    registered_at: '2026-12-01T00:00:00',
    last_used_at: null,
    active: true,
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

function mockProjects(
  projects: ReturnType<typeof makeProject>[] = [makeProject('p1', 'Demo')],
  extra: Record<string, unknown> = {},
) {
  mocks.useProjects.mockReturnValue({
    data: projects,
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
    ...extra,
  })
}

/** 用真实路由表渲染页面，验证不同 URL 实际匹配到哪一层 */
function renderAt(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/pipelines" element={<PipelineListPage />} />
      <Route path="/projects/:projectId" element={<PipelineListPage />} />
      <Route path="/projects/:projectId/folders/*" element={<PipelineListPage />} />
    </Routes>,
    { route },
  )
}

function getTable(name: '项目列表' | '流水线目录') {
  return screen.getByRole('table', { name })
}

function getRow(linkName: string) {
  return within(getTable('流水线目录'))
    .getByRole('link', { name: linkName })
    .closest('tr') as HTMLTableRowElement
}

beforeEach(() => {
  mocks.usePipelines.mockReset()
  mocks.useProjects.mockReset()
  mocks.deletePipeline.mockReset().mockResolvedValue({ status: 'ok' })
  mocks.deleteFolder.mockReset().mockResolvedValue({ status: 'ok' })
  mockProjects()
  mockList({ items: [], folders: [] })
})

describe('项目列表 /pipelines', () => {
  it('按项目展示并链接到 /pipelines/:projectId，不再出现展开/收起按钮', () => {
    mockProjects([makeProject('p1', 'Demo'), makeProject('p2', 'EmptyProject')])
    mockList({
      items: [
        makePipeline({ id: 'def-a', name: 'deploy', folder: 'ci', file: 'ci/deploy.yaml', project_id: 'p1', project_name: 'Demo' }),
        makePipeline({ id: 'def-b', name: 'build', folder: 'ci/deep', file: 'ci/deep/build.yaml', project_id: 'p1', project_name: 'Demo' }),
      ],
      folders: [
        { project_id: 'p1', project_name: 'Demo', folder: 'empty' },
      ],
    })

    renderAt('/pipelines')

    expect(screen.getByRole('heading', { level: 1, name: '流水线' })).toBeInTheDocument()
    const table = getTable('项目列表')
    const demoLink = within(table).getByRole('link', { name: 'Demo' })
    expect(demoLink).toHaveAttribute('href', '/projects/p1')
    expect(within(table).getByRole('link', { name: 'EmptyProject' })).toHaveAttribute(
      'href',
      '/projects/p2',
    )

    const demoRow = demoLink.closest('tr') as HTMLTableRowElement
    expect(within(demoRow).getByText('3 个文件夹 · 2 条流水线')).toBeInTheDocument()
    const emptyRow = within(table).getByRole('link', { name: 'EmptyProject' }).closest('tr') as HTMLTableRowElement
    expect(within(emptyRow).getByText('0 个文件夹 · 0 条流水线')).toBeInTheDocument()

    // 目录层级改由路由承担：根页不能再出现树形展开入口
    expect(screen.queryByRole('button', { name: /展开|收起/ })).not.toBeInTheDocument()
    expect(within(table).queryByText('ci/')).not.toBeInTheDocument()
    expect(within(table).queryByRole('link', { name: 'deploy' })).not.toBeInTheDocument()
  })

  it('项目最近运行取该项目流水线中最新的真实一次运行', () => {
    mockList({
      items: [
        makePipeline({
          id: 'def-old',
          folder: 'ci',
          file: 'ci/old.yaml',
          last_run: { id: 'r1', status: 'success', created_at: '2026-12-16T10:00:00+08:00' },
          last_operator: 'reviewer',
          last_operator_nickname: '审阅员',
        }),
        makePipeline({
          id: 'def-new',
          folder: 'ci',
          file: 'ci/new.yaml',
          last_run: { id: 'r2', status: 'success', created_at: '2026-12-17T09:00:00+08:00' },
          last_operator: 'admin',
          last_operator_nickname: '管理员',
        }),
      ],
    })

    renderAt('/pipelines')
    const row = within(getTable('项目列表')).getByRole('link', { name: 'Demo' }).closest('tr') as HTMLTableRowElement
    expect(within(row).getByText('12-17 09:00')).toBeInTheDocument()
    expect(within(row).getByText('管理员')).toBeInTheDocument()
    expect(within(row).getByText('成功')).toBeInTheDocument()
  })

  it('搜索项目名称；无结果时展示无匹配空态并可清除', async () => {
    mockProjects([makeProject('p1', 'Demo'), makeProject('p2', '支付服务')])
    const user = userEvent.setup()
    renderAt('/pipelines')

    const search = screen.getByPlaceholderText('搜索项目名称')
    await user.type(search, '支付')
    expect(await screen.findByRole('link', { name: '支付服务' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Demo' })).not.toBeInTheDocument()

    await user.clear(search)
    await user.type(search, '不存在')
    expect(await screen.findByText('无匹配的项目')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '清除搜索' }))
    expect(search).toHaveValue('')
    expect(await screen.findByRole('link', { name: 'Demo' })).toBeInTheDocument()
  })

  it('没有任何项目时展示注册项目目录引导', () => {
    mockProjects([])
    mockList({ items: [], folders: [] })
    renderAt('/pipelines')

    expect(screen.getByText('还没有项目')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '注册项目目录' })).toBeInTheDocument()
    expect(screen.queryByText('还没有流水线')).not.toBeInTheDocument()
  })

  it('API 返回缺省项目（project_id 为空）时用 _default 路由进入', () => {
    mockProjects([])
    mockList({
      items: [
        makePipeline({ id: 'def-d', project_id: null, project_name: null, name: 'legacy' }),
      ],
    })
    renderAt('/pipelines')

    const table = getTable('项目列表')
    expect(within(table).getByRole('link', { name: '默认项目' })).toHaveAttribute(
      'href',
      '/projects/_default',
    )
  })
})

describe('项目目录 /pipelines/:projectId', () => {
  it('只显示项目根级的直接子文件夹，链接指向多级文件夹路由', () => {
    mockList({
      items: [
        makePipeline({ id: 'def-a', folder: 'ci', file: 'ci/a.yaml', name: 'CI A' }),
        makePipeline({ id: 'def-b', folder: 'ci/deep', file: 'ci/deep/b.yaml', name: 'CI B' }),
        makePipeline({ id: 'def-root', folder: '', file: 'root.yaml', name: 'Root Pipeline' }),
      ],
      folders: [{ project_id: 'p1', project_name: 'Demo', folder: 'empty' }],
    })

    renderAt('/projects/p1')

    expect(screen.getByRole('heading', { level: 1, name: 'Demo' })).toBeInTheDocument()
    const table = getTable('流水线目录')
    expect(within(table).getByRole('link', { name: 'ci/' })).toHaveAttribute(
      'href',
      '/projects/p1/folders/ci',
    )
    expect(within(table).getByRole('link', { name: 'empty/' })).toHaveAttribute(
      'href',
      '/projects/p1/folders/empty',
    )
    expect(within(table).getByRole('link', { name: 'Root Pipeline' })).toHaveAttribute(
      'href',
      '/projects/p1/pipelines/def-root',
    )

    const ciRow = getRow('ci/')
    expect(within(ciRow).getByText('1 个文件夹 · 1 条流水线')).toBeInTheDocument()
    // 深层文件夹与其中的流水线不应越过层级直接出现在项目根页
    expect(within(table).queryByRole('link', { name: 'deep/' })).not.toBeInTheDocument()
    expect(within(table).queryByRole('link', { name: 'CI B' })).not.toBeInTheDocument()
  })

  it('面包屑显示 流水线 / 项目，当前项目为链接', () => {
    renderAt('/projects/p1')
    const nav = screen.getByRole('navigation', { name: '目录路径' })
    expect(within(nav).getByRole('link', { name: '流水线' })).toHaveAttribute('href', '/pipelines')
    expect(within(nav).getByRole('link', { name: 'Demo' })).toHaveAttribute(
      'href',
      '/projects/p1',
    )
    expect(within(nav).getByRole('link', { name: 'Demo' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('点击项目面包屑跳转到项目目录，而不是打开下拉', async () => {
    mockProjects([makeProject('p1', 'Demo'), makeProject('p2', 'OtherProject')])
    mockList({
      items: [makePipeline({ id: 'def-ci', folder: 'ci', file: 'ci/a.yaml' })],
    })
    const user = userEvent.setup()
    renderAt('/projects/p1/folders/ci')

    const nav = screen.getByRole('navigation', { name: '目录路径' })
    await user.click(within(nav).getByRole('link', { name: 'Demo' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Demo' })).toBeInTheDocument()
    expect(screen.queryByTestId('popover-content')).not.toBeInTheDocument()
  })

  it('悬浮项目面包屑才显示下拉，可从下拉快速切换到其他项目', async () => {
    mockProjects([makeProject('p1', 'Demo'), makeProject('p2', 'OtherProject')])
    const user = userEvent.setup()
    renderAt('/projects/p1')

    const nav = screen.getByRole('navigation', { name: '目录路径' })
    fireEvent.mouseEnter(within(nav).getByRole('link', { name: 'Demo' }))
    const otherOption = await screen.findByTestId('popover-option-p2')
    expect(otherOption).toHaveTextContent('OtherProject')
    await user.click(otherOption)

    expect(
      await screen.findByRole('heading', { level: 1, name: 'OtherProject' }),
    ).toBeInTheDocument()
  })

  it('空项目展示新建流水线/文件夹引导', () => {
    renderAt('/projects/p1')
    expect(screen.getByText('这个项目还没有流水线')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /新建流水线/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建文件夹' })).toBeInTheDocument()
  })

  it('不存在的项目展示明确空态与返回项目列表入口', () => {
    renderAt('/projects/no-such-project')
    expect(screen.getByRole('heading', { level: 1, name: 'no-such-project' })).toBeInTheDocument()
    expect(screen.getByText('项目不存在')).toBeInTheDocument()
    expect(screen.getByText('未找到该项目，可能已被移除或尚未注册。')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回项目列表' })).toHaveAttribute('href', '/pipelines')
  })

  it('只有项目注册信息、没有任何流水线时也能进入项目页', () => {
    renderAt('/projects/p1')
    expect(screen.getByRole('heading', { level: 1, name: 'Demo' })).toBeInTheDocument()
    expect(screen.queryByText('项目不存在')).not.toBeInTheDocument()
  })
})

describe('文件夹目录 /pipelines/:projectId/folder/*', () => {
  const nestedItems = [
    makePipeline({ id: 'def-ci1', name: 'A', folder: 'ci', file: 'ci/a.yaml' }),
    makePipeline({ id: 'def-ci2', name: 'B', folder: 'ci/deep', file: 'ci/deep/b.yaml' }),
  ]

  it('只显示当前层的直接子文件夹与流水线，深层内容需继续进入', () => {
    mockList({
      items: nestedItems,
      folders: [{ project_id: 'p1', project_name: 'Demo', folder: 'ci/deep' }],
    })
    renderAt('/projects/p1/folders/ci')

    expect(screen.getByRole('heading', { level: 1, name: 'ci' })).toBeInTheDocument()
    const table = getTable('流水线目录')
    expect(within(table).getByRole('link', { name: 'deep/' })).toHaveAttribute(
      'href',
      '/projects/p1/folders/ci/deep',
    )
    expect(within(table).getByRole('link', { name: 'A' })).toHaveAttribute(
      'href',
      '/projects/p1/pipelines/def-ci1',
    )
    expect(within(table).queryByRole('link', { name: 'B' })).not.toBeInTheDocument()
  })

  it('面包屑逐级显示文件夹链接，深层路径可直达并刷新', () => {
    mockList({ items: nestedItems })
    renderAt('/projects/p1/folders/ci/deep')

    expect(screen.getByRole('heading', { level: 1, name: 'deep' })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: '目录路径' })
    expect(within(nav).getByRole('link', { name: '流水线' })).toHaveAttribute('href', '/pipelines')
    expect(within(nav).getByRole('link', { name: 'Demo' })).toHaveAttribute(
      'href',
      '/projects/p1',
    )
    expect(within(nav).getByRole('link', { name: 'ci' })).toHaveAttribute(
      'href',
      '/projects/p1/folders/ci',
    )
    expect(within(nav).getByRole('link', { name: 'deep' })).toHaveAttribute(
      'href',
      '/projects/p1/folders/ci/deep',
    )
    expect(within(nav).getByRole('link', { name: 'deep' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(getTable('流水线目录')).getByRole('link', { name: 'B' })).toHaveAttribute(
      'href',
      '/projects/p1/pipelines/def-ci2',
    )
  })

  it('点击文件夹面包屑跳转到对应文件夹，不打开下拉', async () => {
    mockList({ items: nestedItems })
    const user = userEvent.setup()
    renderAt('/projects/p1/folders/ci/deep')

    const nav = screen.getByRole('navigation', { name: '目录路径' })
    await user.click(within(nav).getByRole('link', { name: 'ci' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'ci' })).toBeInTheDocument()
    expect(screen.queryByTestId('popover-content')).not.toBeInTheDocument()
  })

  it('悬浮文件夹面包屑才显示同级下拉，选择后快速切换', async () => {
    mockList({
      items: [
        ...nestedItems,
        makePipeline({ id: 'def-rel', name: 'C', folder: 'release', file: 'release/c.yaml' }),
      ],
    })
    const user = userEvent.setup()
    renderAt('/projects/p1/folders/ci')

    const nav = screen.getByRole('navigation', { name: '目录路径' })
    fireEvent.mouseEnter(within(nav).getByRole('link', { name: 'ci' }))
    const releaseOption = await screen.findByTestId('popover-option-release')
    expect(releaseOption).toHaveTextContent('release/')
    expect(screen.getByTestId('popover-option-ci')).toBeInTheDocument()
    await user.click(releaseOption)

    expect(await screen.findByRole('heading', { level: 1, name: 'release' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'C' })).toBeInTheDocument()
  })

  it('URL 中的中文与空格文件夹路径可正确解码并显示', () => {
    const folder = '发布 目录/生产'
    mockList({
      items: [
        makePipeline({ id: 'def-zh', name: '发布流水线', folder, file: `${folder}/app.yaml` }),
      ],
    })
    const encoded = folder.split('/').map(encodeURIComponent).join('/')
    renderAt(`/projects/p1/folders/${encoded}`)

    expect(screen.getByRole('heading', { level: 1, name: '生产' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '发布流水线' })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: '目录路径' })
    expect(within(nav).getByRole('link', { name: '发布 目录' })).toHaveAttribute(
      'href',
      `/projects/p1/folders/${encodeURIComponent('发布 目录')}`,
    )
    expect(within(nav).getByRole('link', { name: '生产' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('空文件夹与不存在的文件夹展示可恢复空态', () => {
    mockList({
      folders: [{ project_id: 'p1', project_name: 'Demo', folder: 'empty' }],
    })
    const { unmount } = renderAt('/projects/p1/folders/empty')
    expect(screen.getByText('文件夹是空的')).toBeInTheDocument()
    unmount()

    renderAt('/projects/p1/folders/missing')
    expect(screen.getByRole('heading', { level: 1, name: 'missing' })).toBeInTheDocument()
    expect(screen.getByText('文件夹不存在')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回项目根目录' })).toHaveAttribute(
      'href',
      '/projects/p1',
    )
  })

  it('搜索只过滤当前层，进入子文件夹后自动清空搜索词', async () => {
    mockList({ items: nestedItems })
    const user = userEvent.setup()
    renderAt('/projects/p1')

    const search = screen.getByPlaceholderText('搜索文件夹或流水线')
    await user.type(search, 'ci')
    expect(screen.getByRole('link', { name: 'ci/' })).toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: 'ci/' }))
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: 'ci' })).toBeInTheDocument(),
    )
    expect(search).toHaveValue('')
    expect(screen.getByRole('link', { name: 'A' })).toBeInTheDocument()
  })

  it('当前层搜索无结果时给出作用域提示并可清除', async () => {
    mockList({ items: nestedItems })
    const user = userEvent.setup()
    renderAt('/projects/p1')

    await user.type(screen.getByPlaceholderText('搜索文件夹或流水线'), 'deep/b.yaml')
    // deep/b.yaml 属于更深层级，在项目根层不应命中
    expect(await screen.findByText('无匹配的文件夹或流水线')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '清除搜索' }))
    expect(await screen.findByRole('link', { name: 'ci/' })).toBeInTheDocument()
  })
})

describe('行内容与操作', () => {
  it('流水线行展示最近运行时间、状态、操作人；非法 YAML 走文件路由并保留校验提示', async () => {
    mockList({
      items: [
        makePipeline({
          id: 'def-ok',
          name: 'ok-pipe',
          file: 'ok.yaml',
          last_run: { id: 'r1', status: 'success', created_at: '2026-12-17T09:00:00+08:00' },
          last_operator: 'alice',
          last_operator_nickname: '爱丽丝',
        }),
        makePipeline({
          id: '',
          name: 'bad-one',
          file: 'bad-one.yaml',
          valid: false,
          validation_error: { message: 'YAML 解析错误', path: 'tasks[0]', line: 3, column: 5 },
        }),
      ],
    })
    const user = userEvent.setup()
    renderAt('/projects/p1')

    const okRow = getRow('ok-pipe')
    expect(within(okRow).getByText('12-17 09:00')).toBeInTheDocument()
    expect(within(okRow).getByText('成功')).toBeInTheDocument()
    expect(within(okRow).getByText('爱丽丝')).toBeInTheDocument()

    const invalidLink = screen.getByRole('link', { name: 'bad-one' })
    expect(invalidLink).toHaveAttribute('href', '/projects/p1/files/bad-one.yaml')
    const warning = screen.getByRole('button', { name: 'YAML 校验失败' })
    await user.hover(warning)
    expect(await screen.findByText(/YAML 解析错误/)).toBeInTheDocument()
    expect(screen.getByText(/行 3/)).toBeInTheDocument()
    expect(screen.getByText(/tasks\[0\]/)).toBeInTheDocument()
  })

  it('行内「触发运行」传递 definition id 与项目 id', async () => {
    mockList({
      items: [makePipeline({ id: 'def-9', project_id: 'p1', folder: 'ci', file: 'ci/demo.yaml' })],
    })
    const user = userEvent.setup()
    renderAt('/projects/p1/folders/ci')

    await user.click(screen.getByRole('button', { name: '触发运行' }))
    expect(screen.getByTestId('trigger-modal')).toHaveTextContent('trigger:def-9:p1')
  })

  it('文件夹重命名传入文件夹路径；删除流水线确认后调用接口', async () => {
    mockList({
      items: [
        makePipeline({ id: 'def-1', name: 'deploy-prod', folder: 'deploy', file: 'deploy/prod.yaml' }),
      ],
    })
    const user = userEvent.setup()
    const projectPage = renderAt('/projects/p1')

    const folderRow = getRow('deploy/')
    await user.click(within(folderRow).getByRole('button', { name: '更多操作' }))
    await user.click(await screen.findByRole('menuitem', { name: /重命名/ }))
    expect(screen.getByTestId('rename-modal')).toHaveTextContent('rename:folder:p1:deploy')
    projectPage.unmount()

    renderAt('/projects/p1/folders/deploy')
    expect(await screen.findByRole('link', { name: 'deploy-prod' })).toBeInTheDocument()
    const pipelineRow = getRow('deploy-prod')
    await user.click(within(pipelineRow).getByRole('button', { name: '更多操作' }))
    await user.click(await screen.findByRole('menuitem', { name: /删除/ }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/确定删除「deploy-prod」\(deploy\/prod\.yaml\)/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '删除' }))
    await waitFor(() =>
      expect(mocks.deletePipeline).toHaveBeenCalledWith({
        projectId: 'p1',
        file: 'deploy/prod.yaml',
      }),
    )
  })

  it('删除只含子文件夹的文件夹也按非空递归删除，避免后端 409', async () => {
    mockList({
      folders: [{ project_id: 'p1', project_name: 'Demo', folder: 'parent/child' }],
    })
    const user = userEvent.setup()
    renderAt('/projects/p1')

    const folderRow = getRow('parent/')
    await user.click(within(folderRow).getByRole('button', { name: '更多操作' }))
    await user.click(await screen.findByRole('menuitem', { name: /删除/ }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/包含 1 个子文件夹/)).toBeInTheDocument()
    expect(within(dialog).queryByText(/条流水线/)).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '删除' }))
    await waitFor(() =>
      expect(mocks.deleteFolder).toHaveBeenCalledWith({
        projectId: 'p1',
        folder: 'parent',
        recursive: true,
      }),
    )
  })

  it('删除空文件夹使用 recursive=false，并提示为空文件夹', async () => {
    mockList({ folders: [{ project_id: 'p1', project_name: 'Demo', folder: 'empty' }] })
    const user = userEvent.setup()
    renderAt('/projects/p1')

    await user.click(within(getRow('empty/')).getByRole('button', { name: '更多操作' }))
    await user.click(await screen.findByRole('menuitem', { name: /删除/ }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('确定删除空文件夹「empty」？')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '删除' }))
    await waitFor(() =>
      expect(mocks.deleteFolder).toHaveBeenCalledWith({
        projectId: 'p1',
        folder: 'empty',
        recursive: false,
      }),
    )
  })

  it('文件夹页的新建弹窗携带当前项目与文件夹默认值', async () => {
    mockList({
      items: [
        makePipeline({ id: 'def-1', folder: 'ci', file: 'ci/a.yaml' }),
      ],
    })
    const user = userEvent.setup()
    renderAt('/projects/p1/folders/ci')

    await user.click(screen.getByRole('button', { name: '新建' }))
    await user.click(await screen.findByRole('menuitem', { name: /新建流水线/ }))
    expect(screen.getByTestId('create-pipeline-modal')).toHaveTextContent('pipeline:p1:ci')

    await user.click(screen.getByRole('button', { name: '新建' }))
    await user.click(await screen.findByRole('menuitem', { name: /新建文件夹/ }))
    expect(screen.getByTestId('create-folder-modal')).toHaveTextContent('folder:p1')
  })

  it('工具栏可打开注册项目与根页新建弹窗（无默认项目）', async () => {
    const user = userEvent.setup()
    renderAt('/pipelines')

    await user.click(screen.getByRole('button', { name: '新建' }))
    await user.click(await screen.findByRole('menuitem', { name: /新建流水线/ }))
    expect(screen.getByTestId('create-pipeline-modal')).toHaveTextContent('pipeline:none:none')

    await user.click(screen.getByRole('button', { name: '新建' }))
    await user.click(await screen.findByRole('menuitem', { name: /注册项目目录/ }))
    expect(screen.getByTestId('register-project-modal')).toBeInTheDocument()
  })
})
