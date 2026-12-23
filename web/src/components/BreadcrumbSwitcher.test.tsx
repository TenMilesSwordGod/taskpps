import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import BreadcrumbSwitcher from './BreadcrumbSwitcher'
import type { BreadcrumbSwitchItem } from './BreadcrumbSwitcher'

/** 构造测试用面包屑项 */
function makeItems(): BreadcrumbSwitchItem[] {
  return [
    { label: '首页', href: '/home' },
    {
      label: '项目A',
      options: [
        { key: 'p1', label: '项目A' },
        { key: 'p2', label: '项目B' },
        { key: 'p3', label: '项目C' },
      ],
      currentKey: 'p1',
      onSwitch: vi.fn(),
      popoverTitle: '切换项目',
    },
    { label: '流水线X' },
  ]
}

describe('<BreadcrumbSwitcher />', () => {
  it('渲染面包屑项标签', () => {
    render(<BreadcrumbSwitcher items={makeItems()} />)
    expect(screen.getByText('首页')).toBeInTheDocument()
    expect(screen.getByText('项目A')).toBeInTheDocument()
    expect(screen.getByText('流水线X')).toBeInTheDocument()
  })

  it('链接项有 href 属性', () => {
    render(<BreadcrumbSwitcher items={makeItems()} />)
    const link = screen.getByText('首页').closest('a')
    expect(link).toHaveAttribute('href', '/home')
  })

  it('同时提供 href 与 onClick 时普通点击走 SPA 回调，修饰键点击保留浏览器跳转', () => {
    const onClick = vi.fn()
    render(<BreadcrumbSwitcher items={[{ label: '目录', href: '/dir', onClick }]} />)
    const link = screen.getByText('目录').closest('a')!
    expect(link).toHaveAttribute('href', '/dir')

    const clickResult = fireEvent.click(link)
    expect(clickResult).toBe(false)
    expect(onClick).toHaveBeenCalledTimes(1)

    onClick.mockClear()
    fireEvent.click(link, { ctrlKey: true })
    expect(onClick).not.toHaveBeenCalled()
  })

  it('悬浮 300ms 后弹出浮窗', async () => {
    render(<BreadcrumbSwitcher items={makeItems()} />)
    const hoverTarget = screen.getByTestId('crumb-hover-项目A')
    fireEvent.mouseEnter(hoverTarget)
    // 悬浮 300ms 后弹出浮窗，等待定时器触发
    await waitFor(() => {
      expect(screen.getByTestId('popover-content')).toBeInTheDocument()
    }, { timeout: 500 })
  })

  it('点击触发项打开浮窗，鼠标移出后保持打开，选择选项后调用切换', async () => {
    const onSwitch = vi.fn()
    render(
      <BreadcrumbSwitcher
        items={[
          {
            label: '项目',
            options: [
              { key: 'a', label: 'Alpha' },
              { key: 'b', label: 'Beta' },
            ],
            currentKey: 'a',
            onSwitch,
          },
        ]}
      />,
    )

    const trigger = screen.getByTestId('crumb-hover-项目')
    fireEvent.click(trigger)
    expect(await screen.findByTestId('popover-content')).toBeInTheDocument()

    // v13: 点击固定打开后，鼠标移出触发项/浮窗不应立即关闭
    fireEvent.mouseLeave(trigger)
    fireEvent.mouseLeave(screen.getByTestId('popover-content'))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    expect(screen.getByTestId('popover-content')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('popover-option-b'))
    expect(onSwitch).toHaveBeenCalledWith('b')
  })

  it('按 Esc 关闭点击打开的浮窗，且不会被残留的悬浮计时重新打开', async () => {
    render(
      <BreadcrumbSwitcher
        items={[
          {
            label: '项目',
            options: [{ key: 'a', label: 'Alpha' }],
            currentKey: 'a',
          },
        ]}
      />,
    )

    const trigger = screen.getByTestId('crumb-hover-项目')
    fireEvent.mouseEnter(trigger)
    fireEvent.click(trigger)
    expect(await screen.findByTestId('popover-content')).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('popover-content')).not.toBeInTheDocument()
    })
    // 等待 mouseEnter 队列里的 300ms 打开计时走完，确认不会重新弹出
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350))
    })
    expect(screen.queryByTestId('popover-content')).not.toBeInTheDocument()
  })

  it('带链接的切换项：点击跳转，悬浮才展开下拉，选择选项走切换', async () => {
    const onClick = vi.fn()
    const onSwitch = vi.fn()
    render(
      <BreadcrumbSwitcher
        items={[
          {
            label: '项目',
            href: '/projects',
            onClick,
            options: [
              { key: 'a', label: 'Alpha' },
              { key: 'b', label: 'Beta' },
            ],
            currentKey: 'a',
            onSwitch,
          },
        ]}
      />,
    )

    const link = screen.getByRole('link', { name: '项目' })
    expect(link).toHaveAttribute('href', '/projects')

    fireEvent.click(link)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('popover-content')).not.toBeInTheDocument()

    fireEvent.mouseEnter(link)
    expect(await screen.findByTestId('popover-content')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('popover-option-b'))
    expect(onSwitch).toHaveBeenCalledWith('b')
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('浮窗内搜索框过滤选项', async () => {
    const onSwitch = vi.fn()
    render(
      <BreadcrumbSwitcher
        items={[
          {
            label: '项目',
            options: [
              { key: 'a', label: 'Alpha' },
              { key: 'b', label: 'Beta' },
              { key: 'c', label: 'Ceta' },
            ],
            currentKey: 'a',
            onSwitch,
            popoverTitle: '切换',
          },
        ]}
      />,
    )
    fireEvent.mouseEnter(screen.getByTestId('crumb-hover-项目'))
    await waitFor(() => {
      expect(screen.getByTestId('popover-content')).toBeInTheDocument()
    }, { timeout: 500 })

    // 搜索 "et"
    const searchInput = screen.getByTestId('popover-search')
    fireEvent.change(searchInput, { target: { value: 'et' } })

    await waitFor(() => {
      expect(screen.queryByTestId('popover-option-a')).not.toBeInTheDocument()
      expect(screen.getByTestId('popover-option-b')).toBeInTheDocument()
      expect(screen.getByTestId('popover-option-c')).toBeInTheDocument()
    })
  })

  it('选项切换调用 onSwitch', async () => {
    const onSwitch = vi.fn()
    render(
      <BreadcrumbSwitcher
        items={[
          {
            label: '项目',
            options: [
              { key: 'a', label: 'Alpha' },
              { key: 'b', label: 'Beta' },
            ],
            currentKey: 'a',
            onSwitch,
          },
        ]}
      />,
    )
    fireEvent.mouseEnter(screen.getByTestId('crumb-hover-项目'))
    await waitFor(() => {
      expect(screen.getByTestId('popover-content')).toBeInTheDocument()
    }, { timeout: 500 })

    fireEvent.click(screen.getByTestId('popover-option-b'))
    expect(onSwitch).toHaveBeenCalledWith('b')
  })

  it('当前选中项有蓝色圆点指示器', async () => {
    render(
      <BreadcrumbSwitcher
        items={[
          {
            label: '项目',
            options: [
              { key: 'a', label: 'Alpha' },
              { key: 'b', label: 'Beta' },
            ],
            currentKey: 'a',
          },
        ]}
      />,
    )
    fireEvent.mouseEnter(screen.getByTestId('crumb-hover-项目'))
    await waitFor(() => {
      expect(screen.getByTestId('popover-content')).toBeInTheDocument()
    }, { timeout: 500 })

    const dotA = screen.getByTestId('dot-a')
    expect(dotA.className).toContain('bg-primary')
    const dotB = screen.getByTestId('dot-b')
    expect(dotB.className).toContain('bg-transparent')
  })

  it('无匹配结果时显示 empty 状态', async () => {
    render(
      <BreadcrumbSwitcher
        items={[
          {
            label: '项目',
            options: [{ key: 'a', label: 'Alpha' }],
            currentKey: 'a',
          },
        ]}
      />,
    )
    fireEvent.mouseEnter(screen.getByTestId('crumb-hover-项目'))
    await waitFor(() => {
      expect(screen.getByTestId('popover-content')).toBeInTheDocument()
    }, { timeout: 500 })

    fireEvent.change(screen.getByTestId('popover-search'), { target: { value: 'zzz' } })
    await waitFor(() => {
      expect(screen.getByTestId('popover-empty')).toBeInTheDocument()
    })
  })

  it('loading 时显示骨架', async () => {
    render(
      <BreadcrumbSwitcher
        items={[
          {
            label: '项目',
            options: [],
            currentKey: '',
            loading: true,
          },
        ]}
      />,
    )
    fireEvent.mouseEnter(screen.getByTestId('crumb-hover-项目'))
    await waitFor(
      () => {
        // 迁移后使用 shadcn Skeleton（data-slot="skeleton"）
        const skeleton = document.querySelector('[data-slot="skeleton"]')
        expect(skeleton).toBeInTheDocument()
      },
      { timeout: 500 },
    )
  })

  it('onClick 项点击触发回调', () => {
    const onClick = vi.fn()
    render(<BreadcrumbSwitcher items={[{ label: '点击我', onClick }]} />)
    fireEvent.click(screen.getByText('点击我'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('末项不显示分隔符 /', () => {
    render(<BreadcrumbSwitcher items={makeItems()} />)
    const separators = document.querySelectorAll('[data-testid="breadcrumb-separator"]')
    // 3 个项 → 2 个分隔符
    expect(separators.length).toBe(2)
  })

  it('大于 20 条选项时初始显示 20 条并可滚动加载更多', async () => {
    const opts = Array.from({ length: 25 }, (_, i) => ({ key: `k${i}`, label: `选项${i}` }))
    render(
      <BreadcrumbSwitcher
        items={[
          {
            label: '列表',
            options: opts,
            currentKey: 'k0',
          },
        ]}
      />,
    )
    fireEvent.mouseEnter(screen.getByTestId('crumb-hover-列表'))
    await waitFor(() => {
      expect(screen.getByTestId('popover-content')).toBeInTheDocument()
    }, { timeout: 500 })

    // 初始 20 条可见
    expect(screen.getByTestId('popover-option-k0')).toBeInTheDocument()
    expect(screen.getByTestId('popover-option-k19')).toBeInTheDocument()
    expect(screen.queryByTestId('popover-option-k20')).not.toBeInTheDocument()

    // 滚动到底部触发加载更多
    const list = screen.getByTestId('popover-list')
    // 模拟滚动到底部
    Object.defineProperty(list, 'scrollHeight', { value: 800, writable: true })
    Object.defineProperty(list, 'scrollTop', { value: 800, writable: true })
    Object.defineProperty(list, 'clientHeight', { value: 200, writable: true })
    act(() => {
      list.dispatchEvent(new Event('scroll', { bubbles: true }))
    })

    await waitFor(() => {
      // 滚动加载更多后，k20-k24 应该可见
      expect(screen.getByTestId('popover-option-k20')).toBeInTheDocument()
    })
  })
})
