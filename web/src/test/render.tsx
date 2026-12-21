import type { ReactElement, ReactNode } from 'react'
import { render, type RenderOptions, type RenderResult } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, type MemoryRouterProps } from 'react-router-dom'
import { ThemeProvider } from '@/components/theme-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/sonner'

/**
 * 统一测试渲染器（2026-12 迁移新增）
 *
 * 为什么这么写：
 * - AntD 时代的测试各自包 ConfigProvider/AntdApp；迁移后所有组件依赖统一的 Query/主题/Tooltip/Toast 上下文，
 *   一处封装避免 100+ 测试文件重复拼装 providers；
 * - QueryClient 默认关闭 retry 且 gcTime=0：测试间不共享缓存，失败请求立即暴露；
 * - MemoryRouter 支持传入初始路由，兼容 useNavigate/useLocation/useParams 等路由 hook 组件；
 * - 额外渲染 Toaster，便于断言 sonner 通知；TooltipProvider 让 Radix Tooltip 可在任意测试中工作。
 */
export function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: 0 },
      mutations: { retry: false },
    },
  })
}

interface RenderWithProvidersOptions extends Omit<RenderOptions, 'wrapper'> {
  route?: string
  routerProps?: Omit<MemoryRouterProps, 'children' | 'initialEntries'>
  queryClient?: QueryClient
  /** 是否渲染 Toaster（断言 toast 的测试保持默认 true） */
  withToaster?: boolean
}

export interface RenderWithProvidersResult extends RenderResult {
  queryClient: QueryClient
}

export function renderWithProviders(
  ui: ReactElement,
  options: RenderWithProvidersOptions = {},
): RenderWithProvidersResult {
  const {
    route = '/',
    routerProps,
    queryClient = createTestQueryClient(),
    withToaster = true,
    ...renderOptions
  } = options

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <TooltipProvider>
            <MemoryRouter initialEntries={[route]} {...routerProps}>
              {children}
            </MemoryRouter>
            {withToaster && <Toaster />}
          </TooltipProvider>
        </ThemeProvider>
      </QueryClientProvider>
    )
  }

  return { ...render(ui, { wrapper: Wrapper, ...renderOptions }), queryClient }
}

export * from '@testing-library/react'
export { default as userEvent } from '@testing-library/user-event'
