import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Trash2Icon, XIcon } from 'lucide-react';
import type { Edge, Node } from '@xyflow/react';
import { toast } from 'sonner';
import type { TaskYAML } from '@/types';
import { Form } from '@/components/form/form';
import { FormField } from '@/components/form/form-field';
import { Button } from '@/components/ui/button';
import { FieldGroup } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import type { EditorEdgeData, EditorNodeData } from './yamlToNodes';
import { POST_VARIANT_META, nodeIdentity } from './nodeMeta';
import { FormSection } from './formSection';
import TaskConfigFields from './TaskConfigFields';
import DependencyListEditor from './DependencyListEditor';
import {
  EMPTY_FORM_VALUES,
  buildFormValues,
  propertySchema,
  resolveTaskConfigType,
  type PropertyFormValues,
} from './propertyForm';
import {
  createDependencyEdge,
  dependencyExists,
  dependencyNodeLabel,
  getDependencyCandidates,
  isDependencyEditableNode,
  recomputeTaskDependsOn,
  removeDependencyEdges,
  wouldCreateCycle,
  type DependencyDirection,
  type DependencyItem,
} from './dependencyEditing';

/**
 * 属性编辑面板 — 右侧 Sheet
 * 选中节点后在右侧弹出，编辑完关闭
 *
 * 支持节点类型:
 *   - editorTask: 编辑 Task 所有属性
 *   - editorSubPipeline: 编辑 SubPipeline 配置
 *   - editorPostParent: 编辑 Post 父容器
 *   - editorPostChild: 编辑 Post 子容器
 *   - editorStartEnd: 极简编辑
 *   - editorPipeline: 编辑 Pipeline 配置
 *
 * v8 (2026-12): 旧 Drawer/Input/Select/InputNumber/Divider/Typography/按钮封装
 *   → Sheet + RHF/zod + FormField + shadcn Input/Textarea/Select/Button/Separator；
 *   保留 onSave/onDelete/onClose 回调契约与字段可见性规则。
 * v9 (2026-12): 观感重做 —— 头部增加节点类型身份（图标 + 类型标签，与画布卡片同一套 nodeMeta），
 *   表单按基础信息/命令/执行控制/调度策略分组；底部删除操作降为安静的危险 ghost 按钮，
 *   确认仍为唯一主操作。字段、校验、RHF/zod、Select 选项与保存/删除语义完全保留。
 * v12 (2026-12-18，第五轮 Apple × Vercel/Linear 去 AI 感)：
 *   - Sheet 改为玻璃 inspector（bg-card/95 + backdrop-blur-xl），标题 17/600，去掉 icon 底瓦片（单色 14px）；
 *   - 表单保持填充式控件，不再给每个 Input 手写 bg-card 覆盖；分组之间只用留白（去掉 3 条 Separator）；
 *   - 底部按钮胶囊化（取消 outline / 确认黑或白主操作 / 删除 ghost 红），字段与校验/保存/删除契约不变。
 */

interface PropertyPanelProps {
  selectedNode: Node<EditorNodeData> | null;
  visible: boolean;
  onClose: () => void;
  onSave: (updatedNode: Node<EditorNodeData>) => void;
  onDelete: (nodeId: string) => void;
  /**
   * v13 (2026-12-21，n8n 式 NDV 三栏详情)：画布当前节点/连线，用于在「输入 / 输出」两栏展示
   * 真实上下游依赖与节点元数据。均为可选：旧调用方（单测只关心参数表单）不传也能渲染。
   */
  nodes?: Node<EditorNodeData>[];
  edges?: Edge<EditorEdgeData>[];
  /**
   * 2026-12-23（用户要求弹窗内编辑上下游）：依赖增删会同时改变选中节点/目标节点与连线，
   * 因此提供整图保存回调；未提供时退回旧 onSave(node) 契约（兼容既有单测/调用方）。
   */
  onSaveGraph?: (
    updatedNodes: Node<EditorNodeData>[],
    updatedEdges: Edge<EditorEdgeData>[],
  ) => void;
  /**
   * v14 (2026-12-21，用户反馈): 查看模式点击节点也打开只读属性框。
   * 只读时表单控件 disabled、隐藏保存/删除，只保留关闭按钮；不影响编辑模式契约。
   */
  readOnly?: boolean;
}

/** NDV 侧栏的只读分区标题（v13） */
function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h3 className="text-[12px] font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export default function PropertyPanel({
  selectedNode,
  visible,
  onClose,
  onSave,
  onDelete,
  nodes,
  edges,
  onSaveGraph,
  readOnly = false,
}: PropertyPanelProps) {
  const form = useForm<PropertyFormValues>({
    resolver: zodResolver(propertySchema),
    defaultValues: EMPTY_FORM_VALUES,
  });
  // 2026-12-23：依赖编辑先在弹窗本地草稿里改，点「确认」才同步画布/YAML；
  // 取消时草稿随弹窗关闭丢弃，避免"点一下依赖就永久改变画布"的隐式提交。
  const [draftNodes, setDraftNodes] = useState<Node<EditorNodeData>[]>(() => nodes ?? []);
  const [draftEdges, setDraftEdges] = useState<Edge<EditorEdgeData>[]>(() => edges ?? []);

  // 初始化/切换节点时重置编辑数据；仅依赖 selectedNode?.id/visible，
  // 避免把 form（每次渲染可能为新对象）放进依赖导致输入过程中被重置回默认值。
  useEffect(() => {
    if (!selectedNode) return;
    form.reset(buildFormValues(selectedNode));
    setDraftNodes(nodes ?? []);
    setDraftEdges(edges ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNode?.id, visible]);

  const currentSelected = useMemo(() => {
    if (!selectedNode) return null;
    return draftNodes.find((node) => node.id === selectedNode.id) ?? selectedNode;
  }, [draftNodes, selectedNode]);

  const hasGraph = nodes !== undefined && edges !== undefined;
  const supportsDependencyEditing = Boolean(
    currentSelected && isDependencyEditableNode(currentSelected) && hasGraph,
  );
  const canEditDependencies = !readOnly && supportsDependencyEditing;

  const dependencyCandidates = useMemo(() => {
    if (!supportsDependencyEditing || !currentSelected) return [];
    return getDependencyCandidates(currentSelected, draftNodes);
  }, [supportsDependencyEditing, currentSelected, draftNodes]);

  /*
   * v13 (2026-12-21): NDV 输入/输出两栏的数据源。
   * 2026-12-23：任务/容器节点改用候选集合 + 显式依赖（排除 implicit/display 骨架边），
   * 因为只有显式依赖才真正写入 YAML depends_on；被编辑节点的 depends_on 已在草稿中同步。
   * 非可编辑节点（START/END/POST/Pipeline）仍沿用旧的全边展示，保证只读信息完整。
   */
  const legacyUpstream = useMemo(() => {
    if (!currentSelected) return [] as string[];
    const found = new Set<string>();
    for (const dep of currentSelected.data?.task?.depends_on ?? []) found.add(dep);
    for (const edge of draftEdges) {
      if (edge.target !== currentSelected.id) continue;
      const source = draftNodes.find((node) => node.id === edge.source);
      if (source) found.add(dependencyNodeLabel(source));
    }
    return [...found];
  }, [currentSelected, draftEdges, draftNodes]);

  const legacyDownstream = useMemo(() => {
    if (!currentSelected) return [] as string[];
    const found = new Set<string>();
    for (const edge of draftEdges) {
      if (edge.source !== currentSelected.id) continue;
      const target = draftNodes.find((node) => node.id === edge.target);
      if (target) found.add(dependencyNodeLabel(target));
    }
    return [...found];
  }, [currentSelected, draftEdges, draftNodes]);

  const upstreamItems = useMemo<DependencyItem[]>(() => {
    if (!supportsDependencyEditing || !currentSelected) {
      return legacyUpstream.map((label, index) => ({ id: `legacy-up-${index}-${label}`, label }));
    }
    return dependencyCandidates
      .filter((candidate) => dependencyExists(candidate, currentSelected, draftEdges))
      .map((candidate) => ({ id: candidate.id, label: dependencyNodeLabel(candidate) }));
  }, [supportsDependencyEditing, currentSelected, legacyUpstream, dependencyCandidates, draftEdges]);

  const downstreamItems = useMemo<DependencyItem[]>(() => {
    if (!supportsDependencyEditing || !currentSelected) {
      return legacyDownstream.map((label, index) => ({ id: `legacy-down-${index}-${label}`, label }));
    }
    return dependencyCandidates
      .filter((candidate) => dependencyExists(currentSelected, candidate, draftEdges))
      .map((candidate) => ({ id: candidate.id, label: dependencyNodeLabel(candidate) }));
  }, [supportsDependencyEditing, currentSelected, legacyDownstream, dependencyCandidates, draftEdges]);

  const upstreamAvailable = useMemo<DependencyItem[]>(() => {
    if (!canEditDependencies || !currentSelected) return [];
    return dependencyCandidates
      .filter(
        (candidate) =>
          !dependencyExists(candidate, currentSelected, draftEdges) &&
          !wouldCreateCycle(candidate.id, currentSelected.id, draftNodes, draftEdges),
      )
      .map((candidate) => ({ id: candidate.id, label: dependencyNodeLabel(candidate) }));
  }, [canEditDependencies, currentSelected, dependencyCandidates, draftEdges, draftNodes]);

  const downstreamAvailable = useMemo<DependencyItem[]>(() => {
    if (!canEditDependencies || !currentSelected) return [];
    return dependencyCandidates
      .filter(
        (candidate) =>
          !dependencyExists(currentSelected, candidate, draftEdges) &&
          !wouldCreateCycle(currentSelected.id, candidate.id, draftNodes, draftEdges),
      )
      .map((candidate) => ({ id: candidate.id, label: dependencyNodeLabel(candidate) }));
  }, [canEditDependencies, currentSelected, dependencyCandidates, draftEdges, draftNodes]);

  const upstreamHiddenCount = useMemo(() => {
    if (!canEditDependencies || !currentSelected) return 0;
    return dependencyCandidates.filter(
      (candidate) =>
        !dependencyExists(candidate, currentSelected, draftEdges) &&
        wouldCreateCycle(candidate.id, currentSelected.id, draftNodes, draftEdges),
    ).length;
  }, [canEditDependencies, currentSelected, dependencyCandidates, draftEdges, draftNodes]);

  const downstreamHiddenCount = useMemo(() => {
    if (!canEditDependencies || !currentSelected) return 0;
    return dependencyCandidates.filter(
      (candidate) =>
        !dependencyExists(currentSelected, candidate, draftEdges) &&
        wouldCreateCycle(currentSelected.id, candidate.id, draftNodes, draftEdges),
    ).length;
  }, [canEditDependencies, currentSelected, dependencyCandidates, draftEdges, draftNodes]);

  const applyDependencyEdit = useCallback(
    (nextEdges: Edge<EditorEdgeData>[], targetNodeId: string) => {
      setDraftEdges(nextEdges);
      setDraftNodes((prev) =>
        recomputeTaskDependsOn(prev, nextEdges, new Set<string>([targetNodeId])),
      );
    },
    [],
  );

  const handleAddDependency = useCallback(
    (candidateId: string, direction: DependencyDirection) => {
      if (!canEditDependencies || !currentSelected) return;
      const candidate = draftNodes.find((node) => node.id === candidateId);
      if (!candidate) return;
      const source = direction === 'upstream' ? candidate : currentSelected;
      const target = direction === 'upstream' ? currentSelected : candidate;
      if (
        dependencyExists(source, target, draftEdges) ||
        wouldCreateCycle(source.id, target.id, draftNodes, draftEdges)
      ) {
        return;
      }
      const edge = createDependencyEdge(source, target, draftEdges);
      if (!edge) return;
      // 目标任务一旦拥有显式依赖，yamlToNodes 在重载时不再生成进入它的 implicit 顺序边；
      // 这里同步移除旧 implicit 边，避免画布上同时出现两条重叠连线（YAML 语义以显式依赖为准）。
      const nextEdges = [
        ...draftEdges.filter(
          (existing) => !(existing.data?.edgeType === 'implicit' && existing.target === target.id),
        ),
        edge,
      ];
      applyDependencyEdit(nextEdges, target.id);
    },
    [canEditDependencies, currentSelected, draftNodes, draftEdges, applyDependencyEdit],
  );

  const handleRemoveDependency = useCallback(
    (candidateId: string, direction: DependencyDirection) => {
      if (!canEditDependencies || !currentSelected) return;
      const candidate = draftNodes.find((node) => node.id === candidateId);
      if (!candidate) return;
      const source = direction === 'upstream' ? candidate : currentSelected;
      const target = direction === 'upstream' ? currentSelected : candidate;
      const nextEdges = removeDependencyEdges(draftEdges, source.id, target.id);
      applyDependencyEdit(nextEdges, target.id);
    },
    [canEditDependencies, currentSelected, draftNodes, draftEdges, applyDependencyEdit],
  );

  const handleSave = useCallback((values: PropertyFormValues) => {
    if (!selectedNode || readOnly) return;

    // 依赖编辑可能已更新选中节点的 depends_on，这里以草稿节点为基底，
    // 避免被 selectedNode props（旧值）覆盖后再保存导致依赖丢失。
    const baseNode = draftNodes.find((node) => node.id === selectedNode.id) ?? selectedNode;
    // v2 (2026-12-23，swarm B9 修复): 重命名必须阻止同容器重名，否则序列化会把子流水线
    // 静默合并（数据丢失）或写出重复任务（保存才 400）。这里在提交前给出明确 toast。
    if (baseNode.type === 'editorTask' || baseNode.type === 'editorPostChild') {
      const duplicated = draftNodes.some(
        (node) =>
          node.id !== baseNode.id &&
          (node.type === 'editorTask' || node.type === 'editorPostChild') &&
          node.parentId === baseNode.parentId &&
          (node.data?.task as TaskYAML | undefined)?.name === values.name,
      );
      if (duplicated) {
        toast.error(`任务名称已存在: "${values.name}"`);
        return;
      }
    }
    if (baseNode.type === 'editorSubPipeline') {
      const duplicated = draftNodes.some(
        (node) =>
          node.id !== baseNode.id &&
          node.type === 'editorSubPipeline' &&
          node.data?.label === values.name,
      );
      if (duplicated) {
        toast.error(`子流水线名称已存在: "${values.name}"`);
        return;
      }
    }
    const updatedNode: Node<EditorNodeData> = { ...baseNode, data: { ...baseNode.data } };
    const task = baseNode.data?.task as TaskYAML | undefined;

    if (task) {
      const nextTask: TaskYAML = {
        ...task,
        name: values.name || task.name,
        cwd: values.cwd || undefined,
        timeout: values.timeout || undefined,
        retry: values.retry || 0,
        when: values.when || undefined,
        on_failure: values.on_failure === 'inherit' ? undefined : values.on_failure,
      };
      // v2 (2026-12-24，swarm B4 修复): 描述字段此前只存在于表单，确认时被丢弃；
      // 空字符串表示清除描述（删除旧字段），非空则写入并随 nodesToYaml 保留到 YAML。
      if (values.description.trim()) {
        nextTask.description = values.description.trim();
      } else {
        delete nextTask.description;
      }
      // 2026-12-23：按任务形态只写对应字段，非 command 类型不再出现被运行期忽略的 command。
      switch (values.configType) {
        case 'command':
          if (values.commandMode === 'list') {
            nextTask.commands = values.commands.map((command) => command.value);
          } else {
            nextTask.command = values.command || task.command;
          }
          break;
        case 'steps':
          nextTask.steps = values.steps.map((step) => ({
            run: step.run,
            ...(step.cd ? { cd: step.cd } : {}),
            env: step.env,
          }));
          break;
        case 'plugin':
          nextTask.plugin = values.plugin;
          nextTask.params = JSON.parse(values.paramsJson) as Record<string, unknown>;
          break;
        case 'invoke':
          nextTask.invoke = {
            task: values.invokeTask,
            args: JSON.parse(values.invokeArgsJson) as unknown[],
            kwargs: JSON.parse(values.invokeKwargsJson) as Record<string, unknown>,
          };
          break;
        default:
          break;
      }
      updatedNode.data = {
        ...updatedNode.data,
        task: nextTask,
        taskType: values.configType,
      };
    }

    // 更新容器类型节点
    if (baseNode.type === 'editorSubPipeline' || baseNode.type === 'editorPipeline') {
      updatedNode.data = {
        ...updatedNode.data,
        label: values.name,
        executionStrategy: values.executionStrategy,
        maxConcurrentTasks: values.maxConcurrentTasks ?? undefined,
      };
    }

    const updatedNodes = draftNodes.some((node) => node.id === updatedNode.id)
      ? draftNodes.map((node) => (node.id === updatedNode.id ? updatedNode : node))
      : [...draftNodes, updatedNode];
    if (onSaveGraph) {
      onSaveGraph(updatedNodes, draftEdges);
    } else {
      onSave(updatedNode);
    }
    onClose();
  }, [selectedNode, draftNodes, draftEdges, onSave, onSaveGraph, onClose, readOnly]);

  const handleDelete = useCallback(() => {
    if (selectedNode) {
      onDelete(selectedNode.id);
      onClose();
    }
  }, [selectedNode, onDelete, onClose]);

  const title = useMemo(() => {
    if (!selectedNode) return '节点属性';
    const task = selectedNode.data?.task as TaskYAML | undefined;
    // v14: 开始/结束与 Post 容器没有 task/label 时，用节点身份标签兜底，避免标题只有“节点属性”
    return task?.name || selectedNode.data?.label || nodeIdentity(selectedNode.type, selectedNode.data).label;
  }, [selectedNode]);

  if (!selectedNode) return null;

  const nodeType = selectedNode.type;
  const isContainer = nodeType === 'editorSubPipeline' || nodeType === 'editorPipeline';
  const isTask = nodeType === 'editorTask';
  const isPost = nodeType === 'editorPostChild';
  // v14 (2026-12-21): 只有任务/子流水线/流水线/Post 子任务有可编辑 YAML 字段；
  // START/END 哨兵与 Post 容器由结构自动生成，点击后显示只读说明（避免出现无法保存的空表单）。
  const isStartEnd = nodeType === 'editorStartEnd';
  const isPostParent = nodeType === 'editorPostParent';
  const hasEditableForm = isTask || isContainer || isPost;
  const identity = nodeIdentity(nodeType, selectedNode.data);
  const IdentityIcon = identity.icon;
  const selectedTask = selectedNode.data?.task;
  const taskType = resolveTaskConfigType(selectedNode);
  const whenCondition = selectedTask?.when;
  const postVariant = selectedNode.data?.postVariant as keyof typeof POST_VARIANT_META | undefined;
  /** NDV 右栏「节点信息」行：全部为真实字段值，不编造运行数据（运行态在运行详情页展示） */
  const metaRows: Array<{ label: string; value: string }> = [{ label: '节点类型', value: identity.label }];
  if (isTask) {
    metaRows.push(
      { label: '超时', value: selectedTask?.timeout != null ? `${selectedTask.timeout} 秒` : '默认' },
      { label: '重试', value: `${selectedTask?.retry ?? 0} 次` },
      { label: '失败处理', value: selectedTask?.on_failure ?? '继承上层' },
    );
  } else if (isContainer) {
    metaRows.push({
      label: '执行方式',
      value:
        selectedNode.data?.executionStrategy === 'parallel'
          ? `并发${selectedNode.data?.maxConcurrentTasks ? ` · 最大 ${selectedNode.data.maxConcurrentTasks}` : ''}`
          : '顺序',
    });
  } else if (isPost) {
    metaRows.push({
      label: '触发时机',
      value: (postVariant && POST_VARIANT_META[postVariant]?.tag) || '—',
    });
  }

  return (
    <Dialog
      open={visible}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {/* v13 (2026-12-21，n8n 式 NDV)：三栏覆盖面板 —— 左输入 / 中参数 / 右输出。
          为什么从右侧 Sheet 改为居中 Dialog：n8n 双击节点打开的是横跨视口的三栏详情，
          输入/输出数据与参数编辑可同时对照；右滑 Sheet 在 LTR 画布上与右侧工具条/属性入口语义冲突。 */}
      <DialogContent
        showCloseButton={false}
        // v14: 单击节点即打开 NDV 后，双击节点的第二次点击会落在刚出现的遮罩上；
        // 阻止 outside 自动关闭，避免「点一下开、第二下又关」的闪烁；仍可用 X / Esc / 关闭按钮关闭。
        onPointerDownOutside={(event) => event.preventDefault()}
        className="flex h-[min(760px,calc(100vh-96px))] w-[min(1160px,calc(100vw-160px))] max-w-none flex-col gap-0 overflow-hidden rounded-3xl border border-border/70 bg-card/95 p-0 shadow-[var(--shadow-float)] backdrop-blur-xl sm:max-w-none [&_svg.lucide]:stroke-[1.75]"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-border/60 px-5 py-4 pr-14">
          <span className="inline-flex shrink-0 items-center text-muted-foreground" title={identity.label}>
            <IdentityIcon className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-[17px] font-semibold leading-6 tracking-[-0.02em] text-foreground">
              属性编辑 — {title}
            </DialogTitle>
            <DialogDescription className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
              {readOnly ? '查看节点属性与上下游依赖。' : '修改节点属性，确认后同步到画布。'}
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="关闭属性面板"
              className="absolute top-4 right-4 rounded-full text-muted-foreground hover:text-foreground"
            >
              <XIcon aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-[248px_minmax(0,1fr)_248px]">
          {/* 左：输入（真实上游依赖 + when 条件） */}
          <aside aria-label="输入" className="flex min-h-0 flex-col border-r border-border/50 bg-muted/20">
            <div className="shrink-0 px-5 pb-2 pt-5">
              <h2 className="text-[13px] font-semibold text-foreground">输入</h2>
              <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">上游依赖与触发条件</p>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 pb-5">
              <DetailSection title="上游依赖">
                <DependencyListEditor
                  items={upstreamItems}
                  addable={upstreamAvailable}
                  readOnly={!canEditDependencies}
                  empty="无上游依赖"
                  addLabel="添加上游依赖"
                  removeLabelPrefix="移除上游依赖"
                  hiddenCount={upstreamHiddenCount}
                  onAdd={(id) => handleAddDependency(id, 'upstream')}
                  onRemove={(id) => handleRemoveDependency(id, 'upstream')}
                />
              </DetailSection>
              {isTask && (
                <DetailSection title="触发条件">
                  {whenCondition ? (
                    <code className="break-words rounded-lg border border-border/60 bg-card px-2.5 py-1.5 font-mono text-[12px] leading-5 text-foreground">
                      {whenCondition}
                    </code>
                  ) : (
                    <p className="text-[13px] leading-5 text-muted-foreground">未设置</p>
                  )}
                </DetailSection>
              )}
              {isPost && (
                <DetailSection title="触发时机">
                  <p className="text-[13px] leading-5 text-foreground">
                    {postVariant && POST_VARIANT_META[postVariant]?.tag}
                  </p>
                </DetailSection>
              )}
            </div>
          </aside>

          {/* 中：参数（沿用原有 RHF/zod 表单与分组，不改变字段/校验/保存契约） */}
          <div className="flex min-h-0 min-w-0 flex-col">
        {hasEditableForm ? (
        <FormProvider {...form}>
          <Form
            onSubmit={readOnly ? (event) => event.preventDefault() : form.handleSubmit(handleSave)}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
              <div className="flex flex-col gap-6">
                {/* 基础信息 */}
                <FormSection title="基础信息">
                  <FieldGroup className="gap-3">
                    {/* 名称 */}
                    <FormField
                      name="name"
                      label="名称"
                      required
                      render={({ field, id, invalid, describedBy }) => (
                        <Input
                          id={id}
                          name={field.name}
                          disabled={readOnly}
                          value={field.value ?? ''}
                          onChange={field.onChange}
                          onBlur={field.onBlur}
                          aria-invalid={invalid || undefined}
                          aria-describedby={describedBy}
                          className="font-mono"
                        />
                      )}
                    />

                    {/* 描述 */}
                    {(isTask || isPost) && (
                      <FormField
                        name="description"
                        label="描述"
                        render={({ field, id, invalid, describedBy }) => (
                          <Input
                            id={id}
                            name={field.name}
                            disabled={readOnly}
                            value={field.value ?? ''}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            aria-invalid={invalid || undefined}
                            aria-describedby={describedBy}
                           
                          />
                        )}
                      />
                    )}
                  </FieldGroup>
                </FormSection>

                {/* 2026-12-23：任务/Post 子节点按任务类型渲染专属配置（CMD/STEPS/PLUGIN/INVOKE），
                    不再是所有类型共用一个「命令」文本框。 */}
                {(isTask || isPost) && (
                  <TaskConfigFields
                    taskType={taskType}
                    commandMode={selectedTask?.commands && selectedTask.commands.length > 0 ? 'list' : 'single'}
                    readOnly={readOnly}
                    task={selectedTask}
                  />
                )}

                {/* when 条件 + timeout / retry + on_failure */}
                {isTask && (
                  <>
                    <FormSection title="执行控制">
                      <FieldGroup className="gap-3">
                        <FormField
                          name="when"
                          label="When 条件"
                          render={({ field, id, invalid, describedBy }) => (
                            <Input
                              id={id}
                              name={field.name}
                              disabled={readOnly}
                              value={field.value ?? ''}
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                              placeholder="${env.BRANCH} == main"
                              aria-invalid={invalid || undefined}
                              aria-describedby={describedBy}
                              className="font-mono"
                            />
                          )}
                        />
                        <div className="grid grid-cols-2 gap-3">
                          <FormField
                            name="timeout"
                            label="超时 (秒)"
                            render={({ field, id, invalid, describedBy }) => (
                              <Input
                                id={id}
                                name={field.name}
                              disabled={readOnly}
                                type="number"
                                min={0}
                                placeholder="默认"
                                value={field.value ?? ''}
                                onChange={(event) => {
                                  const raw = event.target.value;
                                  field.onChange(raw === '' ? undefined : event.target.valueAsNumber);
                                }}
                                onBlur={field.onBlur}
                                aria-invalid={invalid || undefined}
                                aria-describedby={describedBy}
                                className="tabular-nums"
                              />
                            )}
                          />
                          <FormField
                            name="retry"
                            label="重试次数"
                            render={({ field, id, invalid, describedBy }) => (
                              <Input
                                id={id}
                                name={field.name}
                              disabled={readOnly}
                                type="number"
                                min={0}
                                max={10}
                                value={field.value ?? ''}
                                onChange={(event) => {
                                  const raw = event.target.value;
                                  field.onChange(raw === '' ? undefined : event.target.valueAsNumber);
                                }}
                                onBlur={field.onBlur}
                                aria-invalid={invalid || undefined}
                                aria-describedby={describedBy}
                                className="tabular-nums"
                              />
                            )}
                          />
                        </div>
                        <FormField
                          name="on_failure"
                          label="失败策略"
                          render={({ field, id, invalid, describedBy }) => (
                            <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
                              <SelectTrigger
                                id={id}
                                aria-invalid={invalid || undefined}
                                aria-describedby={describedBy}
                                className="w-full"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent position="popper">
                                <SelectGroup>
                                  <SelectItem value="inherit">默认（继承上层）</SelectItem>
                                  <SelectItem value="fail">失败即停止 (fail)</SelectItem>
                                  <SelectItem value="continue">继续执行 (continue)</SelectItem>
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </FieldGroup>
                    </FormSection>
                  </>
                )}

                {/* 执行策略 (容器节点) */}
                {isContainer && (
                  <>
                    <FormSection title="调度策略">
                      <FieldGroup className="gap-3">
                        <FormField
                          name="executionStrategy"
                          label="执行策略"
                          render={({ field, id, invalid, describedBy }) => (
                            <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
                              <SelectTrigger
                                id={id}
                                aria-invalid={invalid || undefined}
                                aria-describedby={describedBy}
                                className="w-full"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent position="popper">
                                <SelectGroup>
                                  <SelectItem value="sequential">顺序 (sequential)</SelectItem>
                                  <SelectItem value="parallel">并发 (parallel)</SelectItem>
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                          )}
                        />
                        <FormField
                          name="maxConcurrentTasks"
                          label="最大并发数"
                          render={({ field, id, invalid, describedBy }) => (
                            <Input
                              id={id}
                              name={field.name}
                              disabled={readOnly}
                              type="number"
                              min={1}
                              max={20}
                              placeholder="默认"
                              value={field.value ?? ''}
                              onChange={(event) => {
                                const raw = event.target.value;
                                field.onChange(raw === '' ? undefined : event.target.valueAsNumber);
                              }}
                              onBlur={field.onBlur}
                              aria-invalid={invalid || undefined}
                              aria-describedby={describedBy}
                              className="tabular-nums"
                            />
                          )}
                        />
                      </FieldGroup>
                    </FormSection>
                  </>
                )}
              </div>
            </div>

            {/* 操作按钮（v10 2026-12）: 版本控制面板式平静 footer —— 32px 高按钮，
                确认是唯一主操作；删除为 destructive 文本 ghost，不与主操作抢权重 */}
            {readOnly ? (
              <div className="flex shrink-0 items-center justify-end border-t border-border/60 bg-transparent px-6 py-4">
                <Button type="button" variant="outline" onClick={onClose}>
                  关闭
                </Button>
              </div>
            ) : (
              <div className="flex shrink-0 flex-row items-center justify-between gap-2 border-t border-border/60 bg-transparent px-6 py-4">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleDelete}
                  className="gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2Icon className="size-3.5" aria-hidden="true" />
                  删除节点
                </Button>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" onClick={onClose}>
                    取消
                  </Button>
                  <Button type="submit">
                    确认
                  </Button>
                </div>
              </div>
            )}
          </Form>
        </FormProvider>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
              <div
                role="note"
                className="rounded-2xl border border-border/60 bg-muted/20 p-4 text-[13px] leading-6 text-muted-foreground"
              >
                {isStartEnd
                  ? '开始 / 结束节点是流水线的固定哨兵，用来标记入口与出口，没有可编辑的 YAML 属性；左侧与右侧分别展示它的上下游关系。'
                  : isPostParent
                    ? 'Post 容器由所属子流水线的 post 配置自动生成：分支任务在 Post 子节点中维护，容器名称跟随子流水线，不单独写入 YAML。'
                    : '该节点没有可编辑属性。'}
              </div>
            </div>
            <div className="flex shrink-0 items-center justify-end border-t border-border/60 bg-transparent px-6 py-4">
              <Button type="button" variant="outline" onClick={onClose}>
                关闭
              </Button>
            </div>
          </div>
        )}
          </div>

          {/* 右：输出（真实下游任务 + 节点元数据） */}
          <aside aria-label="输出" className="flex min-h-0 flex-col border-l border-border/50 bg-muted/20">
            <div className="shrink-0 px-5 pb-2 pt-5">
              <h2 className="text-[13px] font-semibold text-foreground">输出</h2>
              <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">下游任务与节点信息</p>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 pb-5">
              <DetailSection title="下游任务">
                <DependencyListEditor
                  items={downstreamItems}
                  addable={downstreamAvailable}
                  readOnly={!canEditDependencies}
                  empty="无下游任务"
                  addLabel="添加下游依赖"
                  removeLabelPrefix="移除下游依赖"
                  hiddenCount={downstreamHiddenCount}
                  onAdd={(id) => handleAddDependency(id, 'downstream')}
                  onRemove={(id) => handleRemoveDependency(id, 'downstream')}
                />
              </DetailSection>
              <DetailSection title="节点信息">
                <dl className="flex flex-col gap-2">
                  {metaRows.map((row) => (
                    <div key={row.label} className="flex items-baseline justify-between gap-3">
                      <dt className="shrink-0 text-[12px] text-muted-foreground">{row.label}</dt>
                      <dd className="min-w-0 truncate text-right text-[13px] text-foreground">
                        {row.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </DetailSection>
            </div>
          </aside>
        </div>
      </DialogContent>
    </Dialog>
  );
}
