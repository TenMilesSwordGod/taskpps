import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { ThemeProvider } from '@/components/theme-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/sonner'
import './index.css'

// 全局 React Query 配置：
// - staleTime: 30s 内复用缓存，避免重复请求
// - gcTime: 5 分钟内重新访问页面无需重新拉取
// - retry: 网络抖动时重试 1 次
// - refetchOnWindowFocus: 关闭（流水线状态不依赖实时变化，避免多余请求）
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30 * 1000,
      gcTime: 5 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
      // 结构化克隆失败兜底（少见，但能避免崩溃）
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
    },
    mutations: {
      retry: 0,
    },
  },
})

/**
 * 应用入口（v2 2026-12，移除 AntD ConfigProvider/AntdApp）
 *
 * 为什么这么写：
 * - ThemeProvider 提供 light/dark/system 三态主题与 .dark class，必须在 Toaster 之前，
 *   让 sonner 通知跟随当前主题；
 * - TooltipProvider 在根部只挂一次（Radix Tooltip 需要共享延迟/跳过状态），
 *   各业务组件/Storybook/测试渲染器都不再各自提供；
 * - Toaster 跟随主题并挂载一次；BrowserRouter 放在最内层业务 Provider 之后。
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider delayDuration={200}>
          <BrowserRouter>
            <App />
          </BrowserRouter>
          <Toaster position="top-right" />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
)
