# Round 16：触发跳转 + 流水线执行状态画布（2026-12-23/24）

## 任务与范围

用户要求：

1. 在任何地方 trigger 后都跳到被触发流水线自己的详情页（示例旧链接由兼容 redirect 落到 `/projects/:projectId/pipelines/:definitionId`），不再跳 `/runs/:id`；本次不改 rerun / history。
2. 进入详情页显示最后一次执行时各 node 的状态，像 n8n 一样有执行动效与执行效果，并可查看执行日志。
3. 日志承载方式经用户反馈从右侧抽屉改为**居中大弹窗**。
4. 运行中画布不可编辑；结束后自动解锁。

不在范围：Docker 审阅环境重构建 / 26521 部署、e2e 自动化新增、runner 执行语义、Post/原子步骤级状态。

## 加载的 Skill 与实际读取文件

- `brainstorming`：需求澄清、方案确认（运行中只读、日志改为居中弹窗）。
- `ui-taste`：读取
  - `reference/anti-slop-craft.md`
  - `reference/craft.md`
  - `reference/polish.md`
  - `reference/research.md`
  - `references/uizze-image-to-ui.md`
  - `references/uizze-visual-verification.md`
  （无授权图像生成工具：使用现有产品系统 + n8n 参考图 + 实际渲染截图；没有宣称生成目标图。）
- `ui-ux-pro-max`：读取 SKILL.md 后执行
  - `python3 scripts/search.py "node execution status hover badge log" --domain ux -n 6`
  - `python3 scripts/search.py "modal long content focus scroll" --domain ux -n 6`
  - `python3 scripts/search.py "streaming log rerender memo virtualization" --stack react`
  结论：状态不能只靠颜色、hover 不能成为重要动作唯一入口、Modal 要有可见焦点与标题、长日志需要虚拟滚动且避免无效重渲染。
- `shadcn`：读取 `rules/styling.md`、`rules/composition.md`、`rules/icons.md`；读取项目 `components.json`。CLI `npx shadcn@latest info --json` 因本机 npm cache 目录只读失败，改为直接读现有 `src/components/ui/*` 与项目组件；复用 Radix `Dialog` 并补 Title/Description，未安装新组件。
- `web-design-guidelines`：读取规则原文（通过 jsDelivr 镜像 `https://cdn.jsdelivr.net/gh/vercel-labs/web-interface-guidelines@main/command.md`，GitHub raw 直连超时）；重点检查 focus-visible、`prefers-reduced-motion`、`transition` 只列属性、`aria-label`、`overscroll`、按钮语义、最长内容处理。
- `vercel-react-best-practices`：读取 `rules/rerender-memo.md`、`rules/rerender-derived-state-no-effect.md`、`rules/rendering-conditional-render.md`、`rules/client-swr-dedup.md`；采用 TanStack Query 缓存失效与派生状态，不新增重复请求 hook；SSE 状态只在必要组件层合并。

## 参考证据

- n8n 画布 / Canvas Groups 参考截图：`docs/review/screenshots/round15/reference/n8n-canvas-groups.png`（已实际查看：96px 圆角方形节点、名称/描述在方形下方、连线 2px 实线/竖排工具条）。
- n8n 官方文档（已抓取正文）：
  - Save and publish workflows：https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows
  - Types of executions：https://docs.n8n.io/build/understand-workflows/understand-executions/types-of-executions
  - View executions for a single workflow：https://docs.n8n.io/build/understand-workflows/understand-executions/view-executions-for-a-single-workflow
- Taskpps 基线截图（真实渲染）：`.debug/exec-canvas/audit/before-light-1440.png`、`before-dark-1440.png`，卡片 96×96（1440 实际屏幕 80.9px）、卡片与 label 间隙约 5px（画布坐标 6px），原页面无执行状态叠加、无运行日志弹窗入口，触发后跳 `/runs/:id`。

## 基线审计（修改前）

1. `TriggerRunModal` 创建 run 成功后 `navigate('/runs/' + id)`；所有 Web 触发入口（详情页、列表页、运行历史页）都走此弹窗，未来入口容易继续复制该跳转。
2. 详情页是可编辑画布，不读取任何 run；`WorkflowEditor` 现有 `readOnly` 语义是“查看模式”，在 `readOnly` 变化时会用 pipeline 重建节点并清 dirty，不能直接用于运行锁（会丢未保存草稿）。
3. `YamlEditor` 的 `readOnly` 只在创建 EditorState 时生效，不会随运行状态动态切换；仅设置 `EditorState.readOnly` 时 DOM 仍为 contenteditable，语义不够明确。
4. `useSSELogs` 在 runId 变化时不会清空旧 logs/taskStatusMap；同一详情页内切换 run 会混入/重复日志。
5. 节点节点下缘与 label 间隙约 5–6px；状态小条要贴底边且不遮挡 label，放在卡片内 bottom: -4px 更合适（而不是新增节点高度/trigger 布局位移）。
6. 节点悬浮信息卡（Radix HoverCard）会在鼠标停留节点时保持打开；居中日志弹窗打开后，它的 portal 晚于 Dialog 挂载并盖在弹窗上，还会抢走第一次 Esc（只关闭悬浮卡）。

## 设计决策与落地

- **跳转统一**：`pipelineDetailUrl(projectId, definitionId)` 成为唯一生成器；`TriggerRunModal` 成功后跳当前流水线详情页。`POST /api/runs/` 返回 `project_id`、`definition_id`（历史页触发弹窗无项目上下文也能跳）。
- **数据查询**：`GET /api/runs/` 增加 `definition_id`、`active` 过滤。`usePipelineExecution` 组合最新摘要（5s 轮询发现外部触发）、活跃 run（锁依据）、run 详情、SSE（仅活跃或日志弹窗打开时连接）。SSE 与 run tasks 用共享 `mergeTaskStatuses`（终态不回退）。
- **节点状态**：`buildRunNodeStates` 按 `子流水线.任务` 映射，SubPipeline 组聚合状态与起止时间跨度；`RunStatusCtx` 按节点 id 注入，不写 node.data。`NodeRunBadge` 贴卡片下边框中点；状态 = 图标 + 文案 + 耗时（排队无耗时；运行中每秒计时），hover/focus 横向展开「日志」，点击阻止冒泡打开节点日志；运行中节点独立脉冲环（opacity/transform），`motion-reduce` 停止动画；SubPipeline header 显示聚合小条。实测小条不遮挡 label（1280 下 badge bottom 421.3、label top 425.6）。
- **运行中只读**：`WorkflowEditor` 新增 `locked`（与 `readOnly` 分离，不重建画布/不清草稿），禁用拖拽、连线、右键增删、键盘删除、自动布局、属性面板、添加下一步；YAML 动态重配 `readOnly` + `EditorView.editable=false`；保存/触发按钮禁用并显示「运行中，画布与 YAML 已锁定」；结束/取消后自动解锁，未保存草稿保留。
- **日志弹窗**：`ExecutionLogDialog` 使用 Radix Dialog（1120×82vh 居中），复用 LogViewer + SSE；节点小条进入时预筛选任务，页头「运行日志」查看全部；弹窗打开时抑制节点悬浮卡（`NodeHoverCardSuppressCtx`），修复 portal 遮挡与 Esc 被抢占。
- **验证脚本修正的真实问题**：hover 卡盖住弹窗并抢 Esc；hover 关闭后又因指针停留重新打开；SSE 切换 run 时旧日志污染；YamlEditor 动态只读不生效。均已在实现中修复并有对应测试/真实验证。

## 验证结果

- 后端：`UV_CACHE_DIR=/tmp/uv-cache uv run pytest tests/api/test_runs.py -q` → **28 passed**（含 `test_create_run` 新字段断言、`test_list_runs_filter_definition_id_and_active`）。
- 前端类型：`npm run check` → 0 error。
- 前端 lint（改动范围）：`npx eslint src/features/pipelines src/features/runs src/components/TriggerRunModal.tsx src/components/__tests__/TriggerRunModal.test.tsx src/api/runs.ts` → 0 error / 既有 warning。
- 前端相关测试：`npx vitest run src/features/pipelines src/features/runs src/components/__tests__/TriggerRunModal.test.tsx src/api` → **97 files / 1081 tests passed**。
- 真实浏览器（本地 26523 后端 + 5174 Vite dev + 新建演示流水线，1440×900 与 1280×800，light/dark）：详见 `docs/review/screenshots/round16-execution/` 的 `results.json`、`metrics-1280.json`、`visual-evidence.json`（ui-taste `verify-visual-evidence.mjs` 返回 ok）。覆盖：
  - 详情页触发 → URL 保持当前流水线页；
  - 节点排队 → 运行中（1.4s 实时计时 + 高亮/旋转）→ 成功/跳过，组头聚合；
  - 运行中锁定提示、触发/保存禁用，YAML `contenteditable=false` 拦截输入，运行结束自动解锁且可重新编辑；
  - 节点小条点击 → 居中日志弹窗 + 预筛选任务；「运行日志」→ 全部 66 行；Esc 关闭；
  - 项目目录行内触发 → 跳转到被触发流水线详情页；
  - 0 横向溢出、0 console error；1280 下弹窗 1120×656 未超出视口。

## 未完成 / 限制

- 未重新构建 Docker 审阅环境（26522）或部署 26521；未新增 e2e spec（使用真实后端浏览器脚本覆盖同等链路）。
- 动画（运行中脉冲环/旋转图标）以源码 + 静态截图 + 运行时 DOM/console 检查验证，未录制视频；`prefers-reduced-motion` 通过 CSS 规则保证。
- Task 内部原子步骤没有独立 TaskRun，状态粒度到 Task 与 SubPipeline 分组；Post/START/END 暂无状态小条。
- 多 run 并发时页面固定展示最新 run；锁由“存在任意活跃 run”决定。旧 run 的状态在本页不可切换（运行历史仍走 `/runs/:id`）。
