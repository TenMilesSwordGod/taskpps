# 流水线详情页执行状态与触发器跳转设计

日期：2026-12-23  
范围：Web 触发入口、流水线详情页、最近一次运行状态展示、节点日志与整体运行日志

## 目标

1. 浏览器内的所有触发器（流水线详情、流水线列表、运行历史页的触发弹窗，以及后续新增入口）在创建 run 成功后，统一跳转到**被触发流水线自己的详情画布页**，不再跳到 `/runs/:id`。
2. 进入流水线详情页时，画布叠加该流水线**最新一次执行**的节点状态；执行中实时更新并带有动效。
3. 每个 Task 节点底边显示状态小条（排队 / 运行中 / 已结束 + 耗时）；悬停轻微展开，点击打开该节点日志。
4. 页面提供「运行日志」按钮，打开**居中大弹窗**查看整次运行日志（可按任务切换），不使用侧边抽屉。
5. 该流水线存在活跃 run（pending / running）时，画布、YAML、保存、节点面板与「触发运行」都不可操作；结束后自动解锁。

非目标：不修改 `/runs/:id`、运行历史、rerun / retry 流程；不引入草稿 / 发布模型；不改变 runner 执行语义。

## 决策记录

- 日志承载方式由用户从右侧抽屉改为**居中大弹窗**，因为抽屉不方便阅读长日志。
- 运行中**只读**：当前系统没有草稿 / 发布隔离，保存即改定义；直接编辑会让画布与本次运行快照不一致。运行结束或被取消后自动解锁，已有未保存草稿不清空。
- 状态粒度覆盖 Task 节点与 SubPipeline 分组汇总。Task 内部的 CMD/STEP 原子步骤不是独立节点，也没有独立 TaskRun 记录，日志按 Task 查看。
- START / END 不显示状态；Post 节点当前没有 TaskRun 记录，本期不显示状态。
- 节点状态按 `子流水线.任务` 名称与画布 Task 节点 `__task__<子流水线>.<任务>` 匹配；匹配不到的节点不显示状态小条。
- 执行数据：默认展示最新一次 run（按 `created_at` 倒序）；页面空闲时轮询最新 run 与活跃 run，以发现外部触发。

## 接口改动

1. `POST /api/runs/` 响应补充 `project_id`、`definition_id`，供无项目上下文的触发入口（运行历史页）拼出流水线详情 URL。
2. `GET /api/runs/` 增加 `definition_id` 过滤参数（仓储层已支持）；同时增加 `active` 过滤，匹配 `pending` / `running`，用于判定该流水线是否存在活跃 run。
3. 不新增 SSE 接口；复用 `GET /api/runs/{run_id}/logs?follow=true`（`status` + `log` 事件）与 `GET /api/runs/{run_id}`。

## 前端数据流

- `useLatestRun(projectId, definitionId)`：查询最新一次 run 摘要，轻量轮询（5s）以发现外部触发。
- `useActiveRun(projectId, definitionId)`：查询是否存在活跃 run，作为只读锁依据。
- 最新 run id 确定后，`useRun(runId)` 拉取完整任务状态；`useSSELogs(runId)` 复用现有 SSE 实时状态与日志。
  - 仅当「最新 run 处于活跃状态」或「日志弹窗打开」时维持 SSE 连接，避免打开历史 run 页面时无端加载全部历史日志。
  - SSE 的 `taskStatusMap` 与 run tasks 在页面层合并，终态不回退（复用运行详情页的合并逻辑）。
- 触发成功后 `useCreateRun` 已失效 `['runs']`、`['runStats']`、`['pipelines']`；页面上的最新 / 活跃查询随缓存失效立即刷新。

## 触发后的跳转

- `TriggerRunModal` 成功回调不再 `navigate('/runs/:id')`，改为跳转流水线详情：
  - 优先使用响应里的 `project_id`、`definition_id`；
  - 兜底使用弹窗已有的 `defaultDefinitionId` / `defaultProjectId`；
  - URL 生成统一走 `pipelinePaths` 的 helper（当前规范路由 `/projects/:projectId/pipelines/:definitionId`，未注册项目用 `_default`）。
- 当前三个调用点（详情页、列表页、运行历史页）都经过该弹窗；后续触发入口调用同一 helper。
- 历史列表、`/runs/:id`、rerun / retry 的导航保持不变。

## 节点状态与动效

- 新增运行状态上下文（按节点 id 提供 `status` / `taskName` / `started_at` / `duration_ms`），不写入 `node.data`，避免被 YAML 序列化。
- Task 节点：96×96 卡片底边中央挂一个胶囊小条（类似电阻贴在底边）：
  - `pending`：显示「排队」；
  - `running`：小条高亮，图标旋转，耗时实时计时，节点卡片出现呼吸边框；
  - 终态：显示固定耗时（`12s` / `1m 23s` / `1h 02m`）。
  - hover / focus：小条轻微展开露出「日志」入口；点击（含键盘 Enter/Space）打开该节点日志弹窗。按钮使用 `nodrag nopan`，不触发节点拖拽与属性面板。
- SubPipeline 分组：在分组 header 右侧显示聚合状态小条（组内有 failed 则失败；有 running 则运行中；全 skipped 则跳过；全 success 则成功；其余取排队/运行中）。
- 所有动效遵守 `prefers-reduced-motion`；小条文案与图标双通道表达状态，不只依赖颜色。

## 运行中只读

- `isRunLocked = 存在活跃 run`。只读范围：
  - 画布：`WorkflowEditor` 通过新增的 `locked` 语义禁用拖拽、连线、缩放节点、右键增删、添加下一步、属性面板、自动布局；保留平移 / 缩放 / 适应窗口 / 查看日志。
  - YAML：`YamlEditor` 动态 `readOnly`，保存快捷键失效。
  - 页头：保存按钮、节点面板入口、触发运行按钮禁用（带说明）。
- 只读锁定不触发 WorkflowEditor 的「查看模式重建图」逻辑，避免运行开始时冲刷已存在的未保存草稿；解锁后草稿仍在。
- 触发按钮在运行中禁用，避免连续触发导致页面展示的 run 跳变；外部触发的并发运行仍由服务端控制，页面以“存在活跃 run”判定锁。

## 日志弹窗

- 新增 `ExecutionLogDialog`，使用现有 `Dialog`（Radix）并加 `DialogTitle` / `DialogDescription`，尺寸为大号居中弹窗（约 1120px 宽、82vh 高），不使用抽屉。
- 内部复用 `LogViewer` 与 `useSSELogs`：
  - 节点小条点击：初始筛选到该 Task（`selectedTaskId`），弹窗内可清除筛选再切换任务 / 查看全部；工具栏沿用 LogViewer 的任务过滤、级别、搜索、导出、实时状态。
  - 「运行日志」按钮：不筛选，显示全部任务。
- 弹窗头部展示流水线名、最新 run 状态与耗时；关闭后回到画布，画布状态不变。

## 视觉与可访问性

- 沿用现有暖中性 token 与 n8n 式画布：不新增强调色，不使用彩色底徽章；状态色只用于小点 / 图标 / 文字。
- 小条不要影响节点布局与连线；状态变化不造成节点位置跳动。
- 节点日志入口是真正的 `button`，有 `aria-label`（含任务名与当前状态）、可见 focus 环、键盘可达。
- 日志弹窗使用 Radix Dialog 的焦点陷阱、Esc 关闭与标题关联；日志滚动区域 `overscroll-contain`。
- 动画只使用小条展开、运行中呼吸 / 旋转；`motion-reduce` 下关闭动画保留静态状态。

## 验收标准

1. 从流水线详情、流水线列表、运行历史页触发任一流水线后，URL 均为 `/projects/:projectId/pipelines/:definitionId`（或当前规范等价路由）。
2. 打开一个已有运行的流水线页，无 run 记录时显示普通画布；有 run 时 Task 节点底边显示状态与耗时，SubPipeline 组头显示汇总。
3. 触发运行后页面立即显示新 run：节点由排队变为运行中（动效 + 实时耗时）再变为终态；SSE 断线重连不重复日志、不丢节点状态。
4. 运行中存在活跃 run 时画布 / YAML / 保存 / 节点面板 / 触发按钮不可用；结束或取消后自动解锁，未保存草稿保留。
5. 点击节点小条打开居中日志弹窗并筛选到该 Task；点「运行日志」打开全部日志；弹窗内可清除任务筛选再选择其他任务。
6. 运行历史列表、`/runs/:id` 与 rerun / retry 行为不变。
7. 后端测试覆盖 `POST /api/runs/` 新字段、`GET /api/runs/` 的 `definition_id` / `active` 过滤；前端单测覆盖跳转、状态映射、小条交互、只读锁与日志弹窗；真实 e2e 覆盖触发后跳转与实时状态。

## 参考

- n8n 画布与 Canvas Groups 参考截图：`docs/review/screenshots/round15/reference/n8n-canvas-groups.png`
- n8n 官方文档：[Save and publish workflows](https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows)、[Types of executions](https://docs.n8n.io/build/understand-workflows/understand-executions/types-of-executions)、[View executions for a single workflow](https://docs.n8n.io/build/understand-workflows/understand-executions/view-executions-for-a-single-workflow)
- 当前页面基线截图：`.debug/exec-canvas/audit/before-light-1440.png`、`before-dark-1440.png`
