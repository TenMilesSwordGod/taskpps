import type { CSSProperties, ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
// v11 (2026-12-17): 用户指出图标“像 AI”；全站只保留 Lucide 一套线性图标（strokeWidth 1.75）。
// v10 (2026-12-18): 图标进一步减量到 16px、纯单色，不再做彩色 icon 底，也不给每个区域都配图标。
import {
  ChevronsUpDown,
  History,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  Server,
  Workflow,
} from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
} from '@/components/ui/sidebar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ThemeToggle } from '@/components/theme-toggle'
import TaskPpsLogo from '@/components/TaskPpsLogo'
import { useLogout, useMe, type AuthUser } from '@/api/auth'
import { cn } from '@/lib/utils'

/**
 * 应用壳层（v2 2026-12 从 AntD ProLayout 迁移到 shadcn Sidebar）
 *
 * 历史（按 AGENTS.md 保留演进）：
 * - v7：232px 自创侧栏 + 48px 顶栏 + 时间；v8：官方 sidebar-07 256px + 16px Phosphor 图标；
 * - v9：256px + 钴蓝 active pill + 顶栏时钟/面包屑；用户反馈仍“非常 AI”；
 * - v10 (2026-12-18)：参考 Apple（大留白/材质/胶囊控件）+ Linear 设计刷新原文
 *   （侧栏比内容“暗几档”、更小图标、去彩色 icon 背景、减少边界）+ Vercel 黑白产品：
 *   1) **220px 玻璃侧栏**：`bg-sidebar/75 + backdrop-blur-2xl`，只留右 hairline；侧栏文字/图标
 *      比主内容暗（muted-fg），active 用中性 wash（不是蓝色 pill）；移除“工作台”小标题；
 *   2) 品牌：反相单色圆角 T 瓦片 + Taskpps 13.5px/600，单行，无副标题；
 *   3) 底部用户行：圆形头像 + 昵称 + 安静副行，独立 ghost 行，不再像灰色卡片；
 *   4) **52px 玻璃顶栏**：左侧圆形折叠按钮（保留「收起侧栏/展开侧栏」aria/Tooltip）+ 极简面包屑
 *      （保留 Taskpps 链接）；**移除数字时钟**；右侧只有圆形主题切换；
 *   5) 保留 skip link / `<main>`、所有导航名称与 aria-current、退出登录与权限逻辑。
 * v14 (2026-12-21): 用户反馈桌面端侧栏收起按钮位置不对；折叠按钮移入侧栏顶部品牌行右侧，
 *   收起态在品牌行原位置显示展开按钮；顶栏只在移动端保留入口（移动端侧栏是默认关闭的 Sheet）。
 * v15 (2026-12-23): 品牌字标随 icon 定稿改为 B1 Step（阶梯路径）；28px 瓦片内字标 15→20px
 *   （占比约 52%，修复 v10 留白偏大）；侧栏结构与折叠逻辑不变。
 */
const NAV_ITEMS = [
  { path: '/dashboard', name: '仪表盘', icon: LayoutDashboard },
  { path: '/pipelines', name: '流水线', icon: Workflow },
  { path: '/runs', name: '运行历史', icon: History },
  { path: '/servers', name: '服务器', icon: Server },
  { path: '/plugins', name: '插件', icon: Puzzle },
] as const

/** 路径匹配：详情子路由（如 /pipelines/demo）仍高亮所属一级导航 */
function isNavActive(pathname: string, path: string) {
  // v14 (2026-12，路由丰富化): /projects/... 是「流水线」模块的规范地址，
  // 侧栏入口仍指向 /pipelines（项目列表），这里把两个前缀都归到同一导航项。
  if (path === '/pipelines') {
    return (
      pathname === '/pipelines' ||
      pathname.startsWith('/pipelines/') ||
      pathname === '/projects' ||
      pathname.startsWith('/projects/')
    )
  }
  return pathname === path || pathname.startsWith(`${path}/`)
}

/**
 * 顶栏面包屑当前页名称（v8 2026-12 新增）
 * 为什么单独映射：壳层拿不到页面 h1；列表页写「流水线列表」避免与侧栏同名链接在可访问树中重名。
 * v10：顶栏只保留极简 Taskpps / 当前页；页面详情自己的面包屑由页面内容提供。
 */
function resolvePageTitle(pathname: string): string {
  if (pathname === '/dashboard' || pathname.startsWith('/dashboard/')) return '仪表盘'
  if (pathname === '/pipelines' || pathname === '/pipelines/') return '流水线列表'
  // v14 (2026-12，路由丰富化): 规范地址 /projects/:projectId/...；
  // 第二段之后有 pipelines/files 才是流水线详情，其余（项目根/folders）是目录页。
  if (pathname === '/projects' || pathname.startsWith('/projects/')) {
    const segments = pathname.split('/').filter(Boolean)
    // segments: ['projects', projectId, ...rest]
    if (segments.length <= 1) return '流水线列表'
    if (segments.length === 2 || segments[2] === 'folders') return '流水线目录'
    return '流水线详情'
  }
  // v13 (2026-12，多级路由): /pipelines/:projectId 与 /folder/* 是目录页，不能再统一标成详情；
  // 只有剩余路径才是详情（_file_/* 文件模式或 definition_id）。
  if (pathname.startsWith('/pipelines/')) {
    const segments = pathname.split('/').filter(Boolean)
    // segments: ['pipelines', projectId, ...rest]
    if (segments.length <= 2) return '流水线目录'
    if (segments[2] === 'folder' || segments[2] === 'folders') return '流水线目录'
    return '流水线详情'
  }
  if (pathname === '/runs' || pathname === '/runs/') return '运行历史'
  if (pathname.startsWith('/runs/')) return '运行详情'
  if (pathname.startsWith('/servers')) return '服务器'
  if (pathname.startsWith('/plugins')) return '插件'
  return '仪表盘'
}

/**
 * 顶栏折叠/展开按钮（v10：Apple/Linear 风格圆形 ghost 工具按钮）
 * 为什么保留：用户明确要求侧栏可折叠且可访问；此前放在侧栏内被反馈“丑”，放在顶栏左侧是最稳定位置。
 * 用 32px 圆形 hover wash + PanelLeftClose/Open 16px + Tooltip，视觉不抢内容。
 * v14 (2026-12-21): 桌面端移入侧栏顶部品牌行（用户指定位置），移动端仍在顶栏打开导航 Sheet；
 *   支持 className 以适配不同容器的左对齐/右侧间距。
 */
function SidebarToggle({ className }: { className?: string }) {
  const { state, isMobile, toggleSidebar } = useSidebar()
  const label = isMobile ? '打开导航菜单' : state === 'collapsed' ? '展开侧栏' : '收起侧栏'
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          title={label}
          onClick={toggleSidebar}
          className={cn(
            'shrink-0 rounded-full text-muted-foreground hover:bg-accent hover:text-foreground',
            className,
          )}
        >
          {state === 'collapsed' ? (
            <PanelLeftOpen size={17} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <PanelLeftClose size={17} strokeWidth={1.75} aria-hidden="true" />
          )}
          <span className="sr-only">{label}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * 侧栏品牌区（v10：反相单色 T 瓦片 + 单行字标；点击回 dashboard，aria「Taskpps 首页」）
 * v14 (2026-12-21): 桌面端展开态把折叠按钮放在品牌行右侧；收起态隐藏品牌链接、
 *   在同一位置渲染展开按钮，保持侧栏开关始终贴近被控对象。
 * v15 (2026-12-23): 字标换 B1 Step；TaskPpsLogo 15→20px（28px 瓦片内更饱满），瓦片圆角 8 不变。
 */
function SidebarBrand() {
  const { state, isMobile } = useSidebar()
  const collapsed = !isMobile && state === 'collapsed'
  return (
    <SidebarHeader
      className={cn(
        'flex h-[52px] shrink-0 flex-row items-center px-3',
        collapsed && 'justify-center px-2',
      )}
    >
      {!collapsed && (
        <SidebarMenu className="min-w-0 flex-1">
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" tooltip="Taskpps">
              <Link
                to="/dashboard"
                aria-label="Taskpps 首页"
                className="gap-2.5 rounded-xl px-1.5 hover:bg-sidebar-accent/70"
              >
                <span
                  aria-hidden="true"
                  className="flex size-7 shrink-0 items-center justify-center rounded-[8px] bg-primary text-primary-foreground"
                >
                  <TaskPpsLogo size={20} className="size-[20px]!" />
                </span>
                <span className="truncate text-[14px] font-semibold tracking-[-0.02em]">
                  Taskpps
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      )}
      {!isMobile && <SidebarToggle key="sidebar-toggle" />}
    </SidebarHeader>
  )
}

/**
 * 移动端顶栏导航入口（v14）
 * 为什么单独抽组件：桌面端折叠按钮已移入侧栏品牌行，但移动端侧栏是默认关闭的 Sheet，
 * 顶栏必须保留打开入口，否则移动端无法展开导航。
 */
function MobileSidebarTrigger() {
  const { isMobile } = useSidebar()
  if (!isMobile) return null
  return (
    <>
      <SidebarToggle className="-ml-1" />
      <Separator orientation="vertical" className="mx-1.5 data-[orientation=vertical]:h-3.5" />
    </>
  )
}

/**
 * 侧栏主导航（v10：Apple/Linear 的“侧栏退到背景”）
 * 为什么改：Linear 设计刷新指出侧栏过去太亮、抢主内容注意力；新版侧栏更暗、图标更小、去掉彩色 icon 背景。
 * 选中态用中性洗色（sidebar-accent），图标 16px 单色；未选中文本 muted-fg，hover 才到前景色。
 */
function SidebarNav() {
  const { pathname } = useLocation()
  return (
    <SidebarGroup className="px-3 pt-4">
      <SidebarGroupContent>
        <SidebarMenu className="gap-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const active = isNavActive(pathname, item.path)
            return (
              <SidebarMenuItem key={item.path}>
                <SidebarMenuButton
                  asChild
                  isActive={active}
                  tooltip={item.name}
                  className={cn(
                    'h-8.5 gap-2.5 rounded-[10px] px-2.5 text-[13px] [&_svg]:size-4!',
                    'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground',
                    'data-[active=true]:bg-sidebar-accent data-[active=true]:font-medium data-[active=true]:text-sidebar-accent-foreground',
                    'group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0',
                  )}
                >
                  <Link
                    to={item.path}
                    aria-label={item.name}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon
                      size={16}
                      strokeWidth={1.75}
                      aria-hidden="true"
                      className={cn(
                        'shrink-0 transition-colors',
                        active
                          ? 'text-sidebar-accent-foreground'
                          : 'text-muted-foreground group-hover/menu-button:text-foreground',
                      )}
                    />
                    <span className="truncate group-data-[collapsible=icon]:hidden">{item.name}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

interface UserMenuFooterProps {
  user: AuthUser
  onLogout: () => void
}

/**
 * 侧栏底部用户菜单（v2 2026-12 迁移；v8 官方 nav-user；v9 outline 卡片；v10 轻量行）
 * 为什么保留防御性空值：Bug#38 的 nickname/username 可能缺失，展示先归一化。
 * v10：圆形首字母头像 + 13px 昵称 + 11.5px 安静身份行，触发器为独立 ghost 行，hover 才出现 wash。
 */
function UserMenuFooter({ user, onLogout }: UserMenuFooterProps) {
  const { isMobile } = useSidebar()
  const nickname = user.nickname ?? ''
  const avatarChar = (nickname || user.username || '?').charAt(0).toUpperCase()
  const displayName = nickname || '未命名'
  const subline = [user.username, user.role].filter(Boolean).join(' · ')

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              aria-label={`用户菜单：${displayName}`}
              className="h-11 gap-2.5 rounded-xl px-2 text-muted-foreground hover:bg-sidebar-accent/70 data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
            >
              <Avatar className="size-7 shrink-0 rounded-full after:rounded-full group-data-[collapsible=icon]:size-6">
                {user.avatar ? (
                  <AvatarImage className="rounded-full" src={user.avatar} alt={displayName} />
                ) : null}
                <AvatarFallback className="rounded-full bg-secondary text-[11px] font-medium text-muted-foreground">
                  {avatarChar}
                </AvatarFallback>
              </Avatar>
              <span className="grid min-w-0 flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
                <span className="truncate text-[13px] font-medium text-foreground">{displayName}</span>
                {subline && (
                  <span className="truncate text-[11.5px] font-normal text-muted-foreground">
                    {subline}
                  </span>
                )}
              </span>
              <ChevronsUpDown
                size={14}
                strokeWidth={1.75}
                aria-hidden="true"
                className="ml-auto shrink-0 text-muted-foreground/70 group-data-[collapsible=icon]:hidden"
              />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-2xl"
            side={isMobile ? 'bottom' : 'right'}
            align="end"
            sideOffset={6}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel className="p-0 font-normal">
                <div className="flex items-center gap-2.5 px-1.5 py-1.5 text-left text-sm">
                  <Avatar className="size-8 rounded-full after:rounded-full">
                    {user.avatar ? (
                      <AvatarImage className="rounded-full" src={user.avatar} alt={displayName} />
                    ) : null}
                    <AvatarFallback className="rounded-full bg-secondary text-[12px] font-medium text-muted-foreground">
                      {avatarChar}
                    </AvatarFallback>
                  </Avatar>
                  <div className="grid flex-1 text-left text-sm leading-tight">
                    <span className="truncate font-medium">{displayName}</span>
                    {subline && (
                      <span className="truncate text-[11.5px] text-muted-foreground">{subline}</span>
                    )}
                  </div>
                </div>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem variant="destructive" onSelect={onLogout}>
                <LogOut size={15} strokeWidth={1.75} aria-hidden="true" />
                退出登录
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

function AppSidebar({ user, onLogout }: { user?: AuthUser; onLogout: () => void }) {
  return (
    <Sidebar
      collapsible="icon"
      className="border-r border-sidebar-border/70 bg-sidebar/75 backdrop-blur-2xl [&_[data-slot=sidebar-inner]]:bg-sidebar/75 [&_[data-slot=sidebar-inner]]:backdrop-blur-2xl"
    >
      <SidebarBrand />
      <SidebarContent>
        <SidebarNav />
      </SidebarContent>
      {user && (
        <SidebarFooter className="border-t border-sidebar-border/60 p-2.5">
          <UserMenuFooter user={user} onLogout={onLogout} />
        </SidebarFooter>
      )}
    </Sidebar>
  )
}

interface AppLayoutProps {
  children: ReactNode
}

/**
 * 应用布局（v2 2026-12 迁移；v8 官方 sidebar-07；v9 inset 浮层；v10 玻璃侧栏 + 极简顶栏）
 * 为什么这样：
 * - 保留 `/login` 独立路由与受保护路由的 children 接口；桌面折叠为图标轨，移动端自动 Sheet；
 * - v10 的 220px 侧栏（`--sidebar-width`）让内容区获得更宽的核心工作面积，符合 Apple/Linear 的“内容优先”；
 * - 顶栏 52px 玻璃条只承载折叠与主题；页面自己的标题/面包屑由各页控制，减少重复 chrome；
 * - 退出登录即使接口失败也清本地 token 并跳转（useLogout.onSettled）。
 */
export default function AppLayout({ children }: AppLayoutProps) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { data: user } = useMe()
  const logoutMutation = useLogout()
  const pageTitle = resolvePageTitle(pathname)

  const handleLogout = async () => {
    try {
      await logoutMutation.mutateAsync()
    } catch {
      // 登出接口失败不阻塞本地退出；useLogout.onSettled 已 clearToken + 清缓存
    } finally {
      navigate('/login', { replace: true })
    }
  }

  return (
    <SidebarProvider
      defaultOpen
      className="h-svh overflow-hidden"
      style={
        {
          '--sidebar-width': 'calc(var(--spacing) * 55)',
          '--sidebar-width-icon': 'calc(var(--spacing) * 14)',
        } as CSSProperties
      }
    >
      <AppSidebar user={user} onLogout={handleLogout} />
      <SidebarInset className="flex min-h-0 flex-col overflow-hidden bg-background">
        {/* Web Interface Guidelines：键盘跳转主内容 + <main> 地标 */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-[13px] focus:font-medium focus:text-primary-foreground focus:shadow-lg"
        >
          跳到主要内容
        </a>
        {/* v10 (2026-12-18): 52px 玻璃顶栏：折叠按钮 + 极简面包屑 + 主题切换；数字时钟移除（Apple/Linear/Vercel 都不展示时钟） */}
        {/* v14 (2026-12-21): 桌面端折叠按钮移入侧栏品牌行，顶栏只在移动端渲染导航入口与分隔线 */}
        <header className="flex h-[52px] shrink-0 items-center gap-1.5 border-b border-border/60 bg-background/70 px-4 backdrop-blur-xl supports-[backdrop-filter]:bg-background/55 lg:px-6">
          <MobileSidebarTrigger />
          <Breadcrumb>
            <BreadcrumbList className="text-[13px]">
              <BreadcrumbItem>
                <BreadcrumbLink asChild className="text-muted-foreground hover:text-foreground">
                  <Link to="/dashboard">Taskpps</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator className="text-muted-foreground/50" />
              <BreadcrumbItem>
                <BreadcrumbPage className="font-medium text-foreground">{pageTitle}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle className="rounded-full text-muted-foreground hover:bg-accent hover:text-foreground" />
          </div>
        </header>
        <main id="main-content" className="min-h-0 flex-1 overflow-y-auto">
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  )
}
