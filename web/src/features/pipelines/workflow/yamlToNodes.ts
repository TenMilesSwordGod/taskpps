import type { Node, Edge } from '@xyflow/react';
import type { PipelineDetail, PipelineConfig, TaskYAML, TaskType, PostConfig, ArtifactDeclaration } from '@/types';
import { layoutGraph } from './layoutGraph';
import { normalizeTopLevelTasks } from '@/utils/normalizePipeline';
import { WORKFLOW_NODE_SIZES, WORKFLOW_EDGE, taskNodeHeight, workflowArrow } from './nodeMetrics';

/**
 * YAML (PipelineDetail) → React Flow nodes + edges 反序列化
 * 将后端数据模型转换为可编辑画布上的节点和边
 *
 * 节点 ID 命名规则（确保确定性，便于双向同步）:
 *   __start__ ── Start 哨兵
 *   __end__   ── End 哨兵
 *   __pipeline__        ── 根 Pipeline 容器
 *   __pipeline__<name>  ── SubPipeline 容器
 *   __task__<sub>.<name> ── Task 容器
 *   __post__<parentId>_<hook> ── Post 父容器
 *   __postchild__<parentPostId>_<hook>_<idx> ── Post 子容器
 *
 * 边数据扩展:
 *   data.edgeType: 'explicit' | 'implicit' | 'post_routing'
 *   data.subpipelineName / data.sourceTask / data.targetTask: 用于序列化
 */

export interface EditorEdgeData {
  edgeType: 'explicit' | 'implicit' | 'post_routing' | 'cross_container' | 'display';
  subpipelineName?: string;
  sourceTask?: string;
  targetTask?: string;
  explicit: boolean;
  implicit: boolean;
  [key: string]: unknown;
}

export interface EditorNodeData {
  label?: string;
  task?: TaskYAML;
  taskType?: TaskType;
  subpipelineName?: string;
  executionStrategy?: string;
  maxConcurrentTasks?: number;
  postVariant?: 'on_fail' | 'on_success' | 'always';
  parentTaskId?: string;
  variant?: 'start' | 'end';
  /**
   * v7 (2026-08): 画布无法可视化编辑顶层 post/artifacts 与 subpipeline.artifacts，
   * 暂存在容器节点 data 中，序列化时原样回填，避免「进编辑模式保存一次就丢」
   */
  post?: PostConfig | null;
  artifacts?: ArtifactDeclaration[];
  /**
   * v7 (2026-08): 暂存完整 config —— 画布只编辑 execution_strategy/max_concurrent_tasks，
   * 旧实现重建 config 时用 env:{}/retry:0/on_failure:'stop' 覆盖，会把 env 变量、
   * timeout、retry、on_failure 等字段静默清空
   */
  config?: PipelineConfig | null;
  /** 顶层 config 原始挂在 config 还是 options 字段，序列化时写回原字段 */
  configField?: 'config' | 'options' | null;
  /** 顶层 options 原始值（config 存在时 options 仍要原样保留，避免画布保存抹掉） */
  options?: PipelineConfig | null;
  [key: string]: unknown;
}

/**
 * v9 (2026-12): 节点尺寸统一来自 nodeMetrics。
 * 旧实现把 180×56 硬编码在这里，新增节点无 style 时由内容撑宽，布局估算与实际 DOM 漂移；
 * 现在任务节点按是否有 when 决定 60/82 高度，宽度 320，足以让 12px 命令在首屏可读。
 * v13 (2026-12-21): 改为 n8n 式图标瓦片节点（116×128），when 只做角标不再改变高度。
 */
function taskSizeStyle(task: TaskYAML): { width: number; height: number } {
  return {
    width: WORKFLOW_NODE_SIZES.task.width,
    height: taskNodeHeight(Boolean(task.when)),
  };
}

/** 推断任务类型 */
function inferType(task: TaskYAML): TaskType {
  // 2026-12-23：与后端 TaskYAML.get_task_type 对齐（判断字段是否为 None，而不是真值）。
  // 新建 steps/plugin/invoke 节点会先写入空配置（steps: []、plugin: ''、invoke 空对象），
  // 用真值判断会把它们误判回 command，导致保存/重载后节点类型丢失。
  if (task.invoke != null) return 'invoke';
  if (task.steps != null) return 'steps';
  if (task.plugin != null) return 'plugin';
  if (task.git != null) return 'git';
  if (task.nexus != null) return 'nexus';
  return 'command';
}

/** 推导 execution_strategy（含继承） */
function resolveStrategy(config: PipelineConfig | null | undefined, topOptions: PipelineConfig | null | undefined): string {
  if (config?.execution_strategy) return config.execution_strategy;
  if (topOptions?.execution_strategy) return topOptions.execution_strategy;
  return 'sequential';
}

export interface YamlToNodesResult {
  nodes: Node<EditorNodeData>[];
  edges: Edge<EditorEdgeData>[];
}

/**
 * 将 PipelineDetail 转换为 React Flow 可编辑节点和边
 *
 * @param pipeline 后端 PipelineDetail 数据
 * @returns 包含节点数组和边数组的结果
 */
export function yamlToNodes(pipeline: PipelineDetail): YamlToNodesResult {
  // v3 (2026-07): 与后端 _normalize 对齐，顶层 tasks 统一包装为同名 SubPipeline。
  // 放在渲染入口而不是只放在 parse 层，保证所有调用方（API 数据/YAML 解析/测试构造）
  // 的渲染行为一致，避免"某入口能看到任务、某入口看不到"。
  pipeline = normalizeTopLevelTasks(pipeline);

  const nodes: Node<EditorNodeData>[] = [];
  const edges: Edge<EditorEdgeData>[] = [];

  /**
   * v2 (2026-12-23，swarm B8 修复): 顶层 pipeline.post 与子流水线 post 现在共用同一套
   * Post 父容器/子节点渲染。旧实现只给 sub.post 建画布节点，顶层 post 只能靠
   * pipelineNode.data.post 暗存，画布上看不到也编不了；拖入的 Post 容器刷新即消失。
   * 抽成 helper 保证两处节点 ID/边语义完全一致。
   */
  const appendPostNodes = (sourceId: string, sourceLabel: string, post: PostConfig | null | undefined) => {
    if (!post) return;
    const postParentId = `__post__${sourceId}_parent`;

    nodes.push({
      id: postParentId,
      type: 'editorPostParent',
      parentId: '__pipeline__',
      position: { x: 0, y: 0 },
      style: { ...WORKFLOW_NODE_SIZES.postParent },
      data: { label: `${sourceLabel} Post`, parentTaskId: sourceId },
    });

    // Post 连接边: source_container → post_parent
    edges.push({
      id: `__edge__post_${sourceId}_to_${postParentId}`,
      source: sourceId,
      sourceHandle: 'post',
      target: postParentId,
      type: 'default',
      // v9 (2026-12): Post 路由边也收敛为中性墨线（独立 critique W4：画布静态结构色 ≤2），
      // 用点划虚线区分于隐式依赖的短虚线，语义由目标 Post 容器承载
      // v22 (2026-12-22，用户反馈连线也不好看): 对齐 n8n，Post 也是主流程连接 → 改回实线，
      // 语义继续由目标 Post 容器与箭头表达，整图不再混用两种虚线节奏。
      markerEnd: workflowArrow('var(--edge)'),
      style: { stroke: 'var(--edge)', strokeWidth: WORKFLOW_EDGE.strokeWidth },
      data: { edgeType: 'post_routing', explicit: true, implicit: false },
    });

    let childIdx = 0;
    for (const hookType of ['on_fail', 'on_success', 'always'] as const) {
      const hookTasks = post[hookType];
      if (!hookTasks || hookTasks.length === 0) continue;

      for (const pt of hookTasks) {
        const childId = `__postchild__${postParentId}_${hookType}_${childIdx}`;
        childIdx++;

        nodes.push({
          id: childId,
          type: 'editorPostChild',
          parentId: postParentId,
          position: { x: 0, y: 0 },
          // v2 (2026-07): 与 layoutGraph 默认估算一致，避免内容撑宽导致越界
          // v9 (2026-12): 尺寸来自 nodeMetrics
          style: { ...WORKFLOW_NODE_SIZES.postChild },
          data: {
            task: pt,
            taskType: inferType(pt),
            postVariant: hookType,
            parentTaskId: postParentId,
          },
        });
      }
    }
  };

  // v7 (2026-08): 与后端 PipelineYAML.get_effective_config 对齐 —— config 优先于 options。
  // 旧实现 options 优先，config+options 并存时画布展示的策略与实际执行不一致。
  const topOptions = pipeline.config ?? pipeline.options ?? null;

  // === Start 节点（固定位置 0,0） ===
  nodes.push({
    id: '__start__',
    type: 'editorStartEnd',
    position: { x: 0, y: 0 },
    // v13 (2026-12-21): 显式尺寸与 nodeMetrics 对齐，避免节点实测前布局按旧默认值估算导致偏移
    style: { ...WORKFLOW_NODE_SIZES.startEnd },
    data: { variant: 'start' },
  });

  // === End 节点（position 在布局后调整） ===
  nodes.push({
    id: '__end__',
    type: 'editorStartEnd',
    position: { x: 800, y: 600 },
    // v13 (2026-12-21): 同上，START/END 使用统一的瓦片尺寸
    style: { ...WORKFLOW_NODE_SIZES.startEnd },
    data: { variant: 'end' },
  });

  // === Pipeline 根容器 ===
  const pipelineId = '__pipeline__';
  nodes.push({
    id: pipelineId,
    type: 'editorPipeline',
    position: { x: 0, y: 0 },
      style: { ...WORKFLOW_NODE_SIZES.pipeline },
    data: {
      label: pipeline.name,
      executionStrategy: resolveStrategy(topOptions, null),
      maxConcurrentTasks: topOptions?.max_concurrent_tasks ?? undefined,
      // v7 (2026-08): 暂存顶层 post/artifacts 与完整 config，供 nodesToYaml 回填
      post: pipeline.post ?? null,
      artifacts: pipeline.artifacts ?? [],
      config: topOptions ?? null,
      configField: pipeline.config ? 'config' : pipeline.options ? 'options' : null,
      options: pipeline.options ?? null,
    },
  });

  // v14 (2026-12-21，用户反馈连线): START/END 的骨架边不再一律连到不可见的 Pipeline 根容器，
  // 改为在所有任务与子流水线建立后，直接连到真实入口任务 / 出口任务（见文件末尾 display 边）。
  // 只有当没有任何可见任务（空流水线）时才回退到容器骨架边。
  const subpipelines = pipeline.pipelines || [];
  const subpipelineOrder: string[] = []; // 拓扑序

  if (subpipelines.length > 0) {
    // === 拓扑排序 SubPipeline ===
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const order: string[] = [];

    function visit(name: string) {
      if (visited.has(name)) return;
      if (visiting.has(name)) return; // 简单处理循环
      visiting.add(name);
      const sub = subpipelines.find(s => s.name === name);
      if (sub?.depends_on) {
        for (const dep of sub.depends_on) {
          visit(dep);
        }
      }
      visiting.delete(name);
      visited.add(name);
      order.push(name);
    }

    for (const sub of subpipelines) {
      visit(sub.name);
    }
    subpipelineOrder.push(...order);

    // === 布局计算 ===
    // 位置交给统一的容器感知布局 layoutGraph 计算（见文件末尾），
    // 这里只构建结构，初始 position 统一 {0,0}，避免两套布局算法互相打架。

    // 先创建所有 SubPipeline 节点
    for (const subName of subpipelineOrder) {
      const sub = subpipelines.find(s => s.name === subName)!;
      const subId = `__pipeline__${sub.name}`;
      const strategy = resolveStrategy(sub.config, topOptions);

      nodes.push({
        id: subId,
        type: 'editorSubPipeline',
        parentId: pipelineId,
        position: { x: 0, y: 0 },
        style: { ...WORKFLOW_NODE_SIZES.subPipeline },
        data: {
          label: sub.name,
          executionStrategy: strategy,
          maxConcurrentTasks: sub.config?.max_concurrent_tasks ?? topOptions?.max_concurrent_tasks ?? undefined,
          // v7 (2026-08): 暂存 subpipeline.artifacts 与完整 config，供 nodesToYaml 回填
          artifacts: sub.artifacts ?? [],
          config: sub.config ?? null,
          // v17 (2026-12-21，用户反馈圆点太多太密): 只有真正配置了 post 钩子的子流水线
          // 才常显第三个 post 端口；其余单靠端口悬停/选中显形，避免每个分组右侧叠两个圆点。
          hasPost: !!(sub.post && (
            sub.post.on_fail?.length || sub.post.on_success?.length || sub.post.always?.length
          )),
        },
      });
    }

    // 创建 Task 节点
    for (const sub of subpipelines) {
      const subId = `__pipeline__${sub.name}`;
      const strategy = resolveStrategy(sub.config, topOptions);

      const tasks = sub.tasks || [];
      // v2 (2026-07): 数据健壮性 —— 同容器重名任务会生成重复节点 ID，
      // 直接击穿 React key 约束并让布局位置互相覆盖；depends_on 引用不存在的任务
      // 会生成悬空边（React Flow 无法渲染）。这里在反序列化层做最小容错：
      // 重名任务只保留第一个，depends_on 只对存在的任务建边。
      const validTaskNames = new Set(tasks.map((t) => t.name));
      const renderedTaskNames = new Set<string>();
      let lastRenderedTaskName: string | null = null;

      for (let i = 0; i < tasks.length; i++) {
        const task = tasks[i];

        if (renderedTaskNames.has(task.name)) {
          // 重名任务：跳过渲染并显式告警，避免画布静默损坏
          console.warn(
            `[yamlToNodes] SubPipeline "${sub.name}" 存在重名任务 "${task.name}"，已跳过重复项`,
          );
          continue;
        }
        renderedTaskNames.add(task.name);

        const taskId = `__task__${sub.name}.${task.name}`;

        nodes.push({
          id: taskId,
          type: 'editorTask',
          parentId: subId,
          position: { x: 0, y: 0 },
          // v2 (2026-07): 显式尺寸必须与 layoutGraph 的默认估算一致。
          // 否则节点在浏览器中由内容自适应宽度（when 标签/长名称会撑宽），
          // 初始布局按 180 估算会导致子节点越出容器（e2e 实测暴露）。
          // v9 (2026-12): 320×60/82 来自 nodeMetrics；when 行不再溢出固定高度。
          style: taskSizeStyle(task),
          data: {
            task,
            taskType: inferType(task),
            subpipelineName: sub.name,
          },
        });

        // depends_on 显式边 —— 仅当被依赖任务存在时创建，避免悬空边
        // v3 (2026-07): 去重 + 跳过自依赖 —— 重复依赖会生成相同边 ID（React key 冲突），
        // 自依赖会生成自环边（执行引擎同样将其视为非法环）
        const seenDeps = new Set<string>();
        for (const dep of task.depends_on || []) {
          if (dep === task.name || seenDeps.has(dep)) continue;
          seenDeps.add(dep);
          if (!validTaskNames.has(dep)) continue;
          edges.push({
            id: `__edge__${sub.name}.${dep}_to_${sub.name}.${task.name}`,
            source: `__task__${sub.name}.${dep}`,
            target: taskId,
            type: 'default',
            markerEnd: workflowArrow('var(--edge)'),
            style: { stroke: 'var(--edge)', strokeWidth: WORKFLOW_EDGE.strokeWidth },
            data: {
              edgeType: 'explicit',
              subpipelineName: sub.name,
              sourceTask: dep,
              targetTask: task.name,
              explicit: true,
              implicit: false,
            },
          });
        }

        // 隐式边（sequential 且任务没有任何显式 depends_on 时）
        // v2 (2026-07): 与执行引擎语义对齐（server/taskpps/domain/dag.py:30 — 仅当
        // depends_on 为空才补充"依赖前一个任务"）。原实现只要前一个任务不在
        // depends_on 里就补边，会把菱形依赖渲染成串行长链（截图/压测暴露）。
        // 注意用 lastRenderedTaskName：重名跳过时 tasks[i-1] 可能未渲染
        if (lastRenderedTaskName !== null && strategy !== 'parallel') {
          const hasExplicitDeps = (task.depends_on?.length ?? 0) > 0;
          if (!hasExplicitDeps) {
            edges.push({
              id: `__edge__implicit_${sub.name}.${lastRenderedTaskName}_to_${sub.name}.${task.name}`,
              source: `__task__${sub.name}.${lastRenderedTaskName}`,
              target: taskId,
              type: 'default',
              markerEnd: workflowArrow('var(--edge)'),
              // v22 (2026-12-22，用户反馈连线也不好看): n8n 的主流程连接是实线，只有非主连接（AI 端口等）才虚线；
              // 本应用的隐式顺序依赖属于主流程，去掉短虚线，避免整张画布出现杂乱的虚线箭头。
              style: { stroke: 'var(--edge)', strokeWidth: WORKFLOW_EDGE.strokeWidth },
              data: {
                edgeType: 'implicit',
                subpipelineName: sub.name,
                sourceTask: lastRenderedTaskName,
                targetTask: task.name,
                explicit: false,
                implicit: true,
              },
            });
          }
        }

        lastRenderedTaskName = task.name;
      }

      // === Post 处理 ===
      appendPostNodes(subId, sub.name, sub.post);
    }

    // 跨 SubPipeline depends_on 边
    // v2 (2026-07): 去掉"源/目标容器都必须有任务"的限制 —— 空容器同样表达顺序依赖，
    // 否则空容器与下游容器的先后关系在布局中丢失（压力测试暴露：normal 不再排在 empty-one 下方）。
    // v3 (2026-07): 去重 + 跳过自依赖，避免重复边 ID 与容器自环边。
    for (const sub of subpipelines) {
      const seenSubDeps = new Set<string>();
      for (const dep of sub.depends_on || []) {
        if (dep === sub.name || seenSubDeps.has(dep)) continue;
        seenSubDeps.add(dep);
        const depExists = subpipelines.some(s => s.name === dep);
        if (depExists) {
          edges.push({
            id: `__edge__cross_pipeline_${dep}_${sub.name}`,
            source: `__pipeline__${dep}`,
            sourceHandle: 'out',
            target: `__pipeline__${sub.name}`,
            targetHandle: 'in',
            type: 'default',
            // v14 (2026-12-21，对齐 n8n 参考): 跨子流水线依赖改用与普通连线一致的中性灰虚线，
            // 避免画布上出现抢眼的黑色虚线箭头；分组框现在有细描边，箭头能明确锚定到分组边缘。
            // v22 (2026-12-22，用户反馈连线也不好看): n8n 的主流程连接全为实线（仅非主连接虚线）；
            // 跨子流水线依赖也是主流程 → 去掉虚线，和组内连线统一为 2px 中性灰实线。
            markerEnd: workflowArrow('var(--edge)'),
            style: { stroke: 'var(--edge)', strokeWidth: WORKFLOW_EDGE.strokeWidth },
            data: { edgeType: 'cross_container', explicit: true, implicit: false },
          });
        }
      }
    }
  }

  // v2 (2026-12-23): 顶层 pipeline.post 也渲染为 Post 容器，支持可视化查看/编辑/拖入
  appendPostNodes(pipelineId, pipeline.name, pipeline.post);

  /*
   * v14 (2026-12-21，用户反馈连线/箭头): START/END 不再一律连到不可见的 Pipeline 根容器。
   * v17 (2026-12-21，用户反馈): START 应接入口 SubPipeline 容器的 in 端口，END 从出口
   * SubPipeline 容器的 out 端口接入，而不是直接插到容器内部的首/尾 Task 瓦片上 ——
   * 后者让「entry 分组」本身看起来没有入口，也让并行分支出现多条 par-a/par-b→END 的显示边。
   * - 入口容器 = 没有 depends_on 的根级 SubPipeline（与执行起点一致）；
   * - 出口容器 = 不被任何子流水线依赖的叶子 SubPipeline（与执行终点一致）；
   * - display 边不写入 YAML（nodesToYaml 跳过）；layoutGraph 的 liftToLayer 仍会把它们
   *   提升成 start→pipeline→end，保证根层布局方向不变；
   * - 空流水线/循环依赖等找不到根/叶时回退到原容器骨架边，避免 START/END 孤立。
   */
  const dependedByOthers = new Set<string>();
  for (const sub of subpipelines) {
    for (const dep of sub.depends_on ?? []) dependedByOthers.add(dep);
  }
  const rootSubs = subpipelines.filter((sub) => (sub.depends_on?.length ?? 0) === 0);
  const leafSubs = subpipelines.filter((sub) => !dependedByOthers.has(sub.name));

  const makeDisplayEdge = (
    source: string,
    target: string,
    id: string,
    sourceHandle?: string,
  ): Edge<EditorEdgeData> => ({
    id,
    source,
    target,
    ...(sourceHandle ? { sourceHandle } : null),
    targetHandle: 'in',
    type: 'default',
    markerEnd: workflowArrow('var(--edge)'),
    style: { stroke: 'var(--edge)', strokeWidth: WORKFLOW_EDGE.strokeWidth },
    data: { edgeType: 'display', explicit: true, implicit: false },
  });

  let displayEdgeCount = 0;
  // 只在有 SubPipeline 容器时接容器；空流水线走下方骨架边回退。
  if (subpipelines.length > 0 && rootSubs.length > 0 && leafSubs.length > 0) {
    for (const sub of rootSubs) {
      const subId = `__pipeline__${sub.name}`;
      edges.push(
        makeDisplayEdge('__start__', subId, `__edge__display_start_to_${subId}`, 'out'),
      );
      displayEdgeCount += 1;
    }
    for (const sub of leafSubs) {
      const subId = `__pipeline__${sub.name}`;
      edges.push(makeDisplayEdge(subId, '__end__', `__edge__display_${subId}_to_end`, 'out'));
      displayEdgeCount += 1;
    }
  }
  if (displayEdgeCount === 0) {
    // 空流水线/无可见任务：保留容器骨架边，避免 START/END 变成孤立节点
    edges.push({
      id: `__edge__start_to_pipeline`,
      source: '__start__',
      target: pipelineId,
      type: 'default',
      markerEnd: workflowArrow('var(--edge)'),
      style: { stroke: 'var(--edge)', strokeWidth: WORKFLOW_EDGE.strokeWidth },
      data: { edgeType: 'cross_container', explicit: true, implicit: false },
    });
    edges.push({
      id: `__edge__pipeline_to_end`,
      source: pipelineId,
      sourceHandle: 'out',
      target: '__end__',
      type: 'default',
      markerEnd: workflowArrow('var(--edge)'),
      style: { stroke: 'var(--edge)', strokeWidth: WORKFLOW_EDGE.strokeWidth },
      data: { edgeType: 'cross_container', explicit: true, implicit: false },
    });
  }

  // === 统一布局 ===
  // 结构构建完成后交给容器感知布局，初始加载与"自动布局"按钮结果一致，
  // 避免两套布局算法造成模式切换时的位置跳变。
  const laidOutNodes = layoutGraph(nodes, edges);

  return { nodes: laidOutNodes, edges };
}

/**
 * 将画布 nodes/edges 反向推导出节点间层级关系
 * 用于 nodesToYAML 序列化时确定 parent 关系
 *
 * @returns { subNames, tasksBySub } 子流水线名列表及各子流水线下的 task 列表
 */
export function extractYamlStructure(nodes: Node<EditorNodeData>[], _edges: Edge<EditorEdgeData>[]): {
  subNames: string[];
  tasksBySub: Map<string, string[]>;
} {
  // v8 (2026-12): 保留 edges 参数以兼容既有调用签名（当前结构推断只依赖节点）
  void _edges;
  const subNames: string[] = [];
  const tasksBySub = new Map<string, string[]>();

  for (const node of nodes) {
    if (node.type === 'editorSubPipeline' && node.data?.label) {
      subNames.push(node.data.label);
    }
    if (node.type === 'editorTask' && node.data?.subpipelineName && node.data?.task?.name) {
      const subName = node.data.subpipelineName;
      if (!tasksBySub.has(subName)) tasksBySub.set(subName, []);
      tasksBySub.get(subName)!.push(node.data.task.name);
    }
  }

  return { subNames, tasksBySub };
}
