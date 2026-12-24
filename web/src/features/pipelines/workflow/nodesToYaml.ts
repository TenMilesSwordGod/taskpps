import type { Node, Edge } from '@xyflow/react';
import type { PipelineDetail, PipelineConfig, TaskYAML, SubPipeline, PostConfig, ArtifactDeclaration } from '@/types';
import type { EditorNodeData, EditorEdgeData } from './yamlToNodes';

/**
 * React Flow nodes + edges → PipelineDetail 序列化
 * 将可编辑画布上的节点和边转换回后端 YAML 数据模型
 *
 * 处理逻辑:
 *   1. 按 parentId 结构解析 Task 归属的 SubPipeline
 *   2. 同容器 task→task 边 → depends_on
 *   3. 跨容器边（task/sub 之间）→ target SubPipeline 的 depends_on（后端不支持任务级跨容器依赖）
 *   4. 根级 task → 包装为以流水线名命名的隐式 SubPipeline（与后端 _normalize 对齐）
 *   5. 收集 Post 父容器 → Post 子容器关系
 *   6. 无法映射的连线（如 START→END 直连）显式报错，绝不静默丢数据
 *
 * 注意: 隐式边不参与序列化（它们由 execution_strategy 运行时决定）
 *
 * v3 (2026-07): 重大修复 ——
 *   - 原实现依赖 data.subpipelineName 分组，但拖拽新增的 task 该字段恒为空，
 *     保存时任务静默丢失；改为沿 parentId 链解析真实归属
 *   - 跨容器手动连线此前被静默丢弃，现映射为 sub 级依赖
 *   - 根级 task 此前直接报错"所有 Task 必须位于 SubPipeline 内"，现支持保存
 */

export interface SerializationResult {
  pipeline: PipelineDetail | null;
  errors: string[];
}

/**
 * 从小写 postVariant 转换为 PostConfig key
 */
function postVariantToKey(variant: string): 'on_fail' | 'on_success' | 'always' | null {
  if (variant === 'on_fail') return 'on_fail';
  if (variant === 'on_success') return 'on_success';
  if (variant === 'always') return 'always';
  return null;
}

/**
 * 从 nodes + edges 重建 PipelineDetail
 *
 * @param nodes React Flow 节点数组
 * @param edges React Flow 边数组
 * @returns 序列化结果，包含 PipelineDetail 或错误信息列表
 */
export function nodesToYaml(
  nodes: Node<EditorNodeData>[],
  edges: Edge<EditorEdgeData>[],
): SerializationResult {
  const errors: string[] = [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  // === 查找根 Pipeline 名称 ===
  const pipelineNode = nodes.find(n => n.id === '__pipeline__' || n.type === 'editorPipeline');
  const pipelineName = (pipelineNode?.data?.label as string) || 'unnamed';

  // === 收集节点 ===
  const subPipelineNodes = nodes.filter(n => n.type === 'editorSubPipeline');
  const taskNodes = nodes.filter(n => n.type === 'editorTask');
  const postParentNodes = nodes.filter(n => n.type === 'editorPostParent');
  const postChildNodes = nodes.filter(n => n.type === 'editorPostChild');

  /**
   * 沿 parentId 链解析节点归属的 SubPipeline 名。
   * start/end/pipeline 返回 null；task 找到最近的祖先 SubPipeline；
   * 无容器祖先的 task 返回 null（根级任务）。
   */
  function resolveSubName(node: Node<EditorNodeData> | undefined): string | null {
    if (!node) return null;
    if (node.type === 'editorSubPipeline') return (node.data?.label as string) || null;
    if (node.type === 'editorStartEnd' || node.type === 'editorPipeline') return null;
    let cur = node.parentId ? nodeMap.get(node.parentId) : undefined;
    while (cur) {
      if (cur.type === 'editorSubPipeline') return (cur.data?.label as string) || null;
      cur = cur.parentId ? nodeMap.get(cur.parentId) : undefined;
    }
    // 防御：兼容历史数据的 data.subpipelineName（拖拽新增节点该字段恒为空）
    return (node.data?.subpipelineName as string) || null;
  }

  // === Task 分组：按归属 sub，无归属的进入根级任务 ===
  const subMap = new Map<string, { subNode: Node<EditorNodeData>; taskNodes: Node<EditorNodeData>[] }>();
  // v2 (2026-12-23，swarm B9 修复): 同名 SubPipeline 若直接用 Map 覆盖，前一个分组及其任务会
  // 在序列化时被静默合并，保存成功后用户数据丢失。必须先显式报错并拒绝写出。
  const subNameCounts = new Map<string, number>();
  for (const subNode of subPipelineNodes) {
    const name = subNode.data?.label as string;
    if (!name) continue;
    subNameCounts.set(name, (subNameCounts.get(name) ?? 0) + 1);
    subMap.set(name, { subNode, taskNodes: [] });
  }
  for (const [name, count] of subNameCounts) {
    if (count > 1) {
      errors.push(`子流水线名称重复: "${name}"（同一流水线内 subpipeline name 必须唯一）`);
    }
  }

  const rootTaskNodes: Node<EditorNodeData>[] = [];
  for (const tn of taskNodes) {
    if (!tn.data?.task) continue;
    const sn = resolveSubName(tn);
    if (sn && subMap.has(sn)) {
      subMap.get(sn)!.taskNodes.push(tn);
    } else {
      rootTaskNodes.push(tn);
    }
  }

  // v2 (2026-12-23，swarm B9 修复): 同一容器内任务重名会被后端拒绝（且画布编辑前
  // 顶部仍显示校验通过）。在序列化阶段就收集重名并返回错误，避免写出「看似合法」的 YAML。
  const collectDuplicateTaskNames = (list: Node<EditorNodeData>[], scope: string) => {
    const seen = new Set<string>();
    for (const tn of list) {
      const name = tn.data?.task?.name;
      if (typeof name !== 'string' || !name.trim()) continue;
      if (seen.has(name)) {
        errors.push(`任务名称重复: "${name}"（子流水线 "${scope}"）`);
      }
      seen.add(name);
    }
  };
  for (const [, group] of subMap) {
    collectDuplicateTaskNames(group.taskNodes, group.subNode.data?.label as string);
  }
  collectDuplicateTaskNames(rootTaskNodes, pipelineName);

  // === 边语义解析 ===
  const taskDependsMap = new Map<string, Set<string>>(); // targetTaskId → dep task names
  const subDependsMap = new Map<string, Set<string>>(); // targetSubName → sourceSubName 集合
  const postParentSourceMap = new Map<string, string>(); // postParentId → 源容器 id
  const unmappableEdgeIds: string[] = [];

  const addTaskDep = (targetId: string, depName: string | undefined) => {
    if (!depName) return;
    if (!taskDependsMap.has(targetId)) taskDependsMap.set(targetId, new Set());
    taskDependsMap.get(targetId)!.add(depName);
  };
  const addSubDep = (targetSub: string, sourceSub: string) => {
    if (targetSub === sourceSub) return;
    if (!subDependsMap.has(targetSub)) subDependsMap.set(targetSub, new Set());
    subDependsMap.get(targetSub)!.add(sourceSub);
  };

  for (const edge of edges) {
    // 隐式边不序列化（由 execution_strategy 在运行时决定）
    if (edge.data?.edgeType === 'implicit') continue;
    // v14 (2026-12-21): START/END 的展示边由拓扑自动生成，不写回 YAML（与固定骨架边同义）
    if (edge.data?.edgeType === 'display') continue;

    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);
    if (!sourceNode || !targetNode) continue; // 悬空边防御（反序列化层已过滤）

    // 1) Post 路由：容器 → Post 父容器
    if (targetNode.type === 'editorPostParent') {
      if (sourceNode.type === 'editorSubPipeline' || sourceNode.type === 'editorPipeline') {
        postParentSourceMap.set(targetNode.id, sourceNode.id);
      } else {
        unmappableEdgeIds.push(edge.id);
      }
      continue;
    }

    // 2) 哨兵固定拓扑（START→Pipeline→END 固定存在，无需序列化）
    if (sourceNode.type === 'editorStartEnd' || targetNode.type === 'editorStartEnd') {
      const isFixedTopology =
        (sourceNode.id === '__start__' && targetNode.id === '__pipeline__') ||
        (sourceNode.id === '__pipeline__' && targetNode.id === '__end__');
      if (!isFixedTopology) unmappableEdgeIds.push(edge.id);
      continue;
    }

    const sourceSub = resolveSubName(sourceNode);
    const targetSub = resolveSubName(targetNode);

    // 3) 两端都在容器内
    if (sourceSub && targetSub) {
      if (sourceSub === targetSub) {
        // 同容器：只有 task→task 有意义
        if (sourceNode.type === 'editorTask' && targetNode.type === 'editorTask') {
          addTaskDep(targetNode.id, sourceNode.data?.task?.name);
        } else {
          unmappableEdgeIds.push(edge.id);
        }
      } else {
        // 跨容器：统一映射为 sub 级依赖（后端依赖模型的粒度就是 sub）
        addSubDep(targetSub, sourceSub);
      }
      continue;
    }

    // 4) 两端都是根级 task
    if (!sourceSub && !targetSub) {
      if (sourceNode.type === 'editorTask' && targetNode.type === 'editorTask') {
        addTaskDep(targetNode.id, sourceNode.data?.task?.name);
        continue;
      }
    }

    // 5) 根级 task 与容器内节点混连、或其它无法表达的结构 → 显式报错
    unmappableEdgeIds.push(edge.id);
  }

  if (unmappableEdgeIds.length > 0) {
    errors.push(
      `存在无法保存的连线（请删除后重试）: ${unmappableEdgeIds.join(', ')}`,
    );
  }

  // v2 (2026-12-23，swarm B8 修复): 画布根层拖入的 Post 父容器可能还没连线；
  // 旧实现因没有 postParentSourceMap 而不落 YAML，切换 YAML 面板重挂后节点消失。
  // 默认把它接到顶层 pipeline 的 post（用户后续仍可连线到指定子流水线）。
  for (const pn of postParentNodes) {
    if (!postParentSourceMap.has(pn.id)) {
      postParentSourceMap.set(pn.id, '__pipeline__');
    }
  }
  const rootPostParents = postParentNodes.filter(
    (pn) => postParentSourceMap.get(pn.id) === '__pipeline__',
  );
  if (rootPostParents.length > 1) {
    errors.push('顶层 Post 容器只能有一个（请删除多余的 Post 容器）');
  }

  // === 收集 Post 数据 ===
  // postParentId → { hookType → TaskYAML[] }
  const postDataMap = new Map<string, Map<string, TaskYAML[]>>();

  for (const child of postChildNodes) {
    const parentId = child.parentId;
    if (!parentId) continue;

    const variant = child.data?.postVariant as string | undefined;
    const task = child.data?.task as TaskYAML | undefined;
    if (!variant || !task) continue;

    const key = postVariantToKey(variant);
    if (!key) continue;

    if (!postDataMap.has(parentId)) {
      postDataMap.set(parentId, new Map());
    }
    const hookMap = postDataMap.get(parentId)!;
    if (!hookMap.has(key)) {
      hookMap.set(key, []);
    }
    hookMap.get(key)!.push({ ...task });
  }

  // === 构建 SubPipeline 列表 ===
  const subpipelines: SubPipeline[] = [];

  const serializeTasks = (tns: Node<EditorNodeData>[]): TaskYAML[] => {
    // 按画布 y 坐标排序，保留用户看到的顺序
    // v13 (2026-12-21): 画布改为 LTR，先后顺序改由 x 坐标表达（同一 rank 的并行分支再按 y 排序）；
    // 若仍只按 y 排序，所有同排任务 y 相同，YAML 顺序会退化为不稳定顺序。
    const sorted = [...tns].sort(
      (a, b) => a.position.x - b.position.x || a.position.y - b.position.y,
    );
    return sorted.map((tn) => {
      const originalTask = tn.data?.task as TaskYAML;
      const serialized = {
        ...originalTask,
        depends_on: [...(taskDependsMap.get(tn.id) ?? [])],
      } as TaskYAML;
      // v2 (2026-12-23，swarm B3 修复): 旧实现无条件补 env:{} 与 retry:0，导致任何画布
      // 改动都给所有任务注入 retry:0；这里只在原任务确实有该字段时保留，避免噪声写回。
      if (originalTask.env === undefined) delete (serialized as Partial<TaskYAML>).env;
      if (originalTask.retry === undefined) delete (serialized as Partial<TaskYAML>).retry;
      return serialized;
    });
  };

  for (const [subName, { subNode, taskNodes: tns }] of subMap) {
    const tasks = serializeTasks(tns);

    const subDepends = subDependsMap.get(subName);
    const subPipeline: SubPipeline = {
      name: subName,
      depends_on: subDepends ? [...subDepends] : [],
      tasks,
    };

    // v7 (2026-08): 回填画布不可编辑的 subpipeline.artifacts（yamlToNodes 暂存）
    const subArtifacts = subNode.data?.artifacts as ArtifactDeclaration[] | undefined;
    if (subArtifacts?.length) {
      subPipeline.artifacts = subArtifacts;
    }

    // 填充 config
    // v7 (2026-08): 以 yamlToNodes 暂存的原始 config 为基底做 merge ——
    // 旧实现从零重建，会把 env 变量/timeout/retry/on_failure 等非画布字段清空
    // v2 (2026-12-23，swarm B3 修复): 旧实现即使没有 config 也凭空创建
    // {retry:0,on_failure:'stop',execution_strategy:'sequential'}，还会把后端默认的
    // on_failure:'fail' 改写成 'stop'。现在以原始 config 为基底，只在确实需要写入
    // execution_strategy（原值存在或用户改为 parallel）或并发数时才创建/更新 config。
    const baseSubConfig = (subNode.data?.config as PipelineConfig | null | undefined) ?? null;
    const subStrategy =
      typeof subNode.data?.executionStrategy === 'string'
        ? (subNode.data.executionStrategy as string)
        : undefined;
    const subMaxConcurrent =
      subNode.data?.maxConcurrentTasks != null
        ? (subNode.data.maxConcurrentTasks as number)
        : undefined;
    const shouldWriteSubConfig =
      baseSubConfig !== null ||
      subMaxConcurrent !== undefined ||
      (subStrategy !== undefined &&
        (baseSubConfig?.execution_strategy !== undefined || subStrategy === 'parallel'));
    if (shouldWriteSubConfig) {
      const nextConfig = { ...(baseSubConfig ?? {}) } as PipelineConfig;
      if (
        subStrategy !== undefined &&
        (baseSubConfig?.execution_strategy !== undefined || subStrategy === 'parallel')
      ) {
        nextConfig.execution_strategy = subStrategy;
      }
      if (subMaxConcurrent !== undefined) {
        nextConfig.max_concurrent_tasks = subMaxConcurrent;
      }
      subPipeline.config = nextConfig;
    }

    // 查找该 SubPipeline 的 Post 数据
    const subId = subNode.id;
    const postParentNode = postParentNodes.find(pn => {
      const sourceSubId = postParentSourceMap.get(pn.id);
      return sourceSubId === subId;
    });

    if (postParentNode && postDataMap.has(postParentNode.id)) {
      const hookMap = postDataMap.get(postParentNode.id)!;
      const postConfig: PostConfig = {};
      for (const [hookType, hookTasks] of hookMap) {
        if (hookType === 'on_fail') postConfig.on_fail = hookTasks;
        else if (hookType === 'on_success') postConfig.on_success = hookTasks;
        else if (hookType === 'always') postConfig.always = hookTasks;
      }
      if (Object.keys(postConfig).length > 0) {
        subPipeline.post = postConfig;
      }
    }

    subpipelines.push(subPipeline);
  }

  // === 根级 tasks → 隐式 SubPipeline ===
  // 与后端 _normalize 一致：以流水线名命名；若已存在同名 sub 则加后缀避免冲突。
  // 这样根级任务不会因为后端"pipelines 优先"的解析顺序而被忽略。
  if (rootTaskNodes.length > 0) {
    const implicitName = subMap.has(pipelineName) ? `${pipelineName}-root` : pipelineName;
    subpipelines.push({
      name: implicitName,
      depends_on: [],
      tasks: serializeTasks(rootTaskNodes),
    });
  }

  // === Pipeline 顶层 options ===
  // v7 (2026-08): 以暂存的原始 config 为基底 merge，避免清空 env/timeout 等字段
  // v2 (2026-12-23): 同子流水线 config，顶层也不再注入 retry/on_failure 默认值与空 env
  const baseTopConfig = (pipelineNode?.data?.config as PipelineConfig | null | undefined) ?? null;
  const topStrategy =
    typeof pipelineNode?.data?.executionStrategy === 'string'
      ? (pipelineNode.data.executionStrategy as string)
      : undefined;
  const topMaxConcurrent =
    pipelineNode?.data?.maxConcurrentTasks != null
      ? (pipelineNode.data.maxConcurrentTasks as number)
      : undefined;
  const shouldWriteTopConfig =
    pipelineNode?.data?.executionStrategy !== undefined &&
    (baseTopConfig !== null ||
      topMaxConcurrent !== undefined ||
      (topStrategy !== undefined &&
        (baseTopConfig?.execution_strategy !== undefined || topStrategy === 'parallel')));
  const topOptions = shouldWriteTopConfig
    ? {
        ...(baseTopConfig ?? {}),
        ...(topStrategy !== undefined &&
        (baseTopConfig?.execution_strategy !== undefined || topStrategy === 'parallel')
          ? { execution_strategy: topStrategy }
          : {}),
        ...(topMaxConcurrent !== undefined ? { max_concurrent_tasks: topMaxConcurrent } : {}),
      }
    : undefined;

  // === 验证 ===
  // v18 (2026-12-22，用户反馈「改画布后保存 internal error」):
  // 不再拒绝空 SubPipeline（如画布上新增 SubPipeline 后还没加任务、或把某组任务全删了）。
  // 旧实现直接 errors.push，nodesToYaml 返回 null → 页头保存 toast「保存失败: SubPipeline 不能为空」，
  // 用户会误以为是后端错误且无法保存草稿；后端 PipelineLoader/Pydantic 接受 tasks: []（已用 API 验证），
  // 因此允许写出空任务列表，待用户后续补任务再执行。
  // 检查空 Task
  for (const tn of taskNodes) {
    if (!tn.data?.task?.name) {
      errors.push(`Task 节点 ${tn.id} 缺少名称`);
    }
  }

  const pipeline: PipelineDetail = {
    name: pipelineName,
    pipelines: subpipelines,
  };

  // v2 (2026-12-23): 顶层 post 与 sub pipeline 一样从 Post 节点重建；删除 Post 容器后
  // 不再回退到旧的 data.post（否则删除会被静默还原）。artifacts 仍按原逻辑回填。
  const rootPostParent = rootPostParents[0];
  if (rootPostParent) {
    const hookMap = postDataMap.get(rootPostParent.id);
    const rootPost: PostConfig = {};
    if (hookMap) {
      for (const [hookType, hookTasks] of hookMap) {
        if (hookType === 'on_fail') rootPost.on_fail = hookTasks;
        else if (hookType === 'on_success') rootPost.on_success = hookTasks;
        else if (hookType === 'always') rootPost.always = hookTasks;
      }
    }
    pipeline.post = rootPost;
  }
  const topArtifacts = pipelineNode?.data?.artifacts as ArtifactDeclaration[] | undefined;
  if (topArtifacts?.length) {
    pipeline.artifacts = topArtifacts;
  }

  if (topOptions) {
    // v7 (2026-08): 写回原始字段（config 或 options），避免无谓的字段搬家；
    // config 优先时，原始 options 若存在需原样保留，不能被画布保存抹掉
    if (pipelineNode?.data?.configField === 'config') {
      pipeline.config = topOptions as PipelineDetail['config'];
      const rawOptions = pipelineNode?.data?.options as PipelineConfig | null | undefined;
      if (rawOptions) {
        pipeline.options = rawOptions;
      }
    } else {
      pipeline.options = topOptions as PipelineDetail['options'];
    }
  }

  return { pipeline: errors.length > 0 ? null : pipeline, errors };
}
