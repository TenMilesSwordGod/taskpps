import { describe, expect, it, vi } from 'vitest'
import { renderWithProviders, screen, userEvent } from '@/test/render'
import { StatusBadge } from '@/components/app/status-badge'
import { EmptyState } from '@/components/app/empty-state'
import { SubmitButton } from '@/components/app/submit-button'
import { ErrorState } from '@/components/app/error-state'
import { PageHeader } from '@/components/app/page-header'
import { PageLoader } from '@/components/app/page-loader'
import { DetailList } from '@/components/app/detail-list'
import { Button } from '@/components/ui/button'

describe('StatusBadge', () => {
  it.each([
    ['pending', '等待中'],
    ['running', '运行中'],
    ['success', '成功'],
    ['failed', '失败'],
    ['cancelled', '已取消'],
    ['partial', '部分完成'],
    ['skipped', '已跳过'],
  ] as const)('以文本展示 %s 状态', (status, label) => {
    renderWithProviders(<StatusBadge status={status} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('失败原因在悬浮时可读，且触发元素可聚焦', async () => {
    const user = userEvent.setup()
    renderWithProviders(<StatusBadge status="failed" error="构建命令退出码 1" />)
    const trigger = screen.getByRole('button', { name: '失败' })
    trigger.focus()
    expect(trigger).toHaveFocus()
    await user.hover(trigger)
    expect(await screen.findByText('构建命令退出码 1')).toBeInTheDocument()
  })

  it('成功状态即使带有历史 error 也不展示失败原因提示', () => {
    renderWithProviders(<StatusBadge status="success" error="SubPipeline 'x' failed: x.t1" />)
    expect(screen.getByText('成功')).toBeInTheDocument()
    // 成功状态不应渲染可聚焦的失败原因触发器
    expect(screen.queryByRole('button', { name: '成功' })).not.toBeInTheDocument()
    expect(screen.queryByText("SubPipeline 'x' failed: x.t1")).not.toBeInTheDocument()
  })
})

describe('EmptyState', () => {
  it('展示标题、描述与操作', () => {
    renderWithProviders(
      <EmptyState
        title="还没有流水线"
        description="创建第一条流水线开始编排。"
        action={<Button>新建流水线</Button>}
      />,
    )
    expect(screen.getByText('还没有流水线')).toBeInTheDocument()
    expect(screen.getByText('创建第一条流水线开始编排。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建流水线' })).toBeInTheDocument()
  })
})

describe('SubmitButton', () => {
  it('pending 时禁用、显示 Spinner 与替代文案', () => {
    renderWithProviders(
      <SubmitButton pending pendingText="保存中…">
        保存
      </SubmitButton>,
    )
    const button = screen.getByRole('button', { name: /保存中/ })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(button.querySelector('[data-slot="spinner"]')).toBeInTheDocument()
  })

  it('空闲时正常点击', async () => {
    const onClick = vi.fn()
    renderWithProviders(
      <SubmitButton type="button" onClick={onClick}>
        保存
      </SubmitButton>,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: '保存' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})

describe('ErrorState / PageLoader / PageHeader', () => {
  it('错误态提供可执行的重试', async () => {
    const onRetry = vi.fn()
    renderWithProviders(<ErrorState description="服务暂不可用" onRetry={onRetry} />)
    expect(screen.getByRole('alert')).toHaveTextContent('加载失败')
    expect(screen.getByText('服务暂不可用')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: /重试/ }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('加载态通过 role=status 暴露', () => {
    renderWithProviders(<PageLoader label="正在加载流水线…" />)
    expect(screen.getByRole('status')).toHaveTextContent('正在加载流水线…')
  })

  it('页面标题使用 h1 并展示操作区', () => {
    renderWithProviders(
      <PageHeader title="运行历史" description="查看全部执行记录" actions={<Button>刷新</Button>} />,
    )
    expect(screen.getByRole('heading', { level: 1, name: '运行历史' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '刷新' })).toBeInTheDocument()
  })
})

describe('DetailList', () => {
  it('使用 dl/dt/dd 语义并支持整行跨度', () => {
    renderWithProviders(
      <DetailList
        columns={2}
        items={[
          { label: '项目', value: 'demo-project' },
          { label: '描述', value: '较长的描述内容', span: 'full' },
        ]}
      />,
    )
    expect(screen.getByText('项目').tagName).toBe('DT')
    expect(screen.getByText('demo-project').tagName).toBe('DD')
    expect(screen.getByText('较长的描述内容').parentElement).toHaveClass('sm:col-span-full')
  })
})
