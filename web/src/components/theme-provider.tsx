import { ThemeProvider as NextThemesProvider } from 'next-themes'
import type { ComponentProps } from 'react'

/**
 * 主题 Provider（2026-12 迁移新增）
 *
 * 为什么这么写：
 * - 用 next-themes 而不是手写 matchMedia/localStorage：系统主题变化监听、跨标签页 storage 同步、
 *   `.dark` class 与 color-scheme 都已有经过验证的实现，减少自研边界 bug；
 * - storageKey 与 index.html 内联脚本共用 `taskpps-theme`，且与旧 useTheme 的 `theme` key 隔离，
 *   避免历史遗留值（light/dark）与新三态语义混淆；
 * - disableTransitionOnChange 防止切换主题瞬间所有过渡属性一起动画造成闪烁；
 * - attribute="class" + enableSystem 对应 Tailwind v4 的 `@custom-variant dark (&:is(.dark *))`。
 */
export const THEME_STORAGE_KEY = 'taskpps-theme'

export function ThemeProvider({
  children,
  ...props
}: Omit<ComponentProps<typeof NextThemesProvider>, 'attribute' | 'defaultTheme' | 'enableSystem' | 'storageKey'>) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      storageKey={THEME_STORAGE_KEY}
      // v10 (2026-12): 首屏防闪由 index.html 内联脚本负责；next-themes 默认注入的 <script> 在 React 19
      // 开发模式会触发 "Encountered a script tag while rendering React component" console.error，
      // 改为 application/json 保留数据但不作为可执行脚本渲染（与 Storybook 的 theme-toggle 故事一致）。
      scriptProps={{ type: 'application/json' }}
      {...props}
    >
      {children}
    </NextThemesProvider>
  )
}
