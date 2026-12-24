# DESIGN.md — Taskpps Web 当前设计系统（v10，2026-12-18）

> **当前版本：v10「Apple × Vercel / Linear 去 AI 感重设计」**（覆盖 v9 的钴蓝 + Prefect 操作台视觉；v9 及更早历史见 `docs/review/round4-audit.md`、旧文档与工作区演进注释）。
> 用户反馈驱动：v9 仍被指出“**还是非常 AI**”，要求“**参考 Apple 的设计风格，设计 Vercel / Linear 这样的样式**”，并授权“**不一定要原来的接口，允许修改后端或者 client 端，样式好好研究下组件**”。
> 本轮按 AGENTS.md 强制 Skill/上下文规则执行：真实参考产品研究 → v9 逐页/组件审计 → v10 规格 → 公共组件与页面实现 → 真实截图迭代 → Impeccable 巡检（见 `docs/review/round5-impeccable.md`）。
> 范围：只做桌面 Web，验收 1440×900，1280×800 不横向溢出；真实后端数据，不 mock/不伪造趋势。

## 1. 参考产品与原则（本轮真实研究）

| 参考 | 本轮观察 | 落地 |
|---|---|---|
| **Apple**（apple.com / Mac / macOS 27 / HIG 实拍，`.debug/round5/references/apple-*.png`） | 大号紧字距标题、黑白/极少色、**胶囊主 CTA**、**灰轨道 + 黑/白选中胶囊的分段控件**（apple-mac “All products”）、大量留白、毛玻璃卡片/材质 | 32px PageHeader、黑白胶囊主按钮、`SegmentedControl`、胶囊 `SearchField`、玻璃侧栏/顶栏、登录毛玻璃卡、苹果蓝仅用于链接/焦点/选中 |
| **Linear**（`linear-home.png` + `https://linear.app/now/behind-the-latest-design-refresh` 原文） | “**Don’t compete for attention you haven’t earned**”：侧栏暗几档、图标更小/更少、**去掉彩色 icon 背景**、tab 更紧凑；“**Structure should be felt not seen**”：更少更柔的分隔线、圆角化；冷蓝灰改为**更暖的中性灰** | 侧栏退到背景、图标 16px 单色、移除彩色 icon 瓦片与彩色徽章墙、hairline + 留白代替容器套容器、暖纸白/暖近黑表面、状态=点+文字 |
| **Vercel**（`vercel-home.png`、`vercel-blog.png`） | 黑白主 CTA、`#fafafa` 画布 + 白卡 hairline、大字号编辑感排版、胶囊搜索、极简产品表 | 白色卡片、黑/白胶囊、Inter 大标题与紧 tracking、安静表格、无渐变/发光装饰 |
| **Apple HIG**（`apple-hig.png` + HIG 入口） | Clarity/Deference/Depth：内容优先、装饰退后、材质建立层次；大标题、细分割线、蓝色链接 | 去除数字时钟/日期/无意义小标签，内容区 `p-8`；通知/弹层材质化 |
| **v9 审计**（`docs/review/round5-audit.md`） | 失败不在换色，而在通用 AI 后台模板：彩色 icon 瓦片、多色徽章/矩阵/ribbon、多栏 KPI+侧卡、钴蓝到处抢注意力、时钟/面包屑堆叠 | 全面去彩色底/去矩阵/去 ribbon/合并面板；组件层重写 |

**v10 的一句话方向**：Apple 的排版、留白、胶囊控件与毛玻璃层次 + Linear 的“内容优先、结构若隐若现、暖中性” + Vercel 的黑白主操作与工程精度。

## 2. 色彩与 Token（`web/src/index.css`）

从 v9 的“钴蓝 + 深蓝灰”切到 **黑白 primary + 暖中性灰 + Apple system blue 仅做交互**。状态色只用于小圆点/短文本，不做彩色底徽章墙。业务代码禁止 hex / 手写 `dark:` 颜色。

| Token | Light | Dark | 用途 |
|---|---|---|---|
| `--background` | `#f6f6f5`（暖纸白） | `#09090a`（近黑） | 页面底 / 架构背景 |
| `--card` / `--popover` | `#ffffff` / `#ffffff` | `#131314` / `#1c1c1e` | 卡片 / 浮层 |
| `--foreground` | `#1d1d1f`（Apple label） | `#f5f5f7` | 主文字 |
| `--muted-foreground` | `#636368`（v10.1 对比度修复） | `#98989d` | 次级文字 |
| `--muted` / `--secondary` | `#f2f2f1` / `#efefee` | `#202022` / `#1c1c1e` | 安静填充 / 次要控件底 |
| `--primary` / `-foreground` | `#1d1d1f` / `#ffffff`（黑胶囊） | `#f5f5f7` / `#0a0a0a`（白胶囊） | 唯一主操作、选中态反相 |
| `--accent` / `-foreground` | 黑 4.8% / `#1d1d1f` | 白 7% / `#f5f5f7` | hover/selected 中性 wash |
| `--border` / `--input` | 黑 9% / 黑 12% | 白 9% / 白 14% | hairline / 输入边框 |
| `--ring` / `--link` | `#0071e3`（Apple blue） | `#2997ff` | **仅** focus、链接、选中条、图表/状态辅助 |
| `--success` / `--warning` / `--destructive` | `#1e7a34` / `#b25000` / `#d70015`（v10.1 成功绿对比度修复） | `#30d158` / `#ffb340` / `#ff453a` | 状态点与短文本、极少量 Alert/危险按钮 |
| `--chart-1..5` | `#1d1d1f`（主线）/ `#0071e3` / `#1e7a34` / `#b25000` / `#d70015` | `#f5f5f7` / `#2997ff` / `#30d158` / `#ffb340` / `#ff453a` | 图表主线单色（失败点语义色），避免彩虹/蓝渐变 |
| `--sidebar` / `--sidebar-accent` | `#f6f6f5`（玻璃 75%）/ 黑 5.5% | `#0a0a0b`（玻璃）/ 白 7% | 玻璃侧栏 / 中性选中（不再是蓝色 pill） |
| `--overlay` / `--terminal` / `--canvas` / `--canvas-dot` / `--edge` | 黑 30% / `#111112` / `#fbfbfb` / 黑 10% / `#b8b8bd` | 黑 65% / `#0e0e0f` / `#101011` / 白 9% / `#55555a` | 弹层、深色日志终端、浅/深点阵画布、边 |
| `--radius` | `0.75rem`（lg 12 / xl 16.8 / 2xl 21.6 / 3xl 26.4px） | 同 | 卡片 22px、弹层 26px、控件 12–16px、按钮/分段胶囊 |
| `--shadow-soft` / `--shadow-float` | `0 1px 2px rgb(0 0 0/.03), 0 8px 24px -12px rgb(0 0 0/.10)` / `0 24px 60px -24px rgb(0 0 0/.22)` | 黑底柔影 | 浮层用 float，普通卡片几乎无阴影 |

- `.login-card`：登录专用毛玻璃表面（`color-mix` 82% 卡色 + 28px blur + float 阴影；暗色 4.5% 白）。
- `.auth-backdrop`：v10 去掉蓝图网格；浅色为暖纸白 + 极轻白/蓝/暖红径向光；v10.1（Impeccable radial-halo）**深色改为纯黑 + 极轻中性顶部线性光**（不再用彩色径向光晕）。除此之外全站无渐变，仅图表面积极浅单色渐变（12%→0）。

## 3. 字体

- 无衬线：**Inter Variable**（`@fontsource-variable/inter` 本地打包，近似 SF Pro）→ 回退 `-apple-system / SF Pro Display / SF Pro Text / PingFang SC / Noto Sans SC`；已卸载 Geist Sans。
- 等宽：保留 **Geist Mono Variable**（技术字段/日志/运行名）。
- 页面 `h1`：`32px / 600 / tracking -0.032em / leading 1.08`（详情 28–30px，mono 运行名 26–28px）；描述 15px max 64ch。
- v10.1（Impeccable）：正文/标签不得低于 11px（内容性文本低于 11px 视为无障碍缺陷；服务器行/任务树等在 12px 级别）；占位符用完整 `muted-foreground`（不用 /80），所有功能性 muted 文本不使用 /70-/80 透明度。
- 卡片标题 17px/600 tracking -0.018em；正文/表格 14px；label 13px/500；说明 12–13px；**避免满屏 10–11px**；数字 `tabular-nums`，标题 `text-balance`，描述 `text-pretty`；省略号 `…`；仅技术字段用 mono。
- 空格与节奏：页面根 `p-6 lg:p-8`（Dashboard `px-8 py-6`），区块 `gap-6`；Card `py-6` + `--card-spacing 6`（sm 4）；大标题与内容之间用留白而非更多容器。

## 4. 壳层与登录

- **AppLayout**：220px 玻璃侧栏（`bg-sidebar/75 backdrop-blur-2xl` + hairline；collapsible icon 56px）；品牌 = 28px **反相单色 T 瓦片**（浅色黑底白 T / 深色白底黑 T）+ Taskpps 14px/600；导航 34px 行、16px 单色图标、13px 文字、**未选中 muted-fg / 选中中性 wash + 前景色（无蓝色/无左侧条）**；无“工作台”小标题；底部圆形头像 + 昵称 + 安静身份行 + 用户菜单（aria `用户菜单：…`、退出登录）。
- **顶栏 52px**：玻璃（`bg-background/70 backdrop-blur-xl`）+ hairline；左：圆形 ghost 折叠按钮（Lucide `PanelLeftClose/Open` 17px，aria `收起侧栏/展开侧栏`、Tooltip）+ 极简面包屑（`Taskpps / 当前页`，保留 Taskpps 链接）；**移除数字时钟**；右：仅圆形 ThemeToggle。
- 保留 skip link / `<main id="main-content">`、所有导航名与 `aria-current`、折叠态、`切换主题` 三态菜单、退出登录/缓存清理。
- **登录**：`.auth-backdrop` 柔光 + 居中 420px；反相黑白 T 瓦片（40px）+ Taskpps 17px/600；`Card.login-card`（22px 圆角、毛玻璃、float 阴影）；标题 28px/600；Tabs 为 Apple 胶囊分段；输入 h-11 rounded-2xl 填充式；主按钮全宽 h-11 黑/白胶囊；保留全部 label/role/redirect 安全/注册预填/401/409/网络 toast/30 天免登录/ThemeToggle。
- **v13（2026-12-23，品牌 icon + slogan 定稿）**：字标从 T 改为 **B1 Step**（一条连续管线经两次 90° 转折，24 格笔画 4.8）；登录 40px 瓦片内 30px 字标、侧栏 28px 瓦片内 20px 字标；favicon 32px 瓦片内字标缩放 1.15 并跟随 `prefers-color-scheme`（浅色黑瓦片白字标 / 深色白瓦片黑字标）。Slogan 改为“编排，不必大费周章。/ Orchestration without ceremony.”（登录页页脚与 README 首句）；其余布局、配色、字体与组件不变。

## 5. 公共组件（v10 重点）

| 组件 | 规格 |
|---|---|
| `Button` | **胶囊** `rounded-full`；default 36 / sm 32 / xs 28 / lg 44；`icon` 36、`icon-sm` 32、`icon-xs` 28；default 黑/白实心，outline 透明+hairline，secondary 灰填充，ghost wash，destructive 软红，link Apple 蓝；无阴影；focus ring 3px 蓝/30；active scale .98；保留 `asChild`/`data-icon` |
| `Input` / `Textarea` / `Select` / `InputGroup` | **填充式** 40px（登录 44px）：`bg-secondary/70` + 透明边框；hover 深一档；focus 白/卡面 + 蓝边 + 3px 蓝 ring/20；`rounded-xl`（登录/部分胶囊 rounded-2xl/全圆）；Select 弹层 2xl、内边距 6、毛玻璃 |
| `SearchField`（新） | 官方 InputGroup 胶囊：搜索图标 + 受控输入 + 有值显示 X 清除；`clearLabel` 可配（清除搜索/清空搜索/清除筛选）；高度 36；不做 debounce |
| `SegmentedControl`（新） | Apple 分段：灰胶囊轨道（`bg-secondary p-0.5`）+ 可换行；项 `rounded-full`，`data-[state=on]` 卡面白/黑 thumb + soft 阴影 + 前景色；支持 sm/md、图标对象；基于官方 ToggleGroup 单值模式，保持始终有选中值；2–5 选项统一使用 |
| `Tabs` / `ToggleGroup` | Tabs 默认变体改 Apple 胶囊分段（h-9 轨道 + h-8 thumb）；line 变体保留给页面内 tab；ToggleGroup 基础改为胶囊轨道/项，旧 `ghost` 兼容 |
| `Card` | `rounded-2xl border border-border/80 bg-card`；padding 24px（sm 16）；几乎无阴影（`dark:shadow-none`）；标题 17/600；描述 13px；Footer border-t 透明底、py-4；避免 Card 内再套 Card |
| `Table` | 无灰底表头；`TableHead h-11 px-4 text-[12px] muted`；`TableCell px-4 py-3.5 text-[14px]`；行高 50–56；hairline `border-border/60`；hover `accent/60`；数字/耗时右对齐 mono |
| `StatusBadge` | 默认 **7px 小色点 + 13px 语义文字**（无底色/无边框）；`pill` 可选也只描边极轻；running 点 pulse + reduced-motion 停止；错误原因 Tooltip/键盘可聚焦保留 |
| `Badge` | 胶囊；仅中性/极少语义；状态不再用彩色底胶囊 |
| `PageHeader` | 32px/600 tracking -0.032em + 15px 描述 + 可选页内 breadcrumb；`gap-5`；无装饰图标 |
| `MetricCard` | 重写为**无 Card/无 icon 瓦片的安静指标单元**：12px muted label、32px semibold tabular 数字、12.5px hint/detail；保留 `data-testid`/`data-stat` 透传与 `stat-skeleton` loading |
| `EmptyState` / `ErrorState` | Empty 无虚线重框/无彩色 icon 底；图标 44px 中性灰圆；标题 15/600、描述 13；ErrorState 官方 Alert 软红 + pill 重试 |
| `Dialog` / `AlertDialog` / `Sheet` | 弹层 26px 圆角（Sheet 侧边全高）；`bg-popover/95 backdrop-blur-xl` + border + float 阴影；overlay 黑 30%/65% + 3px blur；标题 20px/600；footer 透明底 + 胶囊按钮；表单固定头/滚动体/按钮条、错误 Alert、pending 逻辑保留 |
| Dropdown/Select/Popover/Tooltip | 2xl 圆角、毛玻璃、float 阴影、来源一致的 13px 菜单项；Tooltip 紧凑；`TooltipProvider` 根部单例 |
| 角色/状态 | 运行/流水线名用前景色 + hover 下划线（不整片蓝）；失败只用红色点/文字 + 极淡行底（v10.1 去侧边条）；标签不再全大写宽 tracking；no-caps 微标签仅 12px muted |

## 6. 页面信息架构

- **仪表盘**：`px-8 py-6 gap-6`；PageHeader + 仅一个安静刷新 ghost 按钮；指标 = **一个 Card 内 4 列 hairline 分隔**（无彩色瓦片/无 badge 墙，保留 `stat-card`/`data-stat`/`stat-value`/`stat-skeleton`）；中部 2/3「运行走势」Card（单色 `--chart-1` 黑/白细线 `strokeWidth 1.75` + 0.12→0 单色浅渐变（e2e 要求 `linearGradient`）、SegmentedControl 近日/近十五次、项目 Select、真实 tooltip/键盘/跳转、图表 200px）+ 1/3 **一张** `OverviewPanel`（项目概览：可点击筛选的真实聚合行、2px 单色进度条 + 成功率/成功失败数；hairline 分隔；状态分布：2 列色点+文本+等宽计数，**无彩色堆叠条**）；最近运行 Card = 5 列（运行/流水线+项目副行/状态/开始时间/耗时），`table-fixed`、失败 2.5% 淡红底（v10.1 去侧边条，只靠红点/文字）、51px 行高、空/骨架/页脚；1440×900 首屏 3 行真实运行（Lead 裁决：视觉气质优先，避免回到 v9 紧凑）。
- **流水线**：列表 `p-8 gap-6`；PageHeader + 刷新 ghost + 黑/白「新建」胶囊菜单；Card 工具条 = `SearchField` 胶囊 + 安静摘要（项目/流水线/YAML 待修复 warning 点+文字）；Table（aria 流水线列表）4 列：名称（折叠/单色图标 15px + 名称 14/500 + mono 路径）/任务/最近运行（StatusBadge 点+文字 + mono 时间/操作人；无运行显示未运行；非法 YAML 仅 warning 图标与入微红底）/操作（触发运行 icon + `更多操作` 菜单）；**删除健康度矩阵、sparkline、SuccessRateChart**；行高 48、分组 32，默认展开 1440 首屏 8 条 + 页脚；弹窗 Create/Register/Folder/Rename/Trigger 用 Web 填充控件/胶囊；详情页 `p-8 gap-6`、30px 标题、页内面包屑、统一动作胶囊（编辑模式/YAML 编辑器/导出/触发运行）。
  - **画布（v10.2，Impeccable nested-cards 修复）**：画布不是内容 Card，而是**全幅工作台表面** `flex-1 overflow-hidden bg-canvas`（无外框圆角/描边/阴影，点阵极淡）；展开的 Pipeline/SubPipeline/PostParent 分组容器只是透明分组（`bg-transparent`、无边框/无底色，保留标题下 hairline 与间距；“Structure should be felt not seen”），**不再与内部任务卡形成 Card 套 Card**；选中只画 Apple 蓝 ring（`ring-2 ring-ring/25`），折叠态保持紧凑小卡；任务节点白/黑卡 + soft 阴影；START/END 安静胶囊 + 6px 蓝点；悬浮**玻璃胶囊工具条**、玻璃 2xl MiniMap/Controls、缩放读数玻璃胶囊；NodePalette 236px 玻璃面板 + SearchField；PropertyPanel 380px Sheet 毛玻璃、字段填充、胶囊按钮；HelpPanel 收起 40px 玻璃胶囊；YAML 编辑高亮用 `--link/--ring`。
- **运行历史**：`p-8 gap-6`；PageHeader + 刷新 ghost/黑白色「触发运行」/ghost 删除历史；Card 顶部**一行 13px 真实统计**（共 N 次运行 · 各状态点+文本+计数 · 成功率；无 ribbon/无堆叠条）+ `SegmentedControl` 状态筛选（全部/运行中/成功/失败/已取消/部分完成，aria + 测试值映射保留）+ 项目/流水线 Combobox + 日期范围 + `SearchField`；Table 6 列：运行（mono 前景色）/流水线+项目·文件副行/状态/开始时间/耗时/操作；行高 56；失败 2.5% 淡红底（v10.1 去侧边条，只靠红点/文字）；保留分页/每页条数/空/无匹配清除/删除确认。
- **运行详情**：`p-8 gap-6`；页内面包屑 + mono 28px 运行名 + StatusBadge 点+文字 + 安静 meta（细进度条+读数、耗时、开始于、任务数）；动作 刷新 ghost/ Debug / Artifacts / 取消；失败 Alert 保留；左任务树 Card（240–256px；头部无装饰、阶段单色 Layers 16、CMD 改安静 11px mono、选中 `bg-accent` + 2px `bg-ring` 左条、保留 tree 角色/键盘/重试/结果页）；右终端日志 Card（保留 `.log-viewer`/深色终端、Geist Mono 12px/20px 行高、任务过滤、级别胶囊多选、搜索胶囊、清空/复制/导出、状态点+文字、虚拟滚动、SSE、复制/导出）；重试版本/产物抽屉用 v10 Sheet/Card。
  - **v12（2026-12-22）任务树与收起态**：任务树降噪为「状态点 + 任务名」主读——阶段行去掉 Layers 装饰图标（chevron + 12px 分组名 + 等宽数量），任务行去掉常驻 `CMD`（非 command 类型在右侧留 `INV/STP/GIT/NEX`），移除树内任务调色细条与竖向 rail 线（日志任务名仍保留 `taskColor` 映射），行高 36→32px、分组间距 8px、结果页与任务分组留 8px 视觉间距；保留选中中性 accent 底 + 2px `bg-ring` 左条、失败红点/红字/错误图标、重试数、右键重试、tree 语义与键盘导航。修复 Radix ScrollArea 隐式 content 的 `display: table` 导致任务树在 246px 视口内被 max-content 撑到 269px 并被裁切的问题（`index.css` 仅对 `.task-tree-scroll` 改回 block，实测 1440/1280 明暗均 `scrollWidth = clientWidth = 246`）。收起态由 44px 空卡改为 40px 全高 rail：图标 + 逐字堆叠的「任务树」标签，整条 rail 是 `显示任务树` 按钮（aria-label + Tooltip 保留），hover/focus 只高亮内容胶囊。
  - **v13（2026-12-23）任务树停靠侧边栏**：用户反馈 v12 仍是浮动卡片/竖排文字 rail，不够像正儿八经的侧边栏且 AI 味重，要求收起后也保留明确切换按钮。改为：页头/失败原因保持 `px-8`，下方工作区横向铺满；展开态 `TaskTree` 移除 Card（无圆角/阴影/浮卡），成为贴靠内容区左缘的全高 `<aside>` 侧栏（`bg-sidebar/60` + `ResizableHandle` 1px `sidebar-border` 右边线，248px、min208/max420 可拖拽），52px 固定头部 = 13px/600 流水线名 + 32px 圆形 `隐藏任务树` ghost 按钮 + 11.5px 阶段/任务统计，树在 ScrollArea 内独立滚动；快照加载占位也用同款侧栏骨架。收起态改为与全局 Sidebar 一致的 56px 图标轨（全高、右边线），仅顶部 52px 头部放一个 32px `显示任务树` 按钮（aria-label + Tooltip 保留，整条 rail 不再可点，无竖排文字）。右侧终端继续保留官方深色 Card，与侧栏间隔 16px、页面右/底留 32px；1440/1280 明暗实测无横向溢出、`scrollWidth=clientWidth=248`、收起/展开按钮 focus-visible 可用。
  - **v14（2026-12-23）失败原因按需浮层**：用户反馈失败原因 Alert 直接占据工作区高度。移除整行失败原因 Alert 与 dismissed 状态；标题行 `StatusBadge` 后保留一个 28px 紧凑 ghost 按钮（`AlertCircle + 失败原因`，仅 failed/partial 且有 error 时出现），点击后 Popover 展示完整原文（`max-h-60` 内滚动、保留换行、长路径 `break-words`）。成功状态即使带历史 error 也不出现入口；错误正文默认不在文档流中，标题行/工作区高度不再被占用（实测工作区顶部从 y=279.5 提前到 195.5，侧栏/终端高度各增 84px）。
- **服务器**：`p-6 lg:p-8 gap-6`；PageHeader 32px + 描述第二行安静统计（在线/离线/总计/更新时间，只出现一次）；动作 = 刷新/探测圆形 ghost + 凭据管理 outline 胶囊 + 新增服务器黑/白胶囊；`SegmentedControl` 全部/在线/离线 + `SearchField`（`清除搜索`）；正文为**项目分组列表行**（折叠项目头 + `Card` 内 `divide-y` 行，约 72px）：状态点 + 单色 Server 图标 + 名称/在线状态 + `agent_id · SSH` mono；地址（IP mono + 系统/架构/版本次行）；执行环境（`/bin/bash`、`ENV`、`排队`，队列 Popover 保留）；最近执行（时间切换、连接/未连接、网络可达/不可达）；操作 icon ghost `主机详情`/`客户端设置` + outline `Web REPL` 胶囊 + `更多操作` 菜单（编辑/删除/部署/更新）；全部弹窗/权限/探测/凭据/REPL 保留。
- **插件**：`p-6 lg:p-8 gap-6`；PageHeader 32px；Card 工具条 = `SegmentedControl` 类型筛选（全部/触发器/通知器/执行器）+ `SearchField`（`清空搜索`）+ 刷新 ghost；干净 Table（aria 插件列表，行高约 58）：名称 14/500 + 摘要 12.5 muted 单行、类型单色图标+中文、版本 mono、官方 Switch、状态点+文本+可聚焦 Tooltip（已加载/仅数据库登记/已崩溃/未加载/已停用/未知原文）、眼睛 ghost `查看详情`；空态 `无匹配的插件` + 清除筛选/清空搜索；CardFooter 安静汇总；详情 Dialog 20px/600 + 单色类型图标、hairline 元数据行、帮助区 + 净化 Markdown prose。

## 7. 优化与可访问性

- 字体：Inter Variable 替换 Geist Sans（Geist Mono 保留）；移除未使用依赖 `@fontsource-variable/geist`；图标继续全 Lucide 单库，删除的自定义图标库不再引入。
- 路由级 `React.lazy` + Vite manualChunks 保持；当前构建 70 assets（新增 Storybook 组件 stories 后为 127 entries）；组件层抽离 `SearchField`/`SegmentedControl`，移除孤儿 `SuccessRateChart`、旧 `ProjectOverviewCard`/`StatusDistributionCard` 与 dashboard 私有 `StatCard`。
- Web Interface Guidelines：main landmark + skip link、aria-label（折叠/主题/搜索清除/图标操作）、原生 button/link/table/dl、focus-visible 蓝 ring、键盘可达表格行/树/Tabs/ToggleGroup、tabular-nums、`…`、truncate/min-w-0、reduced-motion 下停 pulse；无 console error/横向溢出。
- 真实数据：全部概览、项目/状态分布、运行统计、服务器/插件来自真实 API；无 mock/伪造趋势；用户允许后端/客户端改动，本轮信息架构用现有真实 API 即可支持，未做接口改动。

## 8. 验收与验证（最终，2026-12-18）

- `npx tsc --noEmit`：0 error；`npm run lint`：0 error / 22 既有 warning（react-refresh/only-export 等）。
- `npm run test`：**136 files / 1405 tests 通过**；`npm run test:e2e`：**17/17 通过**（对重建后 Docker 26522）。
- `npm run build`：成功（70 assets）；`npm run build-storybook`：成功（127 entries，新增 SearchField/SegmentedControl/v10 组件速查 stories）。
- Docker：`taskpps-review:latest` 最终 image **`53c900154d6d`**（约 231.8 MB），healthy，资源 `index-BXyTU81x.js` / `index-BkFqxPQn.css`；seed 幂等 exit 0（项目 2 / 流水线 13（合法 12 + 非法草稿 1）/ 运行 24（success 18 / failed 3 / partial 2 / cancelled 1 / running 0）/ Agent 4（local-agent 在线）/ 插件 6（启用 3 / 已加载 5））；旧 26521 仍 200。
- 最终截图 `docs/review/screenshots/final/` 16 张（8 页 × light/dark，对 26522 重建后 Docker）：0 横向溢出 / 0 console error；状态/弹窗/1280/迭代截图见 `docs/review/screenshots/round5/`（80 张）。
- **Impeccable 终检（用户要求“最后用 impeccable 过一遍”）**：`/home/admin/.impeccable/bin/0.1.27/impeccable detect` 首轮扫 16 页面态（7 页 + 登录 × light/dark）发现 44 条（29 warning + 15 advisory）：low-contrast 25、undersized-ui-text 12、nested-cards 2、side-tab 2、tiny-text 2、radial-halo 1；全部逐项修复后，对最终 Docker 重扫 **16/16 页面态 0 findings**，`/login` URL 直扫 0 findings（证据 `.debug/round5/impeccable/final2-*.json`；详情 `docs/review/round5-impeccable.md`）。
- 未 commit / 未 push：HEAD 仍 `dffaf29`，全部改动留在工作区（`git status` 262 项）。

## 9. v13 流水线画布（n8n 式编辑器，2026-12-21）

> 用户要求把 pipeline YAML 的可视化渲染做成 n8n 风格，并在确认的 A/B/C 方案中选择 **C（完整 n8n 编辑器体验）**。真实参考：在 10.98.72.23 临时同镜像 `n8nio/n8n:2.45.6` 影子实例实拍 5 张（`docs/review/screenshots/round6/reference-n8n/`），研究后已清理临时容器/数据卷，未动线上 n8n（5678/56788）。审计与验收见 `docs/review/round6-audit.md`。

- **方向**：画布从 TB 文本卡片改为 **LTR（左→右）** 图标瓦片节点语言；页面壳层、v10 暖中性 token、字体与公共组件保持不变，不引入 n8n 品牌色/依赖。
- **节点（`NodeTile`）**：80px 圆角瓦片（`rounded-[22px]`、`bg-card`、发丝边、轻浮层阴影）+ 居中 32px 任务类型图标（`TASK_TYPE_META.colorClass` 复用 `--chart-*` 分类色）+ 瓦片下方 14px/600 名称 + 12px muted 单行摘要（title 全文）。`when` 条件为瓦片右上角 11px「when」角标（sr-only 条件全文 + title）。选中 ＝ 系统蓝 4px 柔环 + 浮层阴影；hover 轻微上浮。Start/End ＝ 64px 瓦片（Play/Square，START 带 6px 蓝点）+ 下方 START/END 标签。Task/PostChild 尺寸 116×128（`nodeMetrics`）。
- **分组**：SubPipeline/PostParent 仍为透明分组 + 36px 标题栏（图标 + 13px/600 名称 + 12px 顺序/并行文本 + 折叠按钮 + 标题下 hairline），选中 2px 蓝 ring；Pipeline 根容器完全透明（sr-only 标题），消除与页面 h1 重复的标题与 Card 套 Card。折叠态为 220×48 小卡（保留 NodeResizer；任务瓦片同样保留 resize 契约）。
- **端口与连线**：端口常显 12px 白底圆点（1.5px `--edge` 边框，左 in / 右 out / 右 75% post），hover/选中加系统蓝柔环；只读仍保留锚点但透明。连线统一贝塞尔（`type: 'default'`）+ 8px 箭头；隐式边短虚线、跨容器边主色虚线（v10 既有语义保留）。
- **画布 chrome**：16px 点阵（`size 1.2`、`--canvas-dot`）；左下横向玻璃缩放工具条（React Flow Controls）+ 缩放读数（紧邻右侧）；右下 160×100 玻璃 MiniMap；右上竖排 icon-only 玻璃工具条（自动布局/适应窗口/导出为图片，Tooltip + aria-label）；底部居中「执行」胶囊主操作（黑/白 primary，与页头「触发运行」共用 dirty 守卫 handler）；「有未保存的修改」状态胶囊在右上。
- **节点悬浮工具条**：React Flow `NodeToolbar`（portal 到 `.react-flow__renderer`，故不再用父节点 hover 选择器隐藏；默认随节点选中渲染）——属性（Pencil）/添加下一步（Plus，仅任务）/删除（Trash2），aria-label 完整，只读不渲染。编辑模式单击仅选中，双击 / 工具条 / 右键「属性」打开 NDV。
- **左侧节点面板（`NodePalette`）**：编辑模式移到画布左侧 252px，行内 28px 图标瓦片 + 名称/说明两行；保留搜索/清空/分类折叠/拖拽 dataTransfer 协议与原有 aria 名称。
- **Add next**：`AddNextNodeDialog`（Dialog 460px，SearchField 过滤四类任务 CMD/STEPS/PLUGIN/INVOKE）→ 在当前子流水线创建唯一命名任务 + explicit 源→新边 + `layoutGraph` 自动布局 + dirty + success toast；节点坐标不持久化（YAML 仍唯一事实源）。
- **三栏 NDV（`PropertyPanel`）**：Dialog `1120×704`（`h-[min(760px,calc(100vh-96px))] w-[min(1160px,calc(100vw-160px))]`），左输入（真实上游依赖：edges + `depends_on`；when 条件；Post 触发时机）、中参数（原 RHF/zod 表单 + 分组 + 校验 + 删除/取消/确认，字段与 aria 不变）、右输出（真实下游任务 + 节点字段：类型/超时/重试/失败处理/执行方式）。不伪造运行期 input/output 数据。
- **fitView**：`getCanvasFitOptions` 更新为 padding 0.05 / maxZoom 1.15 / 典型 minZoom 0.7 / >14 节点 0.5 / >24 节点 0.12；1440 查看 90%，1440 编辑（左侧面板占宽）70%，1280 查看 77%、编辑 70%（可平移）。
- **验收**：`tsc` 0 error；lint 0 error/22 既有 warning；build 成功（`index-DmQ0L_2u.js` / `index-DalfoRwF.css`）；`vitest src/features/pipelines` 56 files / 680 tests 通过；`playwright e2e/pipeline-detail.spec.ts` 1/1 通过；Docker `taskpps-review:latest` 重建 `502eb48cef35` healthy；最终截图/证据 `docs/review/screenshots/round6/final/`（12 张 + `visual-evidence.json`，`verify-visual-evidence.mjs` ok，0 溢出 / 0 console error）。

## 10. v14 画布连线/Handle/点击属性框修复（2026-12-21，用户反馈）

> 用户指出"箭头不对、节点间连线要好好测下优化下、N8N 点击每个 node 应有属性框，现在点了没反应"。重新实测 n8n 2.45.6 连线（`.debug/n8n-ref/round7/`），完整记录见 `docs/review/round7-audit.md`。

- **几何**：节点盒宽=瓦片宽（Task/PostChild 80×128、START/END 64×96），标签 116px 居中溢出（容器 padding 18 对齐）；`rankSep` 44、`nodeSep` 20；Handle 在瓦片中心（Task y=44、post y=64；START/END y=36；容器 post `calc(50%+18px)`）。新增 `WORKFLOW_TILE` 常量。
- **连线**：新增 `WORKFLOW_EDGE`（strokeWidth 2、箭头 12.5、marker strokeWidth 2）与 `workflowArrow(color)`，替代所有 1.5px/8px 旧箭头；隐式边虚线 `5 4`，跨子流水线边改中性灰虚线 `6 4`（不再是黑色高对比虚线）。
- **START/END**：`yamlToNodes` 生成 `edgeType:'display'` 展示边直连根子流水线入口任务 / 叶子子流水线出口任务；`nodesToYaml` 跳过 display 边；空流水线回退旧 `start→pipeline→end` 骨架边。布局 lift 语义不变。
- **分组**：SubPipeline/PostParent 展开态加 `border-border/60` 圆角细框（背景仍透明），跨组箭头锚定到分组框边缘。
- **点击属性框**：编辑模式单击节点即打开可编辑三栏 NDV（双击保留）；查看模式单击任意节点打开只读 NDV（表单 disabled、无保存/删除、只有关闭）；START/END 与 Post 容器显示只读说明而不是空表单；`onPointerDownOutside` 防止单击打开后双击第二下关闭弹层；依赖名 START/END → "开始节点/结束节点"。
- **验收**：tsc 0 error；lint 0 error/22 既有 warning；`vitest src/features/pipelines` 57 files/689 tests；`playwright e2e/pipeline-detail.spec.ts` 1/1（新增真实浏览器连线/Handle 对齐/点击属性框断言）；Docker `taskpps-review:latest` `0cc61db4ec99`；最终截图 `docs/review/screenshots/round7/final/`（12 张 + visual-evidence.json ok，0 溢出/0 console error）；1440 查看缩放 99%、最短边 32 flow px、Handle 对齐误差 0px。

## 11. v15 统一编辑模式：合并「编辑模式」与「YAML 编辑器」（2026-12-21，用户反馈）

> 用户反馈：「pipelines 的 page，编辑模式和 yaml 编辑器应该合起来吧？」完整审计与方案见 `docs/review/round8-audit.md`，现状/结果截图在 `docs/review/screenshots/round8/`。

- **模式语义**：查看模式严格只读，移除独立「YAML 编辑器」按钮与 40% 并排侧栏；顶栏仅「编辑模式 / 导出 / 触发运行」。编辑模式成为唯一编辑工作区：顶栏 `SegmentedControl`（`aria-label="编辑视图"`，选项「画布」Workflow 图标 /「YAML」Code 图标，Apple 灰轨道 + 白/黑选中胶囊）+「查看模式」outline +「保存」default（仅 unified dirty 可点）+「触发运行」default。文件模式（`_file_/*` 非法 YAML 草稿）保留原全宽编辑器与「关闭编辑器 / YAML 编辑器」开合、编辑器内保存按钮。
- **工作区与同步**：画布工作区沿用 v13/v14（NodePalette 252px + n8n 画布 + 三栏 NDV）；YAML 工作区为全宽 Card（yamlEditor 标题+文件路径、raw_content 原文/注释、错误 Alert、变量悬浮、Ctrl+S），**工具栏隐藏重复保存按钮**（`showSaveButton`）。画布有修改切 YAML：先 `nodesToYaml → pipelineToYaml` 写入草稿并置 dirty；YAML 有修改切回画布：先 `flushValue()` 冲刷 300ms debounce 再解析，非法则留在 YAML 并 toast 阻止切回，合法则以解析结果重建画布（保留注释的草稿切回 YAML 不丢）。
- **单一草稿/保存/守卫**：进入编辑模式从磁盘 `raw_content`（缺失回退 `pipelineToYaml`）生成干净草稿；`editorDirty || yamlDirty` 统一驱动标题「未保存」红点、保存按钮、退出确认（`exit-edit`）、触发运行确认（文案改为「存在未保存的修改…画布与 YAML 中未保存的修改不会被包含」）、beforeunload；保存成功后两者与 `markClean` 同步清零。YamlEditor 新增 `flushValue()`（同步冲刷 debounce 返回当前文档）、`showSaveButton`、`onDirty`（输入即时脏但外部 value 同步不误报）、MutationObserver 主题与延迟加载保持。
- **验收**：tsc 0 error；lint 0 error/22 既有 warning；`vitest src/features/pipelines` 58 files/692 tests 通过（新增 `unifiedEdit.test.tsx` 6 用例 + YamlEditor flush/showSave/onDirty 3 用例）；`playwright e2e/pipeline-detail.spec.ts` 与 `pipelines.spec.ts` 4/4 通过；build 成功（`index-Z7-Cc3i_.js` / `PipelineDetailPage-DSxiTOTH.js` / `YamlEditor-xxf65a4W.js`）；Docker `taskpps-review:latest` 重建 `7f2f8d509a64` healthy；26522 真实截图 `docs/review/screenshots/round8/final/` 14 张 + `visual-evidence.json`（14 checks / 17 files，`verify-visual-evidence.mjs` ok）+ `metrics.json`：1440/1280 light/dark 0 横向溢出、0 console error；1440 编辑 YAML 面板 1100×667（CodeMirror 1098×617），分段控件 137×36，查看模式无 YAML 入口。

## 12. v16 编辑模式画布与 YAML 并排实时渲染（2026-12-21，用户追问）

> 用户反馈：「就不能一边看画布 一边编辑渲染吗？」—— v15 的互斥「画布 / YAML」分段切换不满足“边看画布边编辑渲染”；完整审计见 `docs/review/round9-audit.md`，截图在 `docs/review/screenshots/round9/final/`。

- **布局**：编辑模式默认并排显示画布 + YAML（页头提供「隐藏 YAML / YAML 编辑器」开关，不再用分段切换工作区）；使用官方 `ResizablePanelGroup` 分栏，默认画布 72% / YAML 28%（v4 尺寸用字符串百分比），可拖拽宽度；YAML 面板打开时隐藏节点面板与帮助面板（全局状态保留，折叠 YAML 后恢复 v14 布局）；`onLayoutChanged` 与开合 YAML 时递增 `canvasRevision` 作为画布 key，确保 React Flow 在新宽度下重新 fitView（1440 分栏画布 832px 75% 完整显示 13 节点 0 裁切）。
- **双向实时同步**：
  - YAML → 画布：合法 YAML 解析成功即调用 `applyPipelineToCanvas`（canonical 变化才重挂画布并更新 `editNodes/editEdges`），仅改注释不重挂保留视口；非法 YAML 保留上次有效画布、`readOnly` 锁定编辑并在画布顶部显示「当前 YAML 非法，画布展示的是上一次有效版本」横幅（可关闭，错误变化自动恢复）；修复后自动解除。
  - 画布 → YAML：`handleGraphChange` 用 `nodesToYaml → pipelineToYaml` 实时写回 `yamlText` 并标脏；通过与上次 canonical 对比跳过折叠/展开等无 YAML 变化的回调，保留草稿原文与注释；CodeMirror 外部 value 同步由 `externalSyncRef` 守卫不反向触发 onChange；折叠 YAML 前 `flushValue()` 冲刷 debounce。
- **统一保存/守卫**：编辑模式保存统一冲刷 YAML 草稿（面板开合均生效）；画布与 YAML 间任意 dirty 驱动标题「未保存」、保存按钮、退出确认、触发运行确认与 beforeunload；画布序列化错误在保存前 toast 拦截；查看模式仍严格只读无 YAML 入口，文件模式不变。
- **验收**：tsc 0 error；lint 0 error/22 既有 warning；`vitest run src/features/pipelines` 58 files/692 tests 通过（`unifiedEdit.test.tsx` v16 6 用例覆盖并排/折叠/双向同步/非法只读/保存冲刷/守卫）；`playwright test e2e/pipeline-detail.spec.ts e2e/pipelines.spec.ts` 4/4 通过（真实浏览器验证 YAML 替换实时渲染新节点、非法 YAML 横幅与上次有效画布、面板折叠恢复节点面板、属性改名实时写回 YAML、退出确认丢弃）；build 成功（`index-BXjCMSIL.js` / `PipelineDetailPage-e0rq9d7g.js` / `YamlEditor-BGxQ2ent.js`）；Docker `taskpps-review:latest` 重建 `b15e971dcd4a` healthy；`docs/review/screenshots/round9/final/` 14 张 + `metrics.json`（1440/1280 light/dark 0 横向溢出 / 0 console error；1440 并排画布 832×667、YAML 323×667，1280 画布 716×567、YAML 279×567）+ `visual-evidence.json`（`verify-visual-evidence.mjs` ok）。已知边界：1280 编辑模式 `minZoom=0.7` 下 START/END 边缘约 13px 需微平移/拖宽（与 v14 编辑画布既有行为一致）。

## 13. v17 精简编辑画布端口圆点（2026-12-21，用户反馈）

> 用户反馈：「这圆点你看看 也太多太密了，为啥这么多？demo 的我理解 有进又有出，但是为啥像 demo 右侧有4个？一组 demo 的 一组 END 的？」完整审计见 `docs/review/round10-audit.md`，前后截图在 `docs/review/screenshots/round10/`。

- **根因**：`WorkflowHandle` 12px 白点 + 编辑模式 CSS 全量常显；Task、SubPipeline、根 Pipeline 都渲染 `in/out/post` 三端口（种子流水线共 35 个可见圆点）。Task 的 `post` 在 YAML schema 中不存在（`nodesToYaml` 仅支持 SubPipeline/Pipeline → PostParent）；根 Pipeline 是 sr-only 全画布包络（端点落在画布边界像多出一组）；未配 post 的分组也常显 post 叠加在 out 下方 18px。
- **修复**：Task 仅保留 `in/out`（2 端口，删除 task 级 post）；SubPipeline `post` 按 `data.hasPost`（yamlToNodes 依据 `sub.post` 钩子派生）决定常显，否则加 `workflow-handle-secondary` 默认 `opacity:0 + pointer-events:none`，仅节点 hover / focus / 选中 / 拖线时显形；根 Pipeline 三端口 `hidden`（保留 DOM 锚点但始终透明不可连）；端口尺寸 12→10px。START/END 与 Post 容器各 1 端口保持不变。
- **结果**：种子流水线可见端口 35→22（DOM 28 = 22 可见 + 3 分组次要 post + 3 根隐藏）；demo 单任务分组可见端口 11→6，demo 右侧由 4 点降为 2 点（live-task.out + demo.out），hover demo 时 post 次要端口才显形（6→7）；每个任务右侧 2→1、每个无 post 分组右侧 2→1、根容器 3→0。
- **验收**：tsc 0 error；lint 0 error/22 既有 warning；`vitest run src/features/pipelines` 58 files/693 tests 通过（更新 containerValidation/portBehavior/edgeRendering 并新增 boundary hasPost 断言）；`playwright test e2e/pipeline-detail.spec.ts e2e/pipelines.spec.ts` 4/4 通过（新增 Task 端口数=2、无 task post、分组 post 次要 opacity=0、根端口隐藏）；build 成功；Docker `taskpps-review:latest` 重建 `4acd58fc04d6` healthy；`docs/review/screenshots/round10/final/` 15 张 + `metrics.json`（totalHandles=28 / visibleHandles=22 / secondary=3 / hidden=3，1440/1280 light/dark 0 溢出 / 0 console error）+ `visual-evidence.json`（15 checks，`verify-visual-evidence.mjs` ok）；修复前截图归档 `round10/before/`。

## 11. v15 画布全组件实测修复（2026-12-21，用户要求"所有组件实测"）

> 用临时全组件流水线（Task 4 类型 + SubPipeline 顺序/并行 + PostParent 与 on_fail/on_success/always + START/END + Pipeline）与 12 条有效种子流水线、1 条非法草稿，对 26522 做真实 Chromium 逐组件验收（31/31 项）。完整记录见 `docs/review/round8-audit.md`、证据 `docs/review/screenshots/round8/visual-evidence.json`。

- **实测发现的 3 个缺陷**：① `SearchField` 默认 `sm:w-72` 让节点面板搜索框在宽屏溢出到画布，清空按钮被画布拦截无法点击；② 展开容器 CSS `min-w-[220px]` 大于布局计算宽度，Post 容器内层实际宽 160px 而 React Flow 计算框仅 84px，盖住 END 节点导致点击超时；③ 节点面板 CMD/STEP/PLUGIN/INVOKE 原子卡片无法直接拖入 SubPipeline（R5 拒绝），落在已有 Task 上则生成嵌套 editorTask，`layoutGraph` 把外层 Task 当容器撑大到 116×200 并遮挡相邻节点。
- **修复**：`SearchField` 去掉默认宽度，由调用方显式传 `sm:w-*`；SubPipeline/PostParent/Pipeline 去掉 CSS `min-w-[220px]`；`layoutGraph` 为 SubPipeline/PostParent 在 `computedSizes` 中预留 220/160 最小宽度（标题截断与相邻节点避让同时解决）；`validateDrop` 移除 `task` 父上下文并放开原子卡片直接进 SubPipeline，节点面板 Task 卡片移到"基础任务"、文案改"通用任务"。
- **同步回归测试**：`nodePalette.test.tsx`（搜索框宽度）、`edgeRendering.test.tsx`（容器 CSS min-width）、`layoutGraph.test.ts`（窄容器最小宽度与根层不重叠）、`validateDrop/bug36/bug42/bug42-repro` 更新为 v15 单瓦片 Task 拖放语义（原子与 Task 同级）。
- **验收**：真实浏览器 31/31 通过（12 种子 + 非法草稿 + 临时全组件：查看/编辑、浅/深、1440/1280、搜索/清空/折叠、全部 5 张可拖卡片真实拖拽、Add next 4 类、三栏 NDV 逐组件、子流水线/Post 折叠、右键菜单、拖动/自动布局/缩放/适应、导出 PNG、保存+刷新、YAML 编辑器）；tsc 0 error、lint 0 error/22 既有 warning；全量 vitest 138 files/1414 tests（c129343）+ 最终提交 pipelines 套件与布局回归通过；全量 e2e 17/17 通过（隔离构建）；build 成功；已部署验证镜像 `358f9bee0a86`（26522 当前镜像由并行任务重建，含本轮提交与统一编辑改动）；`verify-visual-evidence.mjs` ok（27 files）。

## 14. v18 移除编辑模式，直接编辑 + 手动保存（2026-12-21，用户反馈）

> 用户反馈：「N8N 不需要专门的编辑模式吧？我们也是，可以直接编辑？然后手动保存？」—— 在 v16（画布 + YAML 并排实时渲染）基础上彻底移除「编辑模式 / 查看模式」切换。

- **打开即编辑**：删除 `editMode`、`enterEditMode`、`exitEditMode`、`handleToggleEdit` 与「编辑模式 / 查看模式」按钮；页头只保留「隐藏 YAML / YAML 编辑器」「保存」「导出」「触发运行」。详情页首次加载/路由切换时自动用磁盘原文 `raw_content` 重置 YAML 草稿，并用 `yamlToNodes` 初始化画布节点与连线（`yamlSourceRef` 防重入，保存后的 refetch 不覆盖当前草稿）。
- **布局**：默认并排画布 + YAML（`ResizablePanelGroup` 72/28 可拖拽，`canvasRevision` 重挂 fitView）；YAML 面板打开时隐藏节点面板与帮助面板，折叠后恢复（节点面板可拖拽/添加节点；帮助面板示例/变量参考仍可用）。
- **手动保存 / 草稿**：画布与 YAML 共享唯一页头「保存」（dirty 才可点）与 `Ctrl+S`；改动仅进前端草稿（未保存标记 + beforeunload 守卫），保存成功才清 dirty；YAML 折叠/展开保留草稿、不弹退出确认；触发运行在 dirty 时先确认「使用服务器已保存版本」；非法 YAML 保留上一次有效画布并锁定编辑；文件模式（非法草稿）保持原有编辑器与文件保存流程。
- **只读属性框移除**：查看模式不再存在，点击任意节点始终打开可编辑三栏 NDV（START/END 与 PostParent 仍为只读说明，无保存表单）；`PropertyPanel` 的 readOnly 能力保留给组件测试与复用。
- **测试同步**：重写 `unifiedEdit.test.tsx`、`yamlDraft.test.tsx` 为直接编辑契约；更新 `PipelineDetailPage.rawContent/ux.test.tsx`、`bug39.test.tsx`、`triggerGuard.test.tsx`、`yamlSaveFlow.test.tsx` 与 `e2e/pipeline-detail.spec.ts`（覆盖无编辑/查看按钮、初始并排、画布+YAML 实时联动、折叠保留草稿、改名实时写回、真实点击保存/刷新持久化）。验证：`tsc` 0 error；lint 0 error / 22 既有 warning；`vitest src/features/pipelines` 58 files / 693 tests 通过；全量 e2e **17/17 通过**（对 dev 构建）；真实浏览器临时流水线验证「打开即编辑 → 点节点改名 → 未保存时后端不变 → 点保存落盘 → 刷新仍显示改名后节点、保存按钮禁用、无 console error」；Docker 重建见提交后验证记录；截图与 `visual-evidence.json` 见 `docs/review/screenshots/round11/final/`。

## 15. v19 节点卡片/文字加宽 + 改画布后保存修复（2026-12-22，用户反馈）

> 用户反馈：「can we more wide ? node display so yongji」以及「and after i changed the huabu, save meet internel error!」；经确认选择**加宽节点卡片/文字**。完整记录见 `docs/review/round12-audit.md`，截图/回执在 `docs/review/screenshots/round12/final/`（对比基线 round11）。

- **节点加宽**：`nodeMetrics.ts` 中 Task / PostChild 节点盒宽 80→104（瓦片 80×80→104×80，图标仍居中）；标签宽 116→140；标签溢出仍为 (140-104)/2=18，与 `WORKFLOW_LAYOUT.padding=18` 对齐，容器宽度自动随内容增长。Handle 垂直中心与 post 端口 y 不变（44/64），水平贴瓦片边缘；START/END 保持 64×64。
- **fitView**：节点加宽后典型流程在 1440×900 + YAML 并排需要约 0.66、1280×800 需要约 0.58；若 minZoom 仍为 0.7 会把 START/END 裁出画布（1440 约 5px、1280 更明显）。典型流程图 `minZoom` 0.7→0.58，1440 实际 fit≈66%（瓦片屏幕 68.6px，比旧 80×0.75=60px 宽约 14%；标签 92.3px vs 旧 87px）、1280 实际 fit≈58%（瓦片 60.3px，整图完整显示）；medium 0.5 / crowded 0.12 不变。
- **改画布后保存失败（两个具体缺陷）**：
  1. `nodesToYaml` 对空 SubPipeline 直接报「SubPipeline "..." 不能为空」并返回 null，导致画布上新增空分组、或把某组任务删空后点保存只出现前端 toast、无写盘。v19 允许空分组（后端 `PipelineLoader`/Pydantic 接受 `tasks: []`），先保存草稿、之后可继续补任务。
  2. 允许空分组后发现 `pipelineToYaml` 的 `stripDefaults` 会把空数组整个删掉，输出缺少 `pipelines[].tasks`，后端返回 400 `Field required`（提示 pydantic 校验错误）。v19 在清理后为每个 SubPipeline 显式保留 `tasks` 数组（空数组也输出），其余裁剪规则不变。
  - 真实浏览器验证：临时流水线 `demos/_round12-save-evidence.yaml` 在 YAML 并排下右键添加空 SubPipeline → 保存 PUT 200 → 删除 demo 最后一个任务 → 保存 PUT 200 → 刷新后两个空分组与 `tasks: []` 仍在、保存按钮禁用；临时流水线已删除。
  - 说明：用户反馈时段 26522 容器访问日志中没有到达后端的 PUT/500；本轮复现到的是上述前端校验阻断（无请求）及补丁后暴露的后端 400。若用户看到的是另一条错误文案（如 `Internal Server Error`），仍需提供 toast 原文/流水线名进一步定位。
- **测试与验收**：`npx tsc --noEmit` 0 error；`npm run lint` 0 error / 22 既有 warning；`vitest run src/features/pipelines src/utils/__tests__` **66 files / 780 tests 通过**（更新 layoutGraph/bug46/boundary/errorHandling/redesign 断言，新增节点 104×80 + 140 标签测试与空 SubPipeline `tasks: []` 序列化断言）；全量 e2e **17/17 通过**（生产 26522 部署镜像）；`pipeline-detail` e2e 1/1；Docker `taskpps-review:latest` 由 commit `1dbe8af` 重建 **`962aa303ad6d`** healthy；`round12` 8 项视觉/交互检查 + `visual-evidence.json`（`verify-visual-evidence.mjs` ok，13 files）；1440/1280 light/dark 均 0 横向溢出、0 console error、START/END 完整显示。

## 16. v20/v21 端口语义与节点组件对齐 n8n（2026-12-22，用户反馈）

> 用户反馈：「N8N 应该不是靠这个圆点 代表输入输出吧？」「你写的组件实在是太丑了， 你不行就直接抄N8N 的吧？」—— 本轮停止自创节点样式，按 n8n 官方文档、源码与官方示意图重做。参考与证据见 `docs/review/round13-audit.md`、`docs/review/screenshots/round13/`。

- **先核对参考（不是凭印象）**：
  - n8n 官方文档 [Connect nodes together](https://docs.n8n.io/build/understand-workflows/workflow-components/connect-nodes-together)：右侧灰色圆点（或 Add node 方形 +）拖到左侧灰色矩形建立连接。
  - n8n 源码 `CanvasHandleMainInput.vue`、`CanvasHandleMainOutput.vue`、`CanvasHandleDot.vue`、`CanvasHandlePlus.vue`、`_canvasHandleStyles.scss`：输入渲染 target dot、输出渲染 source dot，并在未连接时叠加 24px 方形 +；`CanvasNodeDefault.vue` / `_canvasNodeStyles.scss` / `nodeViewUtils.ts`：默认节点 `GRID_SIZE=16` → **96×96**、`radius--lg`（8px）、**1.5px** 低对比边框、无大阴影、图标 40/48px、名称/摘要放在卡片下方（名称最多 2 行，摘要 1 行省略）、trigger 节点左 36px 大圆角。
- **端口（v20）**：删除左右同款 10px 白底圆点。输入（target）= 左侧 5×12 竖向灰色小矩形（圆角 2px）；输出（source）= 右侧 11×11 灰色圆点；外层 Handle 仍是 **16×16 透明命中区**（不改变边的锚点坐标）并设 `z-index:2` 避免被卡片盖住；填充 `--muted-foreground`，hover 缩放 1.25 + 系统蓝柔环。次要 post 端口仍 hover/选中/拖线才显形；只读/根容器隐藏契约不变。
- **节点组件（v21）**：Task/PostChild 卡片改为 n8n 默认节点 **96×96**、`rounded-[8px]`、`border-[1.5px] border-border`、无 iOS 式悬浮位移/大阴影、图标 40px；名称在卡片下方 14px/medium 可折 **2 行**（line-clamp-2 + min-h-10，完整文本在 title），摘要 12px 单行省略。标签宽 140（考虑 YAML 并排的紧凑度，n8n 默认是 2× 卡片宽 192）、容器 padding 22、卡片间距 rankSep 52、节点盒高 160（卡片 96 + 标签区 64）避免并行行标签重叠。START/END 也改 96 卡片（START 采用 n8n trigger 左 36px 圆角、右 8px；END 8px 方卡），去掉自创蓝点与大圆角。
- **未复制项**：n8n 未连接输出旁的 24px 方形「+ / Add node」按钮暂未加入（我们保留节点悬浮工具条里的「添加下一步」，避免在容器 padding 22 的紧凑画布里把 + 挤出分组框；需要完全 1:1 可再加）。
- **fitView**：节点/START/END 尺寸变化后 1440×900 + YAML 并排 fit≈0.61、1280×800 需约 0.54；典型流程图 `minZoom` 0.58→0.52，保证 1280 仍完整显示 START/END（1440 实际 61% 不变）。
- **验收**：`tsc` 0 error；`lint` 0 error / 22 既有 warning；`vitest run src/features/pipelines src/utils/__tests__` **66 files / 782 tests 通过**（更新 portBehavior/edgeRendering/redesign/boundary/layoutGraph/bug46，增加 96×96/8px/2 行名称/输入矩形输出圆点/z-index/e2e 断言）；全量 e2e **17/17 通过**（生产 26522 镜像 `6c19dbc638737`）；`pipeline-detail` 1/1；`round13` 7 项视觉/交互检查 + `visual-evidence.json`（`verify-visual-evidence.mjs` ok）；1440/1280 light/dark 全部 0 横向溢出、0 console error，START/END 完整显示；100% 缩放截图可看清卡片/2 行名称/输入矩形输出圆点，hover 输出圆点 1.25 倍缩放 + 柔环。对比基线 round12（同款白圆点 + 104×80 宽胶囊）。

## 17. v22 连线对齐 n8n（2026-12-22，用户反馈）

> 用户反馈：「连线也不好看啊」—— 在 v20/v21 节点组件对齐 n8n 后，继续按 n8n `CanvasEdge.vue` / `CanvasArrowHeadMarker.vue` / `getEdgeRenderData.ts` 重做连线。审计与证据见 `docs/review/round14-audit.md`、`docs/review/screenshots/round14/`。

- **实线统一**：n8n 只有非主连接（AI 端口等）才用 `5,6` 虚线，主流程连接全部是 2px 中性灰实线。本应用所有边都是主流程连接，因此移除隐式顺序依赖（`5 4`）、Post 路由（`6 4`）、跨子流水线依赖（`6 4`）的虚线，全部统一实线；手动连线也从墨蓝改为 `--edge` 中性灰（拖拽过程仍有 connection line 反馈）。
- **屏幕恒定线宽/箭头/端口（zoom compensation）**：n8n 边宽 `calc(2 * --canvas-zoom-compensation-factor)`、箭头 markerWidth 12.5 且 `markerUnits=strokeWidth`、Handle 形状也按 `1/zoom` 反向缩放。`WorkflowEditor` 新增在 React Flow 内的 `CanvasZoomReadout` 副作用，将 `--workflow-zoom-compensation = 1/zoom`（clamp 最小 zoom 0.2）写入 `.workflow-canvas`；`workflow.css` 用 `calc(2 * var)` `!important` 设边宽（内联 `stroke-width` 会被覆盖），箭头随 strokeWidth 保持约 12.5px 屏幕尺寸，Handle 形状 `transform: scale(var)` 保持 11px 圆点 / 5×12 矩形屏幕尺寸。1440 并排（fit 61%）下实测边宽屏幕 2px（此前 1.2px）、端口/箭头不再缩成小点。
- **n8n 细节**：`stroke-linecap` round→square；edge hover 改 `--muted-foreground`；选中仍用系统蓝；`interactionWidth` 40px；connection line 改中性灰、2px 补偿、round；edge hover/selected 的 `stroke` 必须 `!important`（路径有创建时内联 `stroke`，普通 CSS 覆盖不到——本轮实测修复了此前 hover 实际不生效的问题）。
- **未复制项**：n8n 的反向主连接 `smoothstep` 绕行（本应用布局是 LTR DAG，边均正向，暂不需要）；edge hover 中点的 + / 删除工具条暂未实现。
- **验收**：`tsc` 0 error；`lint` 0 error / 22 既有 warning；`vitest run src/features/pipelines src/utils/__tests__` **66 files / 782 tests 通过**；生产 26522 全量 e2e **17/17 通过**；`pipeline-detail` 1/1（新增无虚线、square cap、屏幕线宽 2px、`comp*zoom≈1`、edge hover 变色断言）；镜像 **`5b0c3b36da0c`** healthy；`round14` 7 项视觉/交互检查 + `visual-evidence.json`（`verify-visual-evidence.mjs` ok）；1440/1280 light/dark 0 横向溢出、0 console error；8 条边全部 `dash: none`、`cap: square`、屏幕线宽 2px（zoom 61%/52%/105%），端口屏幕尺寸恒定 11px / 5×12，hover 边色 rgb(184,184,189)→rgb(99,99,104)。

## 18. v23 画布优先的视觉重做（2026-12-22，用户反馈「丑的要死」并要求看审美 skill）

> 用户反馈：「丑的要死 你有没有审美的？ 能不能自己去网上看看提升审美的skill？」—— 本轮不再只改局部样式，而是按审美 skill + n8n 当前官方截图做一次整体视觉重做。审计与证据见 `docs/review/round15-audit.md`、`docs/review/screenshots/round15/`。

- **先找 skill / 参考（原文读取见 round15 audit）**：用 `npx skills find "ui ux design"` 查到 Uizze UI（465.9K）、Impeccable（504.6K）、high-end-visual-design（459K）等热门 skill；实际加载并使用本地的 `ui-taste`（Uizze）、`ui-ux-pro-max`、`find-skills`、`web-design-guidelines`、`shadcn`。从 n8n 官方 [Canvas Groups](https://docs.n8n.io/build/understand-workflows/workflow-components/canvas-groups) 下载 2.31 截图作参考帧（`docs/review/screenshots/round15/reference/n8n-canvas-groups.png`）。
- **画布优先的布局（根因修复）**：旧版 YAML 右侧并排把画布压到 832px，7 个任务 fitView 只能到 61%（屏幕卡片 58px、名称 8.5px，这是「挤/丑」的根因）。改为画布在上、YAML 在下（`orientation="vertical"`，默认 70/30，可拖拽 18–55%，可折叠），1440 画布 **1156×466**、fitView **84%**（卡片 80.9px、名称屏幕 13.48px），1280 画布 996×397、fitView 73%。YAML 仍同时可见，边看画布边改。
- **折叠 YAML 不再把画布挤回 61%**：v23 发现隐藏 YAML 会自动恢复 252px 节点面板，画布又从 1156 缩回 832；改为页头「节点面板」按钮显式开关（默认关闭），隐藏 YAML 后画布 1100×667、fitView 80%，需要节点面板时再打开。
- **n8n Canvas Groups 分组**：展开组从「透明大描边圆角框」改为**浅灰分组底（`bg-muted`，屏幕约 rgb(242,242,241)）+ 内缩白色 8px header 卡片**；折叠组为白底细边 10px 卡片；分组端口默认隐藏（`workflow-handle-secondary`），hover/选中才显形，静态画布只剩任务/START/END 的圆点。
- **当前 n8n 2.31 端口**：重新核对官方截图与 `CanvasHandleMainInput/Output` 源码（两者都渲染 `CanvasHandleDot`，右边未连接输出另挂方形 +）——v20 依据旧文档做的灰矩形/灰点是旧版本；v23 改回**白底灰边 12px 圆点（屏幕恒定）**，保留 16px 透明命中区与 hover 放大。输出 `+` 暂未实现。
- **图标与字号**：CMD 图标由纯黑改 `--chart-2` 蓝（种子流水线以 CMD 为主，n8n 图标是彩色的）；Task/PostChild 名称 16px、摘要 13px（屏幕约 13.5px/11px），START/END 同步 16px；分组标题 14px。节点卡片仍 96×96、8px 圆角、1.5px 细边（v21）。
- **验收**：`tsc --noEmit` 0 error；`lint` 0 error / 22 既有 warning；`vitest run src/features/pipelines src/utils/__tests__` **67 files / 786 tests 通过**；生产 26522 全量 e2e **17/17**；`round15` 8 项视觉/交互检查 + `visual-evidence.json`（`verify-visual-evidence.mjs` ok）；镜像 **`d21d0d4a050fe`** healthy；1440/1280 light/dark 0 横向溢出、0 console error；8 条边仍实线/square/2px 屏幕；START/END 均在画布内。
- **未做/限制**：没有删掉 START/END 哨兵节点（保留产品语义）；未实现 n8n 输出的方形 + 连接按钮；未做反向连接的 smoothstep 绕行与 edge hover toolbar。YAML 从右侧并排改为下方停靠是明确的布局取舍，如用户更想保留右侧并排可再切回（画布会回到约 61%）。

## 19. v24 节点悬浮信息卡（2026-12-22，用户反馈）

> 用户反馈：「命令不应该直接显示在节点下方，因为基本上都是省略号，我们应该优化下，鼠标悬浮到 Node 上，有一个你自己做的悬浮窗能看到一些大概的信息，执行的命令啥的」。

- **节点下方只保留「名称 + 类型」**：Task 副标题由命令摘要改为类型说明（`Shell 命令`/`多步骤脚本`/`插件任务`…）；PostChild 副标题只保留时机标签（失败时/成功时/始终）；去掉原生命名/图标 `title` 提示，避免与自定义悬浮卡双提示（`data-node-label` 保留给 e2e/辅助技术）。
- **自定义悬浮信息卡**：新增 `components/ui/hover-card.tsx`（Radix HoverCard primitive，沿用项目 `cn`/语义 token）与 `workflow/nodes/NodeHoverCard.tsx`（展示）、`workflow/nodeHover.ts`（数据组装，避免 Fast Refresh warning）。Task/PostChild hover（280ms 延迟）显示：
  - 类型图标（带任务分类色）、名称、`CMD · Shell 命令`；
  - 执行命令（完整、等宽字体、可换行/滚动，`max-h-36`）；多步骤显示 `1. ... / 2. ...`；其他类型显示配置摘要；
  - 条件、重试次数、超时、环境变量项数、工作目录、依赖数（有则显示）；
  - PostChild 额外显示时机 Badge（失败时/成功时/始终）。
- **交互**：Radix portal 不受 React Flow 缩放影响；指针可移入卡内读长命令；`pointerdown` 立即收起（不干扰拖拽/点击打开属性面板）；卡片是补充信息，点击节点仍打开三栏属性面板（唯一编辑入口）。仅 Task/PostChild 节点有悬浮卡（分组/START/END 不显示命令，保留原操作条与属性面板）。
- **验收**：新增 `nodeHoverCard.test.tsx` 4 例（命令不在节点下、Task/steps/PostChild 悬浮内容、pointerdown 收起）；`redesign`/`boundary`/`portBehavior`/`edgeRendering`/`unifiedEdit` 同步更新；生产 e2e 新增断言：节点文本只含 `install-deps`+`Shell 命令`，hover 卡出现完整命令 `echo "[build] 开始安装依赖..." && sleep 1`、`CMD · Shell 命令`、`执行命令`，移开鼠标后隐藏；`e2e/pipeline-detail.spec.ts` 1/1、全量 **17/17**。
- **验证**：`tsc` 0 error；`lint` 0 error / 22 warning；全量单测 **67 files / 786 tests**；生产 26522 镜像 **`d21d0d4a050fe`** healthy；round15 截图见 `v24-hover-node-1440.png` / `v24-hover-node-dark-1440.png`（浅色/深色 hover 卡，node 文本仅 `install-deps\nShell 命令`，卡内完整命令；0 console error）。
- **未做/限制**：分组容器、START/END 没有悬浮卡；未实现 n8n 输出端 `+` 按钮；悬浮卡无键盘触发（信息是补充，点击节点打开属性面板仍是完整入口）。

## 20. v25 流水线多级路由目录浏览（2026-12-23，用户要求）

> 用户反馈：「http://10.98.72.21:26521/pipelines 要不我们换成多级路由？可以点进去？而不是在 pipelines」—— 把项目/文件夹从单页树形展开改为真实 URL 的逐级目录，用户确认「就这样」，并确认侧边栏保留。

- **路由结构**：本版引入多级路由：`/pipelines` 只列项目 → 项目目录 → 文件夹目录（v14 进一步将地址资源化为 `/projects/:projectId`、`/projects/:projectId/folders/*`、`/projects/:projectId/pipelines/:definitionId`，见 §21）。每页只显示当前层；文件夹支持任意深度、中文/空格与直接刷新；所有页面仍挂在 `AppLayout` 下，侧边栏与“流水线”高亮不变。
- **目录页**：每次只显示当前层级的直接子文件夹与流水线；文件夹行链接进入自己的路由，不再有展开/收起按钮。项目/文件夹行显示直接子项计数和子树最新一次运行（从真实 `last_run` 聚合），流水线行沿用任务数、最近运行、触发运行与更多操作；根页为项目行单列“进入”箭头，便于点击。
- **面包屑与返回**：目录页 `PageHeader.breadcrumb` 使用 `nav[aria-label="目录路径"]`，展示 `流水线 / 项目 / 逐级文件夹`。根“流水线”、项目名、每一级文件夹都是真实 `<a href>`：**普通点击直接跳转**（当前路径不重复 push 历史，带修饰键保留新标签页行为）；**鼠标悬浮 300ms 才展开快速切换下拉**（项目层级列全部项目、文件夹层级列该父目录下同级文件夹，可搜索，当前项有圆点），移入浮窗不关闭，Esc/点击外部关闭；键盘 ArrowDown 打开下拉，Enter/点击走链接跳转。`PipelineBreadcrumb` 在详情页补出所属文件夹链，项目名和流水线名同样“点击跳转、悬浮切换”，根“流水线”为真实链接。用户反馈「点击应该跳转、悬浮才出下拉」后修正了此前的点击打开逻辑；同时修正 `BreadcrumbSwitcher`：不再用 focus 自动打开（避免 Esc 关闭时焦点回到触发按钮又立即重开）、关闭时清除待触发悬浮计时。
- **空态与边界**：根页无项目、空项目、空文件夹、无匹配搜索各自有明确文案与恢复入口；不存在的项目/文件夹显示地址中的段名 + 空态标题（项目不存在/文件夹不存在）与返回上一级链接；`..` 等非法文件夹段直接按不存在处理。删除文件夹按“有任何后代条目”传 `recursive=true`，修复只含子文件夹时后端 409 的问题。
- **搜索/新建上下文**：根页搜索项目名称，目录页只搜索当前层的文件夹/流水线，进入子目录自动清空搜索；从项目/文件夹页打开新建流水线时默认带入当前项目与当前文件夹，新建文件夹默认带入当前项目。`AppLayout` 顶栏标题区分“流水线列表 / 流水线目录 / 流水线详情”。
- **测试与验收**：`tsc --noEmit` 0 error；改动文件 eslint 0 error（全量 lint 仍存在 1 个未纳入本次改动的既有错误：未跟踪的 `workflow/__tests__/containerAutoFit.test.ts` 里 `childB` 未使用，已记录未修改；既有 warning 数量未增加）；首次多级路由改造 `vitest run src/features/pipelines src/components/PipelineBreadcrumb.test.tsx src/components/BreadcrumbSwitcher.test.tsx src/layouts src/features/auth` **65 files / 749 tests 通过**；面包屑下拉增强后重跑相关 4 files / 59 tests 通过，真实后端 dev 环境 `pipelines.spec.ts` 3/3（含悬浮项目/文件夹面包屑下拉、Esc 关闭与同级切换，后于 §21 改为点击跳转/悬浮下拉）、`auth.spec.ts` 5/5、`pipeline-detail.spec.ts` 1/1、`shell-theme.spec.ts` 3/3；`npm run build` 成功。视觉证据见 `.debug/route-pipelines/final/`：1440×900 与 1280×800、light/dark 下根页/项目页/文件夹页/详情页 0 横向溢出、0 console error，另含深层文件夹、空文件夹、项目不存在/文件夹不存在截图与面包屑下拉截图（`.debug/route-pipelines/after-dev/breadcrumb-*-dropdown-1440.png`）；均保留侧边栏。

## 21. v26 流水线路由资源化（2026-12-23，用户反馈）

> 用户反馈：「http://10.98.72.21:26521/pipelines/0b888955f4c9/bc19e1c23321 要不丰富一下路由 好歹知道 /project/xxx 这样的？」—— 把裸层级 `/pipelines/:projectId/:definitionId` 换成能从 URL 直接读出资源的显式段。

- **规范路由**：`/pipelines`（项目列表）→ `/projects/:projectId`（项目目录）→ `/projects/:projectId/folders/*`（文件夹目录）；流水线详情 `/projects/:projectId/pipelines/:definitionId`；无 definition_id 的非法 YAML 文件模式 `/projects/:projectId/files/*`。`/projects` 重定向到 `/pipelines`。侧栏「流水线」仍指向 `/pipelines`，`AppLayout` 把 `/projects/*` 归入该导航高亮，并按列表/目录/详情区分顶栏标题。
- **兼容旧链接**：`/pipelines/:projectId`、`/pipelines/:projectId/folder/*`、`/pipelines/:projectId/_file_/*`、`/pipelines/:projectId/:definitionId` 保留为 redirect 入口，统一替换到新的资源路由，既保证老收藏/外部链接不 404，也让地址栏最终落在可读路径（用户示例旧详情链接会落到 `/projects/:projectId/pipelines/:definitionId`）。
- **前后一致**：列表行、面包屑、新建流水线后的跳转与详情页项目切换共用 `pipelinePaths.ts` 的 URL 生成函数；面包屑为真实链接，点击即跳转（当前路径不重复 push，修饰键保留新标签页），悬浮才展开快速切换下拉（项目/同级文件夹，可搜索），Esc 与外部点击关闭。
- **验证**：`tsc --noEmit` 0 error；改动文件 eslint 0 error；路由/页面/面包屑/弹窗测试 8 files / 85 tests 通过；真实后端 dev 环境 e2e `pipelines.spec.ts` 4/4（新增旧 `/pipelines/:projectId/...` 重定向用例）、`pipeline-detail.spec.ts` 1/1；`npm run build` 成功；已 26521 部署校验（新入口资源与健康检查 200）。截图见 `.debug/route-pipelines/final/` 与 `.debug/route-pipelines/after-dev/breadcrumb-*-dropdown-1440.png`。

## 22. v27 触发跳转流水线详情与执行状态画布（2026-12-23/24，用户要求）

> 用户要求：在任何地方 trigger 都跳到被触发流水线自己的详情页（不再跳 `/runs/:id`），页面显示最后一次执行的节点状态，像 n8n 一样在节点上展示执行效果与耗时、可点开日志；运行中不可编辑。日志承载方式经用户反馈从右侧抽屉改为**居中大弹窗**。

- **触发跳转**：所有现有 Web 触发入口统一走 `TriggerRunModal`；成功后跳到 `pipelineDetailUrl(projectId, definitionId)`（规范路由 `/projects/:projectId/pipelines/:definitionId`），不再跳 `/runs/:id`。`POST /api/runs/` 返回补充 `project_id`、`definition_id`，因此没有项目上下文的运行历史页触发弹窗也能可靠跳转。运行历史、`/runs/:id`、rerun / retry 导航保持不变。
- **后端查询**：`GET /api/runs/` 支持 `definition_id` 过滤（详情页按当前流水线查最新 run）与 `active` 过滤（匹配 pending/running，用于只读锁判定）；仓储层 `definition_id` 条件已存在，本次只补 API/service 透传与 `active` 条件。
- **最新执行叠加**：详情页通过 `usePipelineExecution` 组合最新 run 摘要（5s 轮询发现 Cron / API 等外部触发）、活跃 run 查询、`useRun` 与 `useSSELogs`。仅当展示中的 run 处于活跃状态或日志弹窗打开时才连 SSE，避免打开历史流水线页就加载全部旧日志。SSE `status` 与 run tasks 继续用「终态不回退」的 `mergeTaskStatuses` 合并（抽为共享模块）。
- **节点状态**：`buildRunNodeStates` 按 `子流水线.任务` 把 run task 映射到 Task 节点，并为 SubPipeline 组聚合状态与时间跨度。画布节点通过独立 `RunStatusCtx` 注入运行态，**不写进 node.data**（不污染 YAML 序列化）；既有悬浮信息卡逻辑不变。
- **节点底边小条**：Task 卡片下边框挂 `18px` 胶囊（cap 卡片内部 + 少量探出边框，不遮挡 label）。排队 / 运行中 / 成功 / 失败 / 跳过 / 取消均显示图标 + 状态文字 + 耗时（运行中实时计时）；运行中卡片有独立脉冲环与旋转图标，`motion-reduce` 下停用动画。hover/focus 时小条横向展开露出「日志」，点击（真实 button，带 aria-label）打开该节点日志并阻止事件冒泡；SubPipeline header 显示聚合小条。
- **运行中只读**：判定依据为「存在活跃 run」（含外部触发）。锁定时画布 `WorkflowEditor` 使用新增 `locked` 语义（与查看模式 `readOnly` 分离，**不重建画布、不清未保存草稿**）：禁止拖拽/连线/删除/自动布局/右键增删/属性面板/添加下一步，仍可平移缩放与看日志。YAML 编辑器动态切换 `readOnly` + `EditorView.editable=false`（保留光标与撤销历史）；页头保存、节点面板、触发按钮禁用并显示「运行中，画布与 YAML 已锁定」；运行结束或被取消后自动解锁，已有草稿保留。
- **日志弹窗**：新增 `ExecutionLogDialog`（Radix Dialog，约 1120px × 82vh 居中大弹窗），复用 `LogViewer` + `useSSELogs`；头部展示流水线名、run 显示名、状态与耗时。节点小条打开时预筛选 `selectedTaskId`，运行日志按钮打开全部任务；弹窗内可清除筛选后按任务过滤，支持搜索/级别/导出/实时连接状态。弹窗打开时通过 `NodeHoverCardSuppressCtx` 收起并抑制节点悬浮卡，避免其 portal 盖在弹窗上并抢走 Esc；Esc 可正常关闭弹窗。
- **参考**：n8n 画布/Canvas Groups 参考截图 `docs/review/screenshots/round15/reference/n8n-canvas-groups.png`；n8n 官方文档 Save and publish / Types of executions / View executions（本版沿用「编辑/执行分离」思路，但按 Taskpps 现有模型未引入草稿/发布体系，选择运行中只读）。设计文档：`docs/superpowers/specs/2026-12-23-pipeline-execution-view-design.md`。
- **测试与验收**：`tsc --noEmit` 0 error；改动范围 eslint 0 error；后端 `tests/api/test_runs.py` 28 passed（含创建接口返回 `project_id`/`definition_id`、`definition_id` + `active` 过滤）；前端相关测试 **97 files / 1081 tests** 通过（`src/features/pipelines`、`src/features/runs`、`src/api`、`TriggerRunModal`；新增 `executionRunStates`、`NodeRunBadge`、`usePipelineExecution`、`ExecutionLogDialog`、页面只读/日志集成与 hover 抑制测试）。真实后端（本地 26523 + 新建演示流水线）浏览器验证：从详情页触发 URL 保持当前流水线页、节点由排队→运行中（实时计时/动效）→成功/跳过，运行中画布只读且 YAML 输入被拦截（`contenteditable=false`），运行结束自动解锁并可重新编辑；节点小条打开弹窗并筛选任务、顶部「运行日志」打开全部 66 行日志、Esc 关闭；从项目目录行内触发跳转到流水线详情页。截图与 receipt：`docs/review/screenshots/round16-execution/`（`visual-evidence.json` 已用 ui-taste 校验脚本验证 ok），1440×900 light/dark（运行中/结束/节点日志弹窗/全部日志弹窗）与 1280×800 light/dark（详情 + 弹窗），0 横向溢出、0 console error，节点小条与 label 无重叠（badge 底部 = card 底部，label top 在其下）；`results.json` / `metrics-1280.json` 记录实测值。设计参考基线截图 `.debug/exec-canvas/audit/before-{light,dark}-1440.png`。
- **未做/限制**：本次未重新构建 Docker 审阅环境（26522）或部署 26521；e2e 套件未新增自动化用例（已用真实后端浏览器脚本覆盖同等链路）。Task 内部原子步骤仍无独立状态，状态粒度到 Task 与 SubPipeline 分组；Post/START/END 不显示状态小条。运行中页面展示「最新一次 run」，多 run 并发时旧 run 状态不可在画布上切换；锁依据任意活跃 run，不受展示 run 是否已结束影响。

## 23. v28 执行状态视觉与流水线画风对齐（2026-12-24，用户反馈「和 pipeline 画风不搭」）

> 用户反馈上一版执行状态相关 UI 与流水线画风不搭，要求结合前端 skill 优化。按 ui-taste（polish / anti-slop-craft / visual-verification）、ui-styling（shadcn theming / Tailwind customization）、ui-ux-pro-max 的指引，先对照既有 n8n 式画布与 StatusBadge v10 规范审计，再局部精修，不改任何交互语义。

- **核心判断**：流水线画布是暖中性、低对比、无彩色徽章墙的 n8n Canvas Groups 语言；上一版每个 Task 状态是彩色描边 + 阴影的白色胶囊，SubPipeline 组头再套一个白色胶囊，成功态标签/耗时全部染绿，运行中同时有蓝色边框 + 外圈脉冲 + 蓝色胶囊 + 旋转图标。结果状态比节点内容更抢眼，违背 DESIGN.md v10「状态色只用于小圆点/短文本」与 anti-slop「accent 不铺满普通内容」。
- **Task 小条（NodeRunBadge tag）**：改为 `border-border` 中性 hairline、`bg-card`、无阴影的嵌入件；图标承担语义色，成功/排队/跳过/取消的标签与耗时保持中性 `text-muted-foreground`，只有运行中用 `text-info`、失败用 `text-destructive`；耗时改为完整对比度。小条仍由 `NodeTile` 的 `flex` 包裹居中骑在卡片下边框上（约探出 3px，label 间隙仍余），hover/focus 展开「日志」与点击日志行为不变。
- **SubPipeline 组头**：`NodeRunBadge variant="inline"`，不渲染边框/底色/阴影，仅保留图标 + 状态 + 耗时；组名、策略、折叠按钮层级恢复。
- **运行中动效**：删除外圈脉冲 span 与旧 keyframes，改为卡片自身低透明 `outline` 的颜色呼吸（`workflow-node-card--running` / `workflow-running-outline`），只动画 `outline-color`，不抢选中态 `ring`；`prefers-reduced-motion` 停动画但保留静态 outline。spinner 与每秒耗时仍由 reduced-motion 关闭动画。
- **页头与日志弹窗**：页头「运行日志」由 `outline` 降为 `ghost`（与「导出」同级），主操作「触发运行」权重不变；`ExecutionLogDialog` 标题恢复 Dialog 默认 20px、头部 `pr-12`、描述默认字号，与现有 FormDialog 对齐；居中大尺寸（1120 × 82vh）与深色终端不变。
- **测试与验收**：`npm run check` 0 error；改动文件 eslint 0 error；相关测试 `src/features/pipelines`、`src/features/runs`、`src/api`、`TriggerRunModal` 共 **97 files / 1084 tests passed**（新增 nodeRunBadge 中性样式/inline 断言）；真实后端本地 26523 + 5174、1440×900 与 1280×800 light/dark 重新验证：运行中仅单层 outline 呼吸、结束态无阴影/无色边胶囊墙、页头 ghost 入口、1280 下小条 bottom 423.47 / 卡片 bottom 421.29 / label top 425.65、`badgeOverlapsLabel=false`、横向溢出 0、0 console error；正常模式动画为 `workflow-running-outline`/`spin`，reduced-motion 下均为 none；hover 展开宽度 63.5→112.26 且文本为「成功 4.0s 日志」。截图与收据：`docs/review/screenshots/round17-execution/`（`visual-evidence.json` 经 ui-taste 校验 `ok: true`）。审计见 `docs/review/round17-execution-style-audit.md`，上一版证据仍保留在 `docs/review/screenshots/round16-execution/` 作为对比基线。
- **限制**：未录制动效视频（用计算样式 + 截图验证）；尝试下载额外 n8n 执行状态截图超时，参考仍以既有 n8n Canvas Groups 截图与项目自身 StatusBadge 规范为主；hover 小条时既有节点悬浮信息卡仍会按原延迟打开（本次未改该交互）；不改触发/日志/只读数据流，不改后端。
