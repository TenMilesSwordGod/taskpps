import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

type ThemeMode = 'light' | 'dark' | 'system'

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string; icon: typeof Sun }> = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor },
]

interface ThemeToggleProps {
  /**
   * 触发按钮的附加 class（v6 2026-12 新增，向后兼容）
   * 为什么加：登录页没有顶栏，需要把同一个主题切换渲染成方形工具按钮；
   * 壳层顶栏也可借此把按钮调成与当前顶栏一致的描边/hover 观感，而不用复制一份主题逻辑。
   */
  className?: string
}

/**
 * 主题切换控件（2026-12 迁移新增）
 *
 * 为什么这么写：
 * - 用户明确要求「跟随系统 + 手动切换」三态，菜单用 radio 语义表达互斥状态，
 *   当前值由 next-themes 的 theme 提供（未选择过时为 system）；
 * - 触发按钮只显示当前解析后的外观图标（resolvedTheme），用户一眼能看出当前是亮还是暗；
 * - 图标按钮必须带 aria-label 与 tooltip 语义，避免仅有图标不可读；
 * - 使用 shadcn 内置 Button/DropdownMenu，不手写弹层定位与键盘导航。
 * v7 (2026-12): 触发器默认改为“安静的幽灵工具按钮”，菜单保持中性小字/6px 圆角，不添加装饰。
 * v8 (2026-12): 去掉触发器上手写的 text-muted/hover 颜色覆盖，直接用官方 Button ghost + size="icon"
 * （32px 方形图标按钮）；壳层顶栏与登录页右上角共用同一组件，由调用方只传布局用 className。
 */
export function ThemeToggle({ className }: ThemeToggleProps) {
  const { theme, resolvedTheme, setTheme } = useTheme()
  // next-themes 首帧在客户端可能暂未解析（undefined），视为 system 避免受控/非受控告警
  const currentTheme: ThemeMode = theme === 'light' || theme === 'dark' ? theme : 'system'
  const isDark = resolvedTheme === 'dark'

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn(className)}
          aria-label="切换主题"
          title="切换主题"
        >
          {isDark ? <Moon data-icon="inline-start" /> : <Sun data-icon="inline-start" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuGroup>
          <DropdownMenuLabel>外观主题</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={currentTheme}
            onValueChange={(value) => setTheme(value as ThemeMode)}
          >
            {THEME_OPTIONS.map((option) => {
              const Icon = option.icon
              return (
                <DropdownMenuRadioItem key={option.value} value={option.value}>
                  <Icon aria-hidden="true" />
                  {option.label}
                </DropdownMenuRadioItem>
              )
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
