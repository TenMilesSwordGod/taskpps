import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { renderWithProviders, userEvent } from '@/test/render'
import { OverviewPanel } from '@/features/dashboard/components/OverviewPanel'
import {
  aggregateProjectOverview,
  countVisibleStatuses,
} from '@/features/dashboard/dashboardInsights'
import type { PipelineSummary, ProjectResponse, RunResponse } from '@/types'

/**
 * v11 (2026-12) 仪表盘右侧真实数据面板测试
 * 为什么单独测试纯聚合函数：项目健康度与状态分布都是数字口径，直接断言函数返回可避免
 * 通过 DOM 文本反推；再配少量组件渲染/交互断言，覆盖空态、加载骨架、aria 与筛选按钮。
 * v10 (2026-12-18，Apple × Vercel/Linear 去 AI 感):
 * - 原先两张独立 Card（ProjectOverviewCard / StatusDistributionCard）合并成一张 OverviewPanel，
 *   用一条 hairline 分为「项目概览」「状态分布」两个 section region；
 * - 去掉多色堆叠条 role=img，改为 2 列语义点 + 文字 + 等宽计数清单（li[data-status]）；
 *   测试改为断言清单 aria-label、各状态条目与空/加载/交互，保留真实数据聚合的等价覆盖。
 */
function project(id: string, name: string): ProjectResponse {
  return {
    id,
    name,
    workdir: `/opt/taskpps/projects/${id}`,
    registered_at: '2026-12-16T12:00:00Z',
    last_used_at: null,
  }
}

function pipeline(projectId: string | null, projectName: string | null): PipelineSummary {
  return {
    id: `p-${Math.random().toString(36).slice(2, 7)}`,
    name: 'pipeline',
    file: 'ci/pipeline.yaml',
    folder: '',
    project_id: projectId,
    project_name: projectName,
    task_count: 1,
    subpipeline_count: 0,
    last_run: null,
    success_rate: 0,
    last_operator: null,
    last_operator_nickname: null,
    recent_runs: [],
    valid: true,
    validation_error: null,
  }
}

function run(overrides: Partial<RunResponse> = {}): RunResponse {
  return {
    id: `run-${Math.random().toString(36).slice(2, 7)}`,
    pipeline_name: 'pipeline',
    pipeline_file: 'ci/pipeline.yaml',
    pipeline_id: 'p-1',
    pipeline_version: 'v1',
    project_id: 'proj-a',
    project_name: '项目 A',
    display_name: 'run',
    version_changed: false,
    status: 'success',
    error: null,
    operator: null,
    operator_nickname: null,
    params: {},
    started_at: '2026-07-21T10:00:00Z',
    finished_at: null,
    created_at: '2026-07-21T10:00:00Z',
    duration_ms: 1000,
    tasks: [],
    task_summary: {},
    ...overrides,
  }
}

describe('aggregateProjectOverview', () => {
  it('按项目聚合流水线数、运行数、成败数与任务成功率（success/(total-skipped)）', () => {
    const rows = aggregateProjectOverview(
      [project('proj-a', '项目 A'), project('proj-b', '项目 B')],
      [pipeline('proj-a', '项目 A'), pipeline('proj-a', '项目 A'), pipeline('proj-b', '项目 B')],
      [
        run({ project_id: 'proj-a', status: 'success', task_summary: { success: 2, skipped: 1 } }),
        run({ project_id: 'proj-a', status: 'failed', task_summary: { failed: 1 } }),
        run({ project_id: 'proj-b', status: 'partial', task_summary: { success: 1, failed: 1 } }),
      ],
    )
    expect(rows.map((row) => row.name)).toEqual(['项目 A', '项目 B'])
    expect(rows[0]).toMatchObject({
      pipelineCount: 2,
      runCount: 2,
      successCount: 1,
      failedCount: 1,
      taskRate: 67,
    })
    expect(rows[1]).toMatchObject({
      pipelineCount: 1,
      runCount: 1,
      successCount: 0,
      failedCount: 0,
      taskRate: 50,
    })
  })

  it('无任务数据时为 null（不伪造 0%），并把未归属项目运行单独归行', () => {
    const rows = aggregateProjectOverview(
      [project('proj-a', '项目 A')],
      [],
      [run({ project_id: null, project_name: null, status: 'cancelled', task_summary: {} })],
    )
    expect(rows.find((row) => row.name === '项目 A')?.taskRate).toBeNull()
    expect(rows.find((row) => row.name === '未归属项目')).toMatchObject({
      runCount: 1,
      taskRate: null,
    })
  })
})

describe('countVisibleStatuses', () => {
  it('只保留真实存在（count>0）的状态，按固定顺序返回', () => {
    const entries = countVisibleStatuses([
      run({ status: 'cancelled' }),
      run({ status: 'success' }),
      run({ status: 'success' }),
      run({ status: 'failed' }),
    ])
    expect(entries.map((entry) => [entry.status, entry.label, entry.count])).toEqual([
      ['success', '成功', 2],
      ['failed', '失败', 1],
      ['cancelled', '已取消', 1],
    ])
  })
})

describe('OverviewPanel 项目概览', () => {
  const projects = [project('proj-a', '项目 A'), project('proj-b', '项目 B')]
  const pipelines = [pipeline('proj-a', '项目 A'), pipeline('proj-b', '项目 B')]
  const runs = [
    run({ project_id: 'proj-a', status: 'success', task_summary: { success: 1 } }),
    run({ project_id: 'proj-b', status: 'failed', task_summary: { failed: 1 } }),
  ]

  it('渲染真实聚合并支持点击行回传项目 id（aria-pressed 表示当前筛选）', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const { rerender } = render(
      <OverviewPanel
        projects={projects}
        pipelines={pipelines}
        runs={runs}
        scopedRuns={runs}
        scopeLabel="全部项目"
        selectedProject="all"
        onSelectProject={onSelect}
      />,
    )
    const region = screen.getByRole('region', { name: '项目概览' })
    expect(region).toHaveTextContent('1 流水线 · 1 运行')
    expect(region).toHaveTextContent('成功 1')
    expect(region).toHaveTextContent('失败 1')
    const rowA = screen.getByRole('button', { name: /项目 A/ })
    expect(rowA).toHaveAttribute('aria-pressed', 'false')
    await user.click(rowA)
    expect(onSelect).toHaveBeenLastCalledWith('proj-a')

    // 已选项目再点回传 'all'，与趋势卡项目 Select 的“全部项目”语义一致
    rerender(
      <OverviewPanel
        projects={projects}
        pipelines={pipelines}
        runs={runs}
        scopedRuns={runs}
        scopeLabel="全部项目"
        selectedProject="proj-a"
        onSelectProject={onSelect}
      />,
    )
    expect(screen.getByRole('button', { name: /项目 A/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(screen.getByRole('button', { name: /项目 A/ }))
    expect(onSelect).toHaveBeenLastCalledWith('all')
  })

  it('加载态展示骨架且不泄露旧数字，空项目/空运行显示安静空态', () => {
    const { rerender, container } = render(
      <OverviewPanel
        projects={[]}
        pipelines={[]}
        runs={[]}
        scopedRuns={[]}
        scopeLabel="全部项目"
        selectedProject="all"
        onSelectProject={vi.fn()}
        loading
      />,
    )
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByText('加载中…')).toBeInTheDocument()
    expect(screen.queryByText('成功')).not.toBeInTheDocument()
    rerender(
      <OverviewPanel
        projects={[]}
        pipelines={[]}
        runs={[]}
        scopedRuns={[]}
        scopeLabel="全部项目"
        selectedProject="all"
        onSelectProject={vi.fn()}
      />,
    )
    expect(screen.getByText('暂无项目')).toBeInTheDocument()
    expect(screen.getByText('全部项目 · 0 条运行')).toBeInTheDocument()
    expect(screen.getByText('暂无运行记录')).toBeInTheDocument()
  })
})

describe('OverviewPanel 状态分布', () => {
  const runs = [
    run({ status: 'success' }),
    run({ status: 'success' }),
    run({ status: 'failed' }),
    run({ status: 'partial' }),
  ]

  it('v10: 2 列点+文字+等宽计数清单（无堆叠条/无 role=img），隐藏未发生状态', () => {
    renderWithProviders(
      <OverviewPanel
        projects={[project('proj-a', '项目 A')]}
        pipelines={[pipeline('proj-a', '项目 A')]}
        runs={runs}
        scopedRuns={runs}
        scopeLabel="全部项目"
        selectedProject="all"
        onSelectProject={vi.fn()}
      />,
    )
    const statusRegion = screen.getByRole('region', { name: '状态分布' })
    expect(within(statusRegion).getByText('全部项目 · 4 条运行')).toBeInTheDocument()
    // v10: 不再绘制多色堆叠条；清单用 aria-label 给出完整可读摘要
    expect(within(statusRegion).queryByRole('img')).toBeNull()
    const list = within(statusRegion).getByRole('list', {
      name: '全部项目运行状态分布：成功 2，失败 1，部分完成 1',
    })
    expect(list).toBeInTheDocument()

    expect(statusRegion.querySelector('[data-status="success"]')).toHaveTextContent('成功2')
    expect(statusRegion.querySelector('[data-status="failed"]')).toHaveTextContent('失败1')
    expect(statusRegion.querySelector('[data-status="partial"]')).toHaveTextContent('部分完成1')
    expect(statusRegion.querySelector('[data-status="running"]')).toBeNull()
    expect(statusRegion.querySelector('[data-status="cancelled"]')).toBeNull()
    expect(within(statusRegion).queryByText('已取消')).not.toBeInTheDocument()
    expect(within(statusRegion).queryByText('运行中')).not.toBeInTheDocument()
  })

  it('无运行时显示安静空态；加载态只显示骨架与「加载中…」', () => {
    const { rerender } = renderWithProviders(
      <OverviewPanel
        projects={[project('proj-a', '项目 A')]}
        pipelines={[]}
        runs={[]}
        scopedRuns={[]}
        scopeLabel="全部项目"
        selectedProject="all"
        onSelectProject={vi.fn()}
      />,
    )
    expect(screen.getByText('全部项目 · 0 条运行')).toBeInTheDocument()
    expect(screen.getByText('暂无运行记录')).toBeInTheDocument()
    rerender(
      <OverviewPanel
        projects={[project('proj-a', '项目 A')]}
        pipelines={[]}
        runs={runs}
        scopedRuns={runs}
        scopeLabel="全部项目"
        selectedProject="all"
        onSelectProject={vi.fn()}
        loading
      />,
    )
    expect(screen.getByText('加载中…')).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.queryByText('成功')).not.toBeInTheDocument()
  })
})
