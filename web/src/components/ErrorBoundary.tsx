import { Component, type ErrorInfo, type ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * 全局错误边界（issue #213；v2 2026-12 迁移到 shadcn/Tailwind）
 *
 * 设计决策（为什么这么写）：
 * - 用 class 组件实现：getDerivedStateFromError 仍是捕获渲染期异常最稳定的方式；
 * - 兜底 UI 使用 role="alert"，让读屏与自动化（getByRole）都能立即感知故障；
 * - 提供「重新加载」按钮：整页刷新是渲染异常后最可靠的恢复方式（组件树状态已不可信）；
 * - 不向用户展示 error.message/堆栈：错误细节只进 console，避免泄露内部实现；
 * - 兜底 UI 不依赖路由或数据请求，只用静态卡片 + Button，确保任意上层失败时都能显示。
 * 覆盖范围：所有挂载在 <App/> 下的路由页面与懒加载 chunk 失败。
 */
interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // 仅记录到控制台，便于开发定位；不渲染给用户
    console.error('页面渲染异常已被全局错误边界捕获:', error, info.componentStack)
  }

  handleReload = () => {
    window.location.reload()
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="flex min-h-dvh items-center justify-center bg-background px-4 py-10"
        >
          <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-border bg-card p-8 text-center shadow-soft">
            <div className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <TriangleAlert aria-hidden="true" className="size-6" />
            </div>
            <div className="flex flex-col gap-1.5">
              <h1 className="text-lg font-semibold tracking-tight text-foreground">页面出错了</h1>
              <p className="text-sm leading-relaxed text-muted-foreground">
                页面渲染时发生异常，请重新加载；若问题持续出现，请反馈给管理员。
              </p>
            </div>
            <Button type="button" onClick={this.handleReload}>
              重新加载
            </Button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
