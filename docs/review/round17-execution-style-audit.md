# Round 17：执行状态视觉与流水线画风对齐审计

日期：2026-12-24  
范围：执行状态节点小条、SubPipeline 分组状态、运行中卡片强调、页头运行日志入口、居中日志弹窗

## 视觉基线与对照

- 流水线画布基线（修改前）：`.debug/exec-canvas/audit/before-light-1440.png`、`before-dark-1440.png`；画布是暖中性纸面 + 96px 白色方形瓦片 + 无彩色徽章墙的 n8n Canvas Groups 语言，状态信息主要走小圆点/图标 + 短文本（见 `src/components/app/status-badge.tsx` 的 v10 设计决策）。
- 上一版执行状态截图：`docs/review/screenshots/round16-execution/02-running-light.png`、`03-finished-light.png`、`07-finished-dark.png`、`09-finished-light-1280.png`；实现对应 `NodeRunBadge.tsx`、`NodeTile.tsx`、`EditorSubPipelineNode.tsx`、`PipelineDetailPage.tsx`、`ExecutionLogDialog.tsx`。
- 视觉参考：n8n Canvas Groups 参考截图 `docs/review/screenshots/round15/reference/n8n-canvas-groups.png`（白色方形节点、名称/描述在下方、分组为白 header + 灰底、控件安静且细线）；n8n 官方文档中执行状态以节点上的小号状态图标/日志面板承载，不把每一行状态做成彩色胶囊（本次尝试抓取 GitHub 附件截图因网络超时失败，未伪造参考图）。

## 当前缺陷（渲染截图与源码对照）

1. **状态胶囊比节点内容更抢眼**：每个 Task 卡片底边是白色圆角胶囊 + 语义色描边 + 软阴影 + 绿色/蓝色/红色整段文字；整张画布出现 10+ 个高对比度彩色胶囊，违反 DESIGN.md v10「状态色只用于小圆点/短文本，不做彩色徽章墙」与 anti-slop「accent 不铺满普通内容」。
2. **胶囊像浮在卡片上的独立 chip，不像节点的一部分**：底色/描边/阴影使它与 8px 圆角白卡片分离；任务名与状态小条在同一垂直轴上争夺层级，视觉上像多了一层正文。
3. **分组 header 被同等重量的胶囊挤压**：白色 header 内再放白色胶囊，与组名、策略文本同权；1280 下组头较拥挤，且组状态与组名缺少主次。
4. **运行中过度强调**：卡片蓝色边框 + 外侧 pulsing ring + 蓝色胶囊 + 旋转图标同时出现；n8n 参考是单点状态反馈，当前画布过于像「选中/高亮」。
5. **成功态颜色泛滥**：全部成功节点都显示绿色文字 + 绿色耗时，完成态本应退后；失败/运行中才需要强语义色。
6. **页头动作过密**：新增的「运行日志」为描边按钮，与「隐藏 YAML」「保存」「导出」以及主按钮「触发运行」挤在同一行；已有「导出」是 ghost 风格，日志入口应降为同级安静入口。
7. **弹窗标题层级与现有 FormDialog 不一致**：日志弹窗把 DialogTitle 改成 18px、右内边距 14px，而应用表单弹窗用默认 20px + pr-12；这是局部 drift，保持大尺寸居中 + 深色终端即可，标题/间距与现有 Dialog 对齐。
8. **可访问性保留项**：状态不能只靠颜色（必须保留图标/文字）、hover 不是唯一入口（button 可键盘聚焦）、Esc 关闭、焦点可见、reduced-motion 关闭动效；精修不得回退这些。

## 目标与验收标准

1. Task 节点状态小条改为**嵌入式中性组件**：默认无阴影、无状态色描边，只保留 1px border-border 背景贴合卡片；图标承担语义色，成功/排队/跳过/取消标签与耗时使用中性文本；仅运行中使用 info、失败使用 destructive，且维持「成功可退后、失败/运行中可被一眼找到」的层级。
2. 小条仍贴在卡片底边框上、与节点名称不重叠；hover/focus 横向展开露出「日志」并可点击；`prefers-reduced-motion` 仍关闭旋转/脉冲。
3. SubPipeline 分组改为**无容器 inline 状态**（图标 + 状态 + 耗时），不加白底/边框；组头在 1280 下仍完整显示组名、状态、策略与折叠按钮。
4. 运行中只保留一处轻量强调：去掉外侧独立 pulse 圈，改为卡片自身的低透明 outline/border 呼吸；保留 spinner 与实时耗时，reduced-motion 下静态可读。
5. 页头「运行日志」降为 ghost 入口（与「导出」同级），主操作「触发运行」权重不变；运行中锁定提示仍清晰。
6. 日志弹窗继续使用居中大尺寸（约 1120 × 82vh）与深色终端，标题/头部间距对齐现有 Dialog；保留 A11y、Esc、焦点与实时日志。
7. 重新跑通 tsc、改动范围 eslint、相关 vitest；真实后端重新截图 1440×900 与 1280×800 的 light/dark（运行中、结束、节点日志弹窗、全部日志弹窗），0 横向溢出、0 console error，节点小条不被 label 遮挡，证据保存到 `docs/review/screenshots/round17-execution/` 并通过 ui-taste 视觉收据校验。

## 不做

- 不改变触发跳转、后端接口、运行中只读/结束解锁、日志弹窗数据流与 SSE 行为。
- 不重新设计整张画布（只精修本功能引入的状态/日志入口），不改其他页面组件。

## 实现结果与复测（2026-12-24）

### 实际改动

- `NodeRunBadge` 拆分为两种形态：
  - `tag`（Task 节点）：`border-border` 中性 hairline、`bg-card`、**无阴影**；语义色只用于状态图标，成功/排队/跳过/取消的标签与耗时使用中性文字，只有运行中（info）与失败（destructive）保留强语义。耗时从 80% 透明度改为完整 `text-muted-foreground`，保证小字号可读性。hover/focus 展开「日志」的宽度/透明度过渡保留，`motion-reduce:transition-none` 保留。
  - `inline`（SubPipeline header）：去掉边框/底色/阴影，图标 + 状态 + 耗时作为组头中的安静状态文本；策略文本与折叠按钮仍有完整空间。
- `NodeTile`：外层包裹改为 `flex`，去掉 inline 基线下方的空隙，小条真正骑在卡片下边框上（探出约 3px）；移除外部 pulse 圈，改用卡片自身的 `outline` 低透明呼吸（`workflow-node-card--running`）；失败态边框透明度降至 45%。
- `workflow.css`：删除旧 `workflow-node-running-ring` keyframes，新增只动画 `outline-color` 的 `workflow-running-outline`，`prefers-reduced-motion` 停止动画但保留静态 outline。
- `PipelineDetailPage`：页头「运行日志」从 `outline` 改为 `ghost`，与「导出」同级，主操作「触发运行」权重不变。
- `ExecutionLogDialog`：DialogTitle 恢复默认 20px、头部右内边距改 `pr-12`、描述用默认字号，与现有 FormDialog 对齐；大尺寸居中、深色终端、任务筛选与焦点管理不变。

### 实际验证

- 类型：`npm run check` → 0 error。
- lint（改动文件）：`npx eslint ...` → 0 error（CSS 文件被忽略的既有 warning 除外）。
- 相关测试：`npx vitest run src/features/pipelines src/features/runs src/components/__tests__/TriggerRunModal.test.tsx src/api` → **97 files / 1084 tests passed**；新增 `nodeRunBadge` 用例断言成功态中性描边/无阴影/图标保留绿色、inline 无容器。
- 真实后端浏览器（本地 26523 + 5174，演示流水线；1440×900 / 1280×800，light/dark）：
  - 运行中：`prepare.install` 显示仅卡片 outline 呼吸 + 蓝色 spin 图标 + 实时耗时；无外部 ring；
  - 结束：成功节点均为中性文本 + 绿色对勾图标；组头 inline 状态与策略同排；无阴影/无色边胶囊墙；
  - 页头「运行日志」为 ghost；弹窗标题 20px 与 FormDialog 一致；
  - 1280×800：小条 bottom=423.47、卡片 bottom=421.29、label top=425.65，`badgeOverlapsLabel=false`，横向溢出 0；
  - hover 小条：宽度 63.5 → 112.26，文本「成功 4.0s 日志」；按 Esc 关闭既有节点悬浮卡后截图为 `hover-clean-*.png`，hover 卡不计入本次缺陷；
  - 动效与无障碍：正常模式 `animation-name` 为 `workflow-running-outline`/`spin`；`reducedMotion=reduce` 下均为 `none`，静态 outline 仍在；0 console error；
  - 截图与收据：`docs/review/screenshots/round17-execution/`，`visual-evidence.json` 经 ui-taste 校验脚本返回 `ok: true`。

### 仍存在的限制

- 运行中动画以 CSS/计算样式 + 静态截图验证，未录制视频；不影响 reduced-motion 结论。
- 尝试补充 n8n 官方执行状态图片参考时网络下载超时，本次主要依据既有 n8n Canvas Groups 截图与 Taskpps 自己的 DESIGN.md/StatusBadge 规范。
- hover 小条时节点既有的悬浮信息卡仍会按原延迟打开；本次没有改该交互，只是将日志入口展开与悬浮卡出现时间错开，且弹窗场景已有抑制机制。
