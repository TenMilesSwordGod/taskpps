# Round 15 审计与设计 — v23 画布视觉重做 + v24 节点悬浮信息卡（2026-12-22）

## 0. 用户反馈与处理原则

- 22:09 用户反馈「连线呢？」→ 现场核验 26522：8 条边都存在，2px 屏幕线宽/square/实线；随后用户反馈「丑的要死 你有没有审美的？ 能不能自己去网上看看提升审美的skill？」
- 22:19 用户进一步明确：「命令不应该直接显示在节点下方，因为基本上都是省略号…鼠标悬浮到 Node 上，有一个你自己做的悬浮窗能看到一些大概的信息，执行的命令啥的」。
- 本轮不再局部修补：先按 `find-skills` 找热门审美 skill 并实际加载使用，再按 n8n 2.31 官方 Canvas Groups 截图/源码做整体画布重做（v23），最后按用户要求把命令移到自定义 hover 信息卡（v24）。

## 1. Skill 与真实参考（实际执行）

### 1.1 在线找 skill
命令：`npx --yes skills find "ui ux design"`（输出节选，按 installs）：
- `uizze/uizze@uizze-ui` 465.9K、`pbakaus/impeccable@impeccable` 504.6K、`leonxlnx/taste-skill@high-end-visual-design` 459K、`uxpilot-ai/frontend-design-skill@ui-design` 256K、`vercel-labs/agent-skills@web-design-guidelines` 1M。
- 本地已安装并实际调用：`ui-taste`（即 Uizze）、`ui-ux-pro-max`、`find-skills`、`web-design-guidelines`、`shadcn`。读取原文：`ui-taste/SKILL.md`、`ui-taste/reference/polish.md`、`reference/craft.md`、`reference/anti-slop-craft.md`、`reference/audit.md`、`reference/research.md`、`references/uizze-visual-verification.md`；`ui-ux-pro-max/SKILL.md`；`find-skills/SKILL.md`；`web-design-guidelines/SKILL.md`；`shadcn/SKILL.md`。
- `ui-ux-pro-max` 数据库搜索：`python3 ~/.agents/skills/ui-ux-pro-max/scripts/search.py "workflow automation canvas minimal developer tool" --design-system -p "Taskpps Canvas"` → 返回 Dark Mode OLED/FAQ 模板，与本项目既有 Apple 中性浅色体系冲突，结论：不套模板，只取其「先读既有设计系统、语义 token、避免装饰过载」原则。
- `shadcn` CLI 检查：`npx shadcn@latest info --json` / docs 需要在网访问 ui.shadcn.com，连接超时（`Connect Timeout Error`）；未安装新组件，按项目现有 `tooltip.tsx` 结构手写 Radix HoverCard 包装（复用已有 `radix-ui` 依赖，不新增依赖）。
- `web-design-guidelines` 要求拉取的 `https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md` 本次网络超时，未获得新规则；以本地已安装规则与可用性检查（键盘/ARIA/focus/主题/溢出）为准。

### 1.2 n8n 当前参考
- 官方 Canvas Groups 文档（https://docs.n8n.io/build/understand-workflows/workflow-components/canvas-groups）下载官方截图 `canvas-groups-overview.png` → 保存为 `docs/review/screenshots/round15/reference/n8n-canvas-groups.png`。截图显示：
  - 分组 = 浅灰 body + 白色 header 卡片（header 可含名称/描述/chevron），不是大描边框；
  - 节点图标是彩色的；名称在卡片下方，副标题是类型/说明而不是命令；
  - 端口为白底灰边的 `CanvasHandleDot` 圆点，左右同形；右侧未连接输出旁有方形 +；
  - 连线为细灰实线，分支/分组之间是长曲线。
- 源码核对：`CanvasHandleMainInput.vue` / `CanvasHandleMainOutput.vue` 都渲染 `CanvasHandleDot`（确认 v20 依据旧 Connect 文档做的「输入矩形」是旧版本）；`useCanvasMapping.ts` 仍为所有边设置 `markerEnd: MarkerType.ArrowClosed`。v20 的灰矩形/灰点在当前 n8n 中不存在，是视觉显旧的一个原因。
- 保留的参考帧：`docs/review/screenshots/round13/reference/n8n-connect-nodes.png`（旧 Connect 页）；当前版本以 round15 的 Canvas Groups 截图为准。

## 2. 改造前（round14 基线）的视觉问题

来自 1440×900 真实截图 `docs/review/screenshots/round15/before-light-1440.png`（v22 交付时）：
1. **画布被右侧 YAML 挤到 832×667**，7 个任务 fitView 只有 61% → 96px 节点屏幕 58.5px、名称 14px 屏幕仅 8.5px；卡片再放大也会被 fitView 抵消（此前多轮「加宽节点」没有解决屏幕可读性）。
2. **分组是巨大透明描边框**，与内部白卡片形成「线框套卡片」；没有 n8n Canvas Groups 的灰底白色 header 层次。
3. **端口为灰矩形/灰点**（旧文档方案），在 61% 下像灰条/灰点；当前 n8n 是白圆点。
4. **CMD 图标全黑**，种子流水线整张图缺少 n8n 的图标色彩识别。
5. **命令摘要直接显示在节点下方**，几乎全是省略号；真实信息不可读，反而造成视觉噪声。
6. 折叠 YAML 会恢复 252px 节点面板，画布重新缩回 832px（隐藏 YAML 反而更挤）。

## 3. v23 改动

- `PipelineDetailPage.tsx`：
  - YAML 由右侧并排改到画布下方（`ResizablePanelGroup orientation="vertical"`，默认 70/30、min 42/18、max 55，可拖拽、可折叠），仍同时可见；
  - 折叠 YAML 不再自动显示节点面板，改为页头「节点面板」按钮显式开关（默认关）；切换时 `canvasRevision++` 重挂画布重新 fitView。
- `EditorSubPipelineNode.tsx` / `EditorPostParentNode.tsx`：展开组浅灰 body（`bg-muted`）+ 内缩白色 header 卡片（`rounded-t?` 实际 inset x-1 top-1、8px 圆角、细边+soft shadow；root 12px 圆角）；分组端口 `secondary`（默认隐藏，hover/选中显形）。
- `WorkflowHandle.tsx` / `workflow.css`：左右都改 12px 白底灰边圆点（屏幕恒定，hover 1.25 倍+蓝环）；`--workflow-zoom-compensation` 机制保留。
- `nodeMeta.tsx`：CMD 图标色 `text-foreground` → `text-chart-2`（蓝）。
- `NodeTile.tsx` / `EditorStartEndNode.tsx`：名称 16px、摘要 13px、START/END 16px；分组标题 14px；节点高度 160px 不变。
- 测试：`unifiedEdit`/`e2e` 修改折叠 YAML 后节点面板断言（新增 `节点面板` 按钮断言）；`boundary`/`portBehavior`/`edgeRendering` 更新分组类名与白圆点断言；e2e 增加上下分栏几何断言。

## 4. v24 改动

- `nodeHover.ts`：Task→悬浮卡数据映射：`title/kindLabel/icon/codeLabel/code/rows`；command/steps 给出完整命令/步骤；条件、重试、超时、环境变量数量、工作目录、依赖数量（有则显示）；其他任务类型显示配置摘要。
- `nodes/NodeHoverCard.tsx`：Radix HoverCard portal 悬浮卡（320px、白底、`--shadow-float`、类型图标/名称/类型/可选 Badge、分隔线、命令 `<pre>` 等宽字体 max-h-36 可滚动、详情 rows）；280ms 打开延迟、120ms 关闭；`pointerdown` 立即收起；`data-testid="node-hover-card"`。
- `components/ui/hover-card.tsx`：轻量 Radix HoverCard 包装（与项目 Tooltip 同样的动画/token 风格）。
- `NodeTile.tsx` / `EditorTaskNode.tsx` / `EditorPostChildNode.tsx`：节点下方不再显示命令；Task 副标题 `meta.description`，PostChild 副标题 `meta.tag`；移除原生 title 提示；NodeTile 接收 `hoverInfo` 并用 `WorkflowNodeHoverCard` 包裹；collapsed Task 同样支持悬浮卡。
- 测试：新增 `nodeHoverCard.test.tsx` 4 例；`redesign` 第一例改为「节点下无命令、只显示类型」；e2e 增加节点文本/悬浮卡断言。

## 5. 真实浏览器验收（生产 26522，最终镜像 d21d0d4a050fe）

截图目录：`docs/review/screenshots/round15/final/`；指标：`metrics.json`；receipt：`visual-evidence.json`。

### 5.1 v23 画布
- 1440×900 light：画布 **1156×466.5**、YAML **1156×199.9**（上下分栏 `yaml.top=668.1 ≥ canvas.bottom=667.1`）、fitView **84%**、comp=1.1872；节点卡片屏幕 **80.9×80.9**（v22 为 58.5）、名称屏幕 **13.48px**（v22 为 8.54）；8 条边全部 dash none / square / **屏幕 2px**；端口 **12×12 白圆点**（v22 为输入 5×12 矩形/输出 11×11 灰点）；START/END 均在画布内；0 横向溢出、0 console error。
- 1440×900 dark：同上几何；深色下端口为深色卡片底 + 灰边、分组底 rgb(32,32,34)、0 溢出/错误。
- 1280×800 light/dark：画布 996×396.5、YAML 996×169.9、fitView **73%**、卡片 69.7px、名称 11.62px、边仍屏幕 2px、端口 12px、START/END 完整、0 溢出/错误。
- 隐藏 YAML（点击「隐藏 YAML」）：画布 **1100×667.4**、fitView **80%**、卡片 76.9px、节点面板默认不出现（`palette:false`）；页头「节点面板」按钮显式打开后节点面板出现并重挂画布（e2e 验证）；0 溢出/错误。
- 105%/101% 缩放截图（`v23-zoom100-1440.png`）：卡片 97.1px、名称 16.18px，说明缩放补偿下端口/边仍屏幕恒定。
- 分组底色实测 light rgb(242,242,241)、dark rgb(32,32,34)；hover 组底变化（`v23-hover-group-1440.png`）。
- 连线 hover（`v23-hover-edge-1440.png`）：仍可 hover 变深；边 width 仍 2px 屏幕。

### 5.2 v24 悬浮信息卡
- light 1440 hover `install-deps`（`v24-hover-node-1440.png`）：节点文本仅 `install-deps\nShell 命令`（无 `echo "[build]`）；悬浮卡 280ms 内出现，文本 `install-deps\nCMD · Shell 命令\n执行命令\necho "[build] 开始安装依赖..." && sleep 1 && echo "[build] 依赖安装完成"`；全命令完整无省略号；0 console error。
- dark 1440（`v24-hover-node-dark-1440.png`）：同上，语义 token 跟随深色；0 console error。
- `metrics.json` 中 `firstTaskText` / `hoverCardText` 与上述一致；e2e 断言移开鼠标后卡片隐藏、点击节点后属性弹层仍正常。
- 单测：`nodeHoverCard.test.tsx` 4 例（hover 显示 Task/steps/PostChild 信息与 pointerdown 收起）；全量 67 files / 786 tests 通过。
- 原生浏览器 title 已从 Task/PostChild 名称/图标/副标题移除，避免与悬浮卡同时弹提示；`data-node-label` 供 e2e 定位。

## 6. 最终检查

- `npx tsc --noEmit`：0 error（并行 WIP 修复后全量干净；本轮新增文件无错误）
- `npm run lint`：0 errors / 22 warnings（**未新增 warning**，拆分 `nodeHover.ts` 消除了 Fast Refresh 警告）
- `npx vitest run src/features/pipelines src/utils/__tests__`：**67 files / 786 tests passed**
- 生产 26522 全量 Playwright：**17/17 passed**；`e2e/pipeline-detail.spec.ts` 1/1（含上下分栏、无命令节点、hover 卡、隐藏 YAML 节点面板开关断言）
- Docker：`taskpps-review:latest` **`d21d0d4a050fe`**，容器 `4be99ea7a23c` healthy
- 提交：`ca24dc5 feat(web): 画布优先的 v23 视觉重做，对齐 n8n Canvas Groups`、`aeea796 feat(web): 节点命令移入悬浮信息卡，节点下方只留名称与类型`、`45b1b77 fix(web): 折叠 YAML 不再自动弹出节点面板，避免画布重新挤窄`
- 本轮未动并行 WIP 的 `execution_agent/*`、`server/*`、`web/src/features/runs/*`、`web/src/features/dashboard/*`、`useNow.ts`、`vite.config.ts` 等改动。

## 7. 已知边界/未做

- 悬浮信息卡只在 Task / PostChild 节点上：分组（SubPipeline/PostParent）、START/END 没有命令信息，未做悬浮卡；它们仍可 hover 显示操作条、点击打开属性面板。
- 未实现 n8n 输出端方形 `+` 按钮（保留工具栏「添加下一步」）；未实现反向连接 smoothstep 绕行与 edge hover toolbar。
- 分组/节点 hover 时仍会显示 NodeResizer 缩放手柄（既有交互），本轮未改。
- YAML 从右侧并排改为下方停靠是为解决画布被压到 61% 的取舍；仍同时可见、可拖拽高度、可折叠。如用户要求恢复右侧并排，可再切回，但画布会回到约 61%。
- 悬浮卡补充信息未绑定键盘 focus 触发（Radix trigger 为节点内容 div）；键盘/完整编辑入口仍是点击节点后的属性面板。
