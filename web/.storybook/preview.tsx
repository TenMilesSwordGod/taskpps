import { useEffect } from 'react'
import type { Decorator, Preview } from '@storybook/react-vite'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Toaster } from '@/components/ui/sonner'
import '../src/index.css'
import './preview.css'

type PreviewTheme = 'light' | 'dark'

/**
 * 预览主题同步（2026-12 新增）
 *
 * 为什么这么写：
 * - 业务全局样式用 `@custom-variant dark (&:is(.dark *))`，主题只认 <html> 上的 `.dark` 类，
 *   所以工具栏切换只需同步这个类，不引入 next-themes 的 localStorage/system 监听，
 *   避免与 Storybook 工具栏的显式选择互相覆盖；
 * - 放进独立组件而不是直接写在 decorator 里，是为了让 hooks 始终处于 React 组件渲染上下文中；
 * - 同时写 `color-scheme`，让滚动条、原生控件在深色预览下也跟随。
 */
function ThemeSync({ theme }: { theme: PreviewTheme }) {
  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', theme === 'dark')
    root.style.colorScheme = theme
    return () => {
      root.classList.remove('dark')
      root.style.removeProperty('color-scheme')
    }
  }, [theme])

  return null
}

// 整个 Storybook iframe 会话共用一个 QueryClient：stories 不请求真实 API，关闭重试可避免
// 万一某 story 触发了请求时长时间挂起；staleTime 设为 Infinity，避免组件挂载即重新请求。
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: Infinity },
    mutations: { retry: false },
  },
})

/**
 * 全局装饰器（2026-12 新增）
 *
 * 为什么这么写：
 * - 与 src/main.tsx / src/test/render.tsx 的 Provider 组成保持一致（Query → Tooltip → Router → Toaster），
 *   让组件在 Storybook 中的行为与真实应用一致，而不是只渲染“裸组件”；
 * - 外层容器使用业务语义 token（bg-background / text-foreground）和最小内边距，既展示真实背景色，
 *   又不会让卡片、表格贴边；Storybook 的 layout: 'padded' 会在外层再包一层内边距，这里仅负责主题底色；
 * - Toaster 显式传入当前工具栏主题（业务 Toaster 默认读 next-themes，在 Storybook 中无 ThemeProvider，
 *   不传会退回 system 而与工具栏不一致）。
 */
const withStoryProviders: Decorator = (Story, context) => {
  const theme: PreviewTheme = context.globals.theme === 'dark' ? 'dark' : 'light'
  // 文档页（viewMode=docs）里多个 story 会内联渲染在同一页面，若仍套 min-h-screen（100vh），
  // 每个示例都会被撑成整屏高，导致 docs 页出现大量空白且难以滚动浏览；因此 docs 模式只保留内边距与主题底色。
  const isDocs = context.viewMode === 'docs'

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <MemoryRouter>
          <ThemeSync theme={theme} />
          <div
            className={
              isDocs
                ? 'rounded-lg bg-background p-6 text-foreground'
                : 'min-h-screen rounded-lg bg-background p-6 text-foreground'
            }
          >
            <Story />
          </div>
        </MemoryRouter>
        <Toaster theme={theme} position="top-right" />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

const preview: Preview = {
  decorators: [withStoryProviders],
  globalTypes: {
    theme: {
      description: '预览主题：切换 html.dark 类，对应 src/index.css 的浅/深两套语义 token',
      defaultValue: 'light',
      toolbar: {
        title: '主题',
        icon: 'mirror',
        items: [
          { value: 'light', title: '浅色', icon: 'sun' },
          { value: 'dark', title: '深色', icon: 'moon' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'light' },
  parameters: {
    layout: 'padded',
    controls: { expanded: true, sort: 'requiredFirst' },
    // 预览背景由组件自身的语义 token 决定，关闭 Storybook 自带的背景选择器，避免两套背景打架
    backgrounds: { disable: true },
  },
}

export default preview
