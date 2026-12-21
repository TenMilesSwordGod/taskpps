import type { Meta, StoryObj } from '@storybook/react-vite'
import { ThemeProvider } from '@/components/theme-provider'
import { ThemeToggle } from '@/components/theme-toggle'

/**
 * ThemeToggle 组件文档（2026-12 新增）
 *
 * 为什么这么写：
 * - ThemeToggle 依赖 next-themes 的 ThemeProvider（真实应用在 src/main.tsx 根部挂载，存储键 taskpps-theme），
 *   因此 story 内单独包裹 ThemeProvider 以演示真实的 light/dark/system 三态切换；
 * - 点击图标后在菜单里选择“浅色/深色/跟随系统”，页面会即时切换（通过 html.dark 类）；
 * - Storybook 顶部工具栏的“主题”切换器与 ThemeToggle 相互独立：工具栏直接同步 html.dark，用于浏览组件
 *   在浅/深两套 token 下的外观；在 ThemeToggle story 中操作 next-themes 时，两者可能短暂互相覆盖，
 *   这是文档站演示环境的已知限制，不影响业务应用。
 */
const meta = {
  title: 'App/ThemeToggle 主题切换',
  component: ThemeToggle,
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '主题切换控件：图标按钮展示当前解析后的外观（浅色/深色），点击后在菜单中以 radio 语义选择“浅色 / 深色 / 跟随系统”。依赖 next-themes 的 `ThemeProvider`，真实应用中由 `src/main.tsx` 根部挂载；`aria-label="切换主题"` 保证纯图标按钮可被读屏识别。',
      },
    },
  },
  decorators: [
    // v2 (2026-12): React 19 开发模式会对 next-themes 在客户端渲染的 <script> 输出 console.error
    // “Encountered a script tag while rendering React component”。Storybook 是纯客户端渲染，该脚本
    // 本来也不会执行；这里把 scriptProps.type 标为 application/json（React 视为数据块）以消除开发期告警，
    // 仅影响 Storybook 演示，不改变业务 ThemeProvider 的任何行为。
    (Story) => (
      <ThemeProvider scriptProps={{ type: 'application/json' }}>
        <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-4">
          <Story />
          <span className="text-sm text-muted-foreground">
            点击图标切换：浅色 / 深色 / 跟随系统
          </span>
        </div>
      </ThemeProvider>
    ),
  ],
} satisfies Meta<typeof ThemeToggle>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: '基础用法',
}
