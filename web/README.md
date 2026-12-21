# Taskpps Web UI

React 19 + Vite + Tailwind CSS v4 + shadcn/ui（Radix）构建的 Taskpps 前端界面。2026-12 起已彻底移除 Ant Design 5 / Pro Layout，并新增三态暗色主题、Storybook 组件文档与全新的 Playwright e2e 套件。

## 功能概览

- 登录 / 注册：react-hook-form + zod 校验，支持 30 天免登录、安全 redirect 与注册后预填用户名
- 仪表盘：运行统计、趋势图、最近运行与流水线成功率
- 流水线列表：按项目 / 文件夹两级分组、可展开树表、搜索、新建流水线 / 文件夹、注册项目目录、重命名 / 删除
- 流水线详情：YAML 查看/编辑、可视化 DAG 编排、属性/帮助面板、触发运行
- 运行历史与详情：筛选、分页、SSE 实时日志（虚拟滚动）、任务树、结果/产物、重试与版本抽屉
- 服务器：Agent 卡片、凭据管理、执行环境、主机信息与 REPL
- 插件中心：搜索、类型筛选、启停开关、详情与帮助 Markdown
- 外观：light / dark / system 三态主题，跟随系统并持久化到 localStorage（`taskpps-theme`），首屏无闪烁；只做桌面 Web（1440×900 验收，1280×800 不溢出），不做移动端专项
- 视觉：v10 参考 **Apple**（大标题/留白/胶囊分段控件/毛玻璃材质，实拍 `.debug/round5/references/apple-*.png`）+ **Linear**（内容优先/暖中性/少边界/去彩色 icon 底，设计刷新原文）+ **Vercel**（黑白主操作/工程精度），并完成 Impeccable 终检（16 页面态 + 登录 0 findings）；证据见 `docs/review/round5-audit.md`、`docs/review/round5-impeccable.md` 与根目录 `DESIGN.md`

## 技术栈

| 领域 | 选型 |
|---|---|
| 框架 | React 19 + TypeScript + Vite |
| 样式 | Tailwind CSS v4（`@tailwindcss/vite` + CSS `@theme` token） |
| 组件 | shadcn/ui（`base: radix`，CLI 管理，源码在 `src/components/ui`） |
| 表单 | react-hook-form + zod + shadcn Field |
| 通知 | sonner |
| 主题 | next-themes（`.dark` class，语义 CSS 变量） |
| 字体 | Inter Variable / Geist Mono Variable（`@fontsource-variable/inter` / `geist-mono` 本地打包，近似 Apple SF Pro + 等宽；已移除 Geist Sans/旧 IBM Plex/JetBrains） |
| 图标 | lucide-react（全站统一；已卸载 @phosphor-icons/react，删除自绘 components/icons） |
| 状态/数据 | TanStack Query + Zustand |
| 流程图/编辑器 | React Flow（@xyflow/react）+ CodeMirror |
| 文档 | Storybook（`npm run storybook` / `npm run build-storybook`） |
| 测试 | Vitest + Testing Library + Playwright |

## 开发

```bash
npm install
npm run dev              # → http://localhost:5173
npm run check            # TypeScript 类型检查
npm run lint             # ESLint
npm run test             # Vitest 单元/组件测试
npm run test:e2e         # Playwright 新 e2e（默认对 http://127.0.0.1:26522 的 Docker 审阅环境；旧 AntD 用例已删除）
npm run build            # 生产构建 → dist/
npm run storybook        # Storybook 开发服务器（默认 6006）
npm run build-storybook  # 静态组件文档 → storybook-static/
```

## 环境变量

| 变量 | 默认值 | 说明 |
|:--|:--|:--|
| `VITE_API_BASE_URL` | 空（同源） | 生产环境后端 API 地址；开发环境走 Vite `/api` 代理 |
| `VITE_API_TARGET` | `http://localhost:26521` | 仅开发服务器代理目标 |
| `VITE_API_KEY` | 空 | 可选 API Key（`X-API-Key`） |
| `PLAYWRIGHT_BASE_URL` | `http://127.0.0.1:26522` | e2e 目标部署环境（真实后端 + 真实种子数据；不 mock API） |

## 目录结构

```
web/
├── .storybook/          # Storybook 配置与主题切换工具栏
├── e2e/                 # 新 Playwright e2e 套件
├── src/
│   ├── api/             # API 客户端与 React Query hooks
│   ├── components/
│   │   ├── ui/          # shadcn 原子组件（CLI 管理）
│   │   ├── app/         # Taskpps 通用业务组件（StatusBadge/SearchField/SegmentedControl/PageHeader/FormDialog 等）
│   │   └── form/        # RHF + shadcn Field 封装
│   ├── features/        # 按业务域组织的页面与域内组件
│   ├── layouts/         # AppLayout（shadcn Sidebar 壳层）
│   ├── lib/             # cn、Markdown 净化、路径校验等
│   ├── test/            # Vitest setup 与 renderWithProviders
│   ├── index.css        # 唯一全局样式入口（Tailwind v4 + 语义 token）
│   └── main.tsx         # Query/Theme/Tooltip/Toaster/Router providers
```

## 设计系统

当前方向（v10，2026-12-18 第五轮「Apple × Vercel/Linear 去 AI 感重设计」）以 **Apple 的排版/留白/胶囊控件/毛玻璃材质 + Linear 的内容优先/暖中性/结构若隐若现 + Vercel 的黑白主操作**为基调：

- 官方 radix-nova 组件（`src/components/ui/**`，含 Chart + Recharts）保留并统一重配表面/控件高度；共享应用层 `src/components/app/{page-header,metric-card,status-badge,search-field,segmented-control,empty-state,data-table,form-dialog,confirm-dialog,...}.tsx`，页面只做组合；
- 品牌：`TaskPpsLogo` = 极简几何 **T 字标**（反相黑白圆角瓦片），favicon 同步；**图标只用 Lucide**（16px/1.75，少而单色），已卸载 `@phosphor-icons/react` 并删除自绘 `src/components/icons`；
- 字体：Inter Variable + Geist Mono（本地打包），中文/PingFang 回退；页面 h1 32px/600 tracking -0.032em；卡片标题 17/600；正文 14px；技术字段/日志 mono；
- 色彩：Light 暖纸白 `#f6f6f5` / 白卡 / `#1d1d1f` 墨字 / `#636368` 次级 / 黑胶囊主操作 / `#0071e3` 仅链接焦点 / `#1e7a34` success；Dark `#09090a` / `#131314` 卡 / `#1c1c1e` 弹层 / `#f5f5f7` 字 / 白胶囊主操作 / `#2997ff`；`--radius: 0.75rem`；`src/index.css` 成对语义 token（含 `--terminal/--canvas/--edge`）；
- 公共控件：胶囊 `Button`、填充式 `Input/Textarea/Select/InputGroup`、Apple 胶囊 `SegmentedControl`、胶囊 `SearchField`、`Tabs/ToggleGroup` 分段底座、安静 `Card/Table`、毛玻璃 `Dialog/Sheet/Dropdown`、`StatusBadge` 色点+文字、安静 `MetricCard`/`PageHeader`；
- 壳层：220px 玻璃侧栏（反相黑白 T 瓦片 + 16px 单色图标 + 中性选中 + 幽灵用户行）+ 52px 极简玻璃顶栏（`PanelLeftClose/Open` 折叠、面包屑、主题切换；**无数字时钟**）+ skip link/`<main>`；
- 登录：`.auth-backdrop` 暖纸/纯黑极轻光感 + 420px 毛玻璃卡 + 反相 T + 胶囊 Tabs/填充输入/黑白胶囊主按钮；保留全部 label/redirect/预填/错误/toast；
- 页面：Dashboard 单个 hairline 指标面板 + 单色走势图（保留浅渐变）+ 单张右侧概览 + 5 列最近运行；流水线 4 列列表 + 全幅透明分组画布；运行历史安静统计行 + 胶囊分段筛选 + 6 列表 + 任务树/终端详情；服务器项目分组列表行；插件表/详情；详见根 `DESIGN.md`；
- 约束：只做桌面 Web（1440×900 验收，1280×800 不溢出），不做移动端；业务代码禁止 hex/手写 `dark:` 颜色，不编造数据；参考/审计/Impeccable/验收记录见 `docs/review/round5-audit.md`、`docs/review/round5-impeccable.md`、`docs/review/acceptance.md`。

## Docker 审阅环境

根目录提供 `Dockerfile` / `docker-compose.yml` 与真实种子数据脚本，用于一键构建并审阅完整应用（后端 + 新前端 + 真实运行数据）。使用说明与审阅账号见 `docs/docker-review.md`。
