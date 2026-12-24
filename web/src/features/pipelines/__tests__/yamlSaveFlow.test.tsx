import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderWithProviders, screen, fireEvent, waitFor, act, cleanup } from '@/test/render'
import { QueryClient } from '@tanstack/react-query'
import { Routes, Route, Link } from 'react-router-dom'
import { toast } from 'sonner'
import { EditorView } from '@codemirror/view'
import { load as parseYamlText } from 'js-yaml'
import { forwardRef, useImperativeHandle } from 'react'
import type { ReactNode } from 'react'
import type { PipelineDetail } from '@/types'

/**
 * v7 (2026-08): 「前端编辑 YAML → 保存到后端」全链路加固测试。
 *
 * 覆盖矩阵（不只 happy path）：
 *   by-id  : 编辑→保存成功 / 保存失败 / Ctrl+S / refetch 不覆盖草稿
 *   by-file: 自动加载 raw_content→保存 / 放弃并关闭 / 空文件保存
 *   时序   : debounce(300ms) 与保存竞态（最后输入是否落盘）
 *   路由   : 编辑器开着草稿时切换流水线（是否串稿）
 *   离页   : dirty 草稿的 beforeunload 守卫
 *   保存后 : 重新打开是否保留用户注释/格式
 *
 * 本文件 mock 的是网络层（@/api/client），因此 @/api/pipelines 的真实
 * React Query hooks 会参与执行，能捕获「缓存失效 / 请求体 / 请求地址」类缺陷。
 * 编辑器使用真实 CodeMirror（通过 EditorView.findFromDOM 注入文档变更），
 * 因此能捕获 debounce 与保存的时序缺陷。
 *
 * v7 修复前这些 [P1]/[P2] 用例全部为 RED，对应缺陷：
 *   P1 debounce 窗口内保存丢最后输入；P1 切换流水线串稿；P2 文件模式放弃不还原；
 *   P2 空内容保存静默无响应；P2 重开吞注释；P2 保存中可重复提交；
 *   P2 YAML 草稿无 beforeunload 守卫；P2 by-id 保存不失效列表缓存。
 */

const mockGet = vi.fn()
const mockPut = vi.fn()

// 2026-12：详情页新增最新执行/活跃 run 查询；本文件测 YAML 保存链路，隔离运行接口
vi.mock('@/api/runs', () => ({
  useLatestRun: () => ({ data: { items: [], total: 0 }, isLoading: false }),
  useActiveRun: () => ({ data: { items: [], total: 0 }, isLoading: false }),
  useRun: () => ({ data: undefined, isLoading: false }),
}))

vi.mock('@/api/client', () => ({
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    put: (...args: unknown[]) => mockPut(...args),
  },
  // useIsAdmin → @/api/auth 会引用这些命名导出
  getToken: () => 'test-token',
  setToken: vi.fn(),
  clearToken: vi.fn(),
  TOKEN_KEY: 'taskpps_token',
}))

// 变量悬浮数据源与权限判断不属于保存链路，用空数据隔离
vi.mock('@/hooks/useIsAdmin', () => ({ useIsAdmin: () => false }))
vi.mock('@/api/agents', () => ({ useAgentsWithConfig: () => ({ data: [] }) }))
vi.mock('@/api/credentials', () => ({ useCredentials: () => ({ data: [] }) }))

// 只 mock 重渲染成本高的展示型子组件，保留真实 YamlEditor 与真实 API hooks
vi.mock('@/features/pipelines/workflow/WorkflowEditor', () => ({
  default: forwardRef((_props: Record<string, unknown>, ref) => {
    // v15 (2026-12-21): 统一编辑模式保存成功会调用 markClean，桩补全 ref 面
    useImperativeHandle(ref, () => ({
      deleteNode: () => {},
      updateNode: () => {},
      markClean: () => {},
      isDirty: false,
    }))
    return <div data-testid="workflow-editor" />
  }),
  WorkflowEditorRef: null,
}))
vi.mock('@/features/pipelines/workflow/NodePalette', () => ({ default: () => null }))
vi.mock('@/features/pipelines/workflow/PropertyPanel', () => ({ default: () => null }))
vi.mock('@/components/PipelineBreadcrumb', () => ({ default: () => <div /> }))
vi.mock('@/components/TriggerRunModal', () => ({ default: () => <div /> }))
vi.mock('@/features/pipelines/HelpPanel', () => ({ HelpPanel: () => <div /> }))

const PipelineDetailPage = (await import('@/features/pipelines/PipelineDetailPage')).default

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T

const PIPELINE_A: PipelineDetail = {
  name: 'pipe-a',
  tasks: [{ name: 'task-a', command: 'echo a', env: {}, retry: 0, depends_on: [] }],
}
const PIPELINE_B: PipelineDetail = {
  name: 'pipe-b',
  tasks: [{ name: 'task-b', command: 'echo b', env: {}, retry: 0, depends_on: [] }],
}

const FILE_BROKEN = {
  name: 'broken',
  file: 'broken.yaml',
  raw_content: 'name: broken\n  bad_indent: yes\n',
}
const FILE_EMPTY = { name: 'empty', file: 'empty.yaml', raw_content: '' }

// 有状态的服务端替身：PUT 保存后，后续 GET 返回保存后的内容。
// 这样「保存→refetch→重开编辑器」的用例才符合真实后端行为，
// 而不是永远返回静态旧数据（假绿）。
let serverPipelines: Record<string, PipelineDetail>
let serverFiles: Record<string, typeof FILE_BROKEN>

function installDefaultApiMocks() {
  serverPipelines = { 'def-A': clone(PIPELINE_A), 'def-B': clone(PIPELINE_B) }
  serverFiles = { 'broken.yaml': clone(FILE_BROKEN), 'empty.yaml': clone(FILE_EMPTY) }

  mockGet.mockImplementation((url: string, config?: { params?: { file?: string } }) => {
    if (url.startsWith('/api/pipelines/by-id/')) {
      const id = decodeURIComponent(url.split('/').pop()!)
      const found = serverPipelines[id]
      if (!found) return Promise.reject(new Error(`unknown definition: ${id}`))
      return Promise.resolve({ data: clone(found) })
    }
    if (url === '/api/pipelines/by-file/proj-1') {
      const file = config?.params?.file ?? ''
      const found = serverFiles[file]
      if (!found) return Promise.reject(new Error(`unknown file: ${file}`))
      return Promise.resolve({ data: clone(found) })
    }
    // v12 (2026-12): 详情页标题元信息读取列表缓存（真实 hook 不打桩）；返回与服务器替身一致的空列表
    if (url === '/api/pipelines/') {
      return Promise.resolve({ data: { items: [], folders: [] } })
    }
    return Promise.reject(new Error(`unexpected GET ${url}`))
  })

  mockPut.mockImplementation((url: string, body: { content: string; file?: string }) => {
    if (url.startsWith('/api/pipelines/by-id/')) {
      const id = decodeURIComponent(url.split('/').pop()!)
      const parsed = parseYamlText(body.content)
      if (!parsed || typeof parsed !== 'object') {
        return Promise.reject(new Error('Invalid YAML'))
      }
      // v15 (2026-12-21): 真实后端 by-id 会返回磁盘原文 raw_content（pipelines.py 同步 definition.raw_content），
      // 服务端替身同步保留 raw_content，否则“保存后保留注释”用例会偏离真实行为。
      serverPipelines[id] = { ...(parsed as PipelineDetail), raw_content: body.content }
      return Promise.resolve({ data: { status: 'ok' } })
    }
    if (url === '/api/pipelines/by-file/proj-1' && body.file) {
      serverFiles[body.file] = { ...serverFiles[body.file], raw_content: body.content }
      return Promise.resolve({ data: { status: 'ok' } })
    }
    return Promise.reject(new Error(`unexpected PUT ${url}`))
  })
}

function renderPage(options: { entry?: string; extra?: ReactNode } = {}) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0, gcTime: Infinity },
      mutations: { retry: false },
    },
  })
  // v8 (2026-12): 统一走 renderWithProviders；保留自定义 QueryClient 以验证 refetch 时序
  const result = renderWithProviders(
    <>
      <Routes>
        <Route path="/pipelines/:projectId/_file_/*" element={<PipelineDetailPage />} />
        <Route path="/pipelines/:projectId/:definitionId" element={<PipelineDetailPage />} />
      </Routes>
      {options.extra}
    </>,
    { route: options.entry ?? '/pipelines/proj-1/def-A', queryClient: qc },
  )
  return { qc, ...result }
}

const editorEl = () => document.querySelector('.cm-content') as HTMLElement | null

async function openEditor() {
  // v17 (2026-12-21，用户反馈「N8N 不需要专门的编辑模式」): 正常流水线打开页面即直接并排编辑，
  // 无需点击「编辑模式」；只有在文件模式关闭 YAML 面板后重开时才点击编辑器开关按钮。
  if (!editorEl()) {
    const fileYamlBtn = screen.queryByRole('button', { name: /^YAML 编辑器$/ })
    if (fileYamlBtn) fireEvent.click(fileYamlBtn)
  }
  await waitFor(() => expect(editorEl()).toBeTruthy())
}

/** 通过 CodeMirror 的 EditorView 注入文档变更，等价于用户敲键盘产生的 transaction */
function typeInEditor(text: string) {
  const el = editorEl()
  if (!el) throw new Error('YAML 编辑器未挂载')
  const view = EditorView.findFromDOM(el)
  if (!view) throw new Error('CodeMirror EditorView 未找到')
  act(() => {
    view.dispatch({ changes: { from: view.state.doc.length, insert: text } })
  })
}

/** 等待 onChange 的 300ms debounce 落定 */
async function flushDebounce() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 350))
  })
}

// 按钮可访问名包含图标 aria-label（如 "save 保存"），用正则匹配
const clickSave = () => fireEvent.click(screen.getByRole('button', { name: /保存/ }))
const clickCloseEditor = () => fireEvent.click(screen.getByRole('button', { name: /关闭编辑器/ }))
/** v17 (2026-12-21): 直接编辑下 YAML 面板折叠/展开（正常模式）；不是退出编辑，不丢草稿 */
const hideYamlPanel = () => fireEvent.click(screen.getByRole('button', { name: /隐藏 YAML/ }))
const showYamlPanel = () => fireEvent.click(screen.getByRole('button', { name: /^YAML 编辑器$/ }))

describe('YAML 编辑→保存后端（全链路）', () => {
  let successSpy: ReturnType<typeof vi.spyOn>
  let errorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    installDefaultApiMocks()
    // v8 (2026-12): AntD message → sonner toast，保持对成功/失败提示文案的断言
    successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '')
    errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    cleanup()
  })

  // ---------------------------------------------------------------- by-id

  it('[happy] by-id：编辑后保存 → PUT 到当前 definition，请求体为最新内容，成功后 dirty 清零', async () => {
    renderPage()
    await openEditor()
    expect(editorEl()!.textContent).toContain('pipe-a')

    typeInEditor('\n# note-1\n')
    await flushDebounce()
    clickSave()

    await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1))
    expect(mockPut.mock.calls[0][0]).toBe('/api/pipelines/by-id/def-A')
    expect(mockPut.mock.calls[0][1]).toEqual({ content: expect.stringContaining('# note-1') })
    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('已保存'))

    // dirty 已清零：不再显示未保存，保存按钮回到禁用；折叠 YAML 面板不弹确认
    await waitFor(() => expect(screen.queryByText('未保存')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^保存$/ })).toBeDisabled()
    hideYamlPanel()
    await waitFor(() => expect(editorEl()).toBeNull())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    showYamlPanel()
    await waitFor(() => expect(editorEl()).toBeTruthy())
  })

  it('[happy] by-id：保存失败显示后端 detail，草稿保留（关闭仍需确认）', async () => {
    mockPut.mockRejectedValueOnce(new Error('Invalid YAML: mapping values are not allowed here'))
    renderPage()
    await openEditor()
    typeInEditor('\n# note-2\n')
    await flushDebounce()
    clickSave()

    await waitFor(() =>
      expect(errorSpy).toHaveBeenCalledWith(
        '保存失败: Invalid YAML: mapping values are not allowed here',
      ),
    )

    // v17: 没有退出编辑模式；保存失败时草稿仍保留，折叠/展开 YAML 面板不会丢弃或弹确认
    expect(screen.getByText('未保存')).toBeInTheDocument()
    hideYamlPanel()
    await waitFor(() => expect(editorEl()).toBeNull())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    showYamlPanel()
    await waitFor(() => expect(editorEl()).toBeTruthy())
    expect(editorEl()!.textContent).toContain('# note-2')
  })

  it('[happy] by-id：Ctrl+S 保存最新内容', async () => {
    renderPage()
    await openEditor()
    typeInEditor('\n# via-ctrl-s\n')
    await flushDebounce()

    fireEvent.keyDown(editorEl()!, { key: 's', code: 'KeyS', ctrlKey: true })

    await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1))
    expect(mockPut.mock.calls[0][1].content).toContain('# via-ctrl-s')
  })

  it('[happy] by-id：外部 refetch 时不覆盖 dirty 草稿', async () => {
    const { qc } = renderPage()
    await openEditor()
    typeInEditor('\n# draft-kept\n')
    await flushDebounce()

    await act(async () => {
      await qc.invalidateQueries({ queryKey: ['pipeline', 'def-A'] })
    })

    expect(editorEl()!.textContent).toContain('# draft-kept')
  })

  // ---------------------------------------------------- P1：debounce 时序

  it('[P1] debounce 窗口内点保存：请求体必须包含刚敲入的内容', async () => {
    renderPage()
    await openEditor()

    // 模拟「快速输入后立刻按保存」：不等待 300ms debounce
    typeInEditor('\n# fast-typing\n')
    clickSave()

    await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1))
    expect(mockPut.mock.calls[0][1].content).toContain('# fast-typing')
  })

  it('[P1] debounce 窗口内 Ctrl+S：请求体必须包含刚敲入的内容', async () => {
    renderPage()
    await openEditor()

    typeInEditor('\n# ctrl-s-race\n')
    fireEvent.keyDown(editorEl()!, { key: 's', code: 'KeyS', ctrlKey: true })

    await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1))
    expect(mockPut.mock.calls[0][1].content).toContain('# ctrl-s-race')
  })

  // -------------------------------------------------- P1：跨流水线串稿

  it('[P1] 草稿状态下切换流水线：编辑器必须切到新流水线，保存不得把 A 内容写入 B', async () => {
    renderPage({ extra: <Link to="/pipelines/proj-1/def-B">switch-to-b</Link> })
    await openEditor()
    expect(editorEl()!.textContent).toContain('pipe-a')

    typeInEditor('\n# from-pipe-a\n')
    await flushDebounce()

    fireEvent.click(screen.getByText('switch-to-b'))
    // v2 (2026-12-23): 未保存草稿的 SPA 链接跳转现在会先弹确认（swarm C11 修复）
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '放弃并离开' }))
    await waitFor(() =>
      expect(mockGet).toHaveBeenCalledWith('/api/pipelines/by-id/def-B', expect.anything()),
    )

    // v17: 路由切换后仍直接编辑（无编辑模式按钮）；YAML 编辑器应显示 B 的磁盘原文，
    // 不得残留 A 的草稿，否则保存会把 A 内容写入 B。
    await waitFor(() => expect(editorEl()!.textContent).toContain('pipe-b'))
    expect(screen.queryByRole('button', { name: /编辑模式/ })).not.toBeInTheDocument()
    expect(editorEl()!.textContent).not.toContain('from-pipe-a')

    // 保存必须写向 B 且内容为 B，而不是把 A 的内容写入 B
    typeInEditor('\n# save-on-b\n')
    await flushDebounce()
    clickSave()
    await waitFor(() => expect(mockPut).toHaveBeenCalled())
    expect(mockPut.mock.calls[0][0]).toBe('/api/pipelines/by-id/def-B')
    expect(mockPut.mock.calls[0][1].content).toContain('pipe-b')
    expect(mockPut.mock.calls[0][1].content).not.toContain('from-pipe-a')
  })

  // ------------------------------------------------------------ by-file

  it('[happy] by-file：自动加载 raw_content，编辑后保存 PUT 到 by-file（携带 file 路径）', async () => {
    renderPage({ entry: '/pipelines/proj-1/_file_/broken.yaml' })
    await waitFor(() => expect(editorEl()!.textContent).toContain('bad_indent'))

    typeInEditor('\n# fix-attempt\n')
    await flushDebounce()
    clickSave()

    await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1))
    expect(mockPut.mock.calls[0][0]).toBe('/api/pipelines/by-file/proj-1')
    expect(mockPut.mock.calls[0][1]).toEqual({
      file: 'broken.yaml',
      content: expect.stringContaining('# fix-attempt'),
    })
    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('已保存'))
  })

  it('[P2] by-file：「放弃并关闭」必须还原磁盘原文', async () => {
    renderPage({ entry: '/pipelines/proj-1/_file_/broken.yaml' })
    await waitFor(() => expect(editorEl()!.textContent).toContain('bad_indent'))

    typeInEditor('\n# discard-me\n')
    await flushDebounce()

    clickCloseEditor()
    await waitFor(() =>
      expect(screen.getByText(/关闭编辑器将丢失未保存的内容/)).toBeInTheDocument(),
    )
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /放弃并关闭/ }))
    await waitFor(() => expect(editorEl()).toBeNull())

    await openEditor()
    expect(editorEl()!.textContent).not.toContain('# discard-me')
  })

  it('[P2] by-file：空文件点击保存必须给出明确反馈', async () => {
    renderPage({ entry: '/pipelines/proj-1/_file_/empty.yaml' })
    await waitFor(() => expect(editorEl()).toBeTruthy())

    clickSave()

    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('YAML 内容为空，无法保存'))
    expect(mockPut).not.toHaveBeenCalled()
  })

  // ---------------------------------------------------- P2：保存后状态

  it('[P1] 打开编辑器必须展示磁盘原文（注释/格式不丢）', async () => {
    const raw =
      'name: pipe-a\n' +
      '# 关键注释：这段不能丢\n' +
      'tasks:\n' +
      '  - name: task-a\n' +
      '    command: echo a\n'
    const defaultGet = mockGet.getMockImplementation()!
    mockGet.mockImplementation((url: string, config?: { params?: { file?: string } }) => {
      if (url === '/api/pipelines/by-id/def-A') {
        return Promise.resolve({ data: { ...clone(PIPELINE_A), raw_content: raw } })
      }
      return defaultGet(url, config)
    })

    renderPage()
    await openEditor()

    expect(editorEl()!.textContent).toContain('# 关键注释：这段不能丢')
  })

  it('[P2] 保存成功后重新打开编辑器必须保留用户注释', async () => {
    renderPage()
    await openEditor()

    // 同时改结构和注释：服务端解析后 pipeline 内容变化，refetch 会拿到新数据源
    typeInEditor('\n  - name: task-new\n    command: echo new\n# keep-this-comment\n')
    await flushDebounce()
    clickSave()
    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('已保存'))

    // 等待保存成功后 invalidate 触发的 refetch 完成（mock 每次返回新对象）
    await waitFor(() =>
      expect(
        mockGet.mock.calls.filter((c) => c[0] === '/api/pipelines/by-id/def-A').length,
      ).toBeGreaterThanOrEqual(2),
    )

    // v17: 直接编辑下无需退出编辑模式；保存成功后草稿/磁盘同步完成，折叠再展开 YAML 面板
    // 仍应保留用户注释（服务端保存的 raw_content 与编辑器当前草稿都不丢格式/注释）
    hideYamlPanel()
    await waitFor(() => expect(editorEl()).toBeNull())
    showYamlPanel()
    await waitFor(() => expect(editorEl()).toBeTruthy())
    expect(editorEl()!.textContent).toContain('# keep-this-comment')
  })

  it('[P2] 保存中重复触发（Ctrl+S）不得发送第二次请求', async () => {
    let resolvePut!: (v: unknown) => void
    mockPut.mockImplementationOnce(
      () => new Promise((resolve) => { resolvePut = resolve }),
    )
    renderPage()
    await openEditor()
    typeInEditor('\n# slow-save\n')
    await flushDebounce()

    clickSave()
    await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1))

    // 第一次请求仍在飞行中，再按 Ctrl+S
    fireEvent.keyDown(editorEl()!, { key: 's', code: 'KeyS', ctrlKey: true })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })

    expect(mockPut).toHaveBeenCalledTimes(1)
    resolvePut({ data: { status: 'ok' } })
  })

  // ------------------------------------------------------ P2：离页守卫

  it('[P2] 有未保存 YAML 草稿时关闭/刷新页面必须有 beforeunload 守卫', async () => {
    renderPage()
    await openEditor()
    typeInEditor('\n# unsaved\n')
    await flushDebounce()

    const event = new Event('beforeunload', { cancelable: true })
    const notPrevented = window.dispatchEvent(event)

    expect(notPrevented).toBe(false)
  })
})
