import { useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Trash2Icon, XIcon } from 'lucide-react';
import type { Edge, Node } from '@xyflow/react';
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
import { Textarea } from '@/components/ui/textarea';
import type { EditorEdgeData, EditorNodeData } from './yamlToNodes';
import { POST_VARIANT_META, nodeIdentity } from './nodeMeta';

/**
 * v7 (2026-08): 运行期只识别 fail/continue（runner: `on_failure != "continue"` 即按 fail），
 * 旧面板写入的 stop/ignore/retry 实际都按 fail 执行，统一归一，避免 UI 语义与执行相反。
 * 返回 '' 表示「未设置（继承上层配置）」。
 * v8 (2026-12): Radix SelectItem 禁止空字符串 value，改用 'inherit' 哨兵表示未设置，
 * 保存时再还原为 undefined 写回 YAML，保持既有序列化语义不变。
 */
function normalizeOnFailure(value: string | undefined): 'inherit' | 'fail' | 'continue' {
  if (value === 'continue') return 'continue';
  if (value === 'fail') return 'fail';
  if (value === 'stop' || value === 'ignore' || value === 'retry') return 'fail';
  return 'inherit';
}

/**
 * 属性表单校验（v8 2026-12 新增）
 * 为什么：迁移前依赖旧 InputNumber 的 min/max 约束，但非受控输入仍可能提交越界值；
 * 迁移到 RHF + zod 后把数值边界与必填名称显式化，错误文案与原业务约束保持一致。
 */
const propertySchema = z.object({
  name: z.string().trim().min(1, '请输入名称'),
  description: z.string(),
  command: z.string(),
  cwd: z.string(),
  executionStrategy: z.enum(['sequential', 'parallel']),
  maxConcurrentTasks: z
    .number({ error: '请输入数字' })
    .int('最大并发数必须为整数')
    .min(1, '最小为 1')
    .max(20, '最大为 20')
    .optional(),
  when: z.string(),
  timeout: z
    .number({ error: '请输入数字' })
    .int('超时必须为整数')
    .min(0, '超时不能为负数')
    .optional(),
  retry: z
    .number({ error: '请输入数字' })
    .int('重试次数必须为整数')
    .min(0, '重试次数不能为负数')
    .max(10, '重试次数不超过 10'),
  on_failure: z.enum(['inherit', 'fail', 'continue']),
});

type PropertyFormValues = z.infer<typeof propertySchema>;

/**
 * 把选中节点映射为表单默认值（v8 2026-12）
 * 为什么集中构造：RHF 需要在 selectedNode 变化时整体 reset，避免上次编辑残留影响新节点。
 */
function buildFormValues(node: Node<EditorNodeData>): PropertyFormValues {
  const task = node.data?.task as TaskYAML | undefined;
  const description = (task as unknown as Record<string, string> | undefined)?.description || '';
  return {
    name: task?.name || node.data?.label || '',
    description,
    command: task?.command || '',
    cwd: task?.cwd || '',
    executionStrategy: node.data?.executionStrategy === 'parallel' ? 'parallel' : 'sequential',
    maxConcurrentTasks:
      typeof node.data?.maxConcurrentTasks === 'number' ? node.data.maxConcurrentTasks : undefined,
    when: task?.when || '',
    timeout: typeof task?.timeout === 'number' ? task.timeout : undefined,
    retry: typeof task?.retry === 'number' ? task.retry : 0,
    on_failure: normalizeOnFailure(task?.on_failure),
  };
}

const EMPTY_FORM_VALUES: PropertyFormValues = {
  name: '',
  description: '',
  command: '',
  cwd: '',
  executionStrategy: 'sequential',
  maxConcurrentTasks: undefined,
  when: '',
  timeout: undefined,
  retry: 0,
  on_failure: 'inherit',
};

/**
 * 表单分组标题（v9 2026-12）
 * 为什么需要：旧面板把 8 个字段平铺，只用 3 条分隔线硬切，用户看不出「基础信息 / 命令 / 执行控制」
 * 的语义分组；增加小号分组标题后，字段层级与视觉节奏都清晰，且不改变任何字段/校验行为。
 */
function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      {/* v12 (2026-12-18): 分组标题 12px/600 muted，间距留给排版而非分隔线（Apple 设置分组）。 */}
      <h3 className="text-[12px] font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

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

/** 节点在 NDV 依赖列表中的可读名称（v14：START/END 不再显示内部 id；流水线容器显示名称） */
function dependencyLabel(node: Node<EditorNodeData>): string {
  if (node.type === 'editorStartEnd') {
    return node.data?.variant === 'end' ? '结束节点' : '开始节点';
  }
  if (node.type === 'editorPipeline') return node.data?.label || '流水线';
  return node.data?.task?.name || node.data?.label || node.id;
}

/** NDV 侧栏的依赖列表（v13）：只展示真实图中的上下游节点名，无数据时明确说明 */
function DetailList({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) {
    return <p className="text-[13px] leading-5 text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((item) => (
        <li
          key={item}
          title={item}
          className="truncate rounded-lg border border-border/60 bg-card px-2.5 py-1.5 text-[13px] leading-5 text-foreground"
        >
          {item}
        </li>
      ))}
    </ul>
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
  readOnly = false,
}: PropertyPanelProps) {
  const form = useForm<PropertyFormValues>({
    resolver: zodResolver(propertySchema),
    defaultValues: EMPTY_FORM_VALUES,
  });

  // 初始化/切换节点时重置编辑数据；仅依赖 selectedNode?.id/visible，
  // 避免把 form（每次渲染可能为新对象）放进依赖导致输入过程中被重置回默认值。
  useEffect(() => {
    if (!selectedNode) return;
    form.reset(buildFormValues(selectedNode));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNode?.id, visible]);

  const handleSave = useCallback((values: PropertyFormValues) => {
    if (!selectedNode || readOnly) return;

    const updatedNode = { ...selectedNode };
    const task = updatedNode.data?.task as TaskYAML | undefined;

    if (task) {
      // 更新 task 字段
      updatedNode.data = {
        ...updatedNode.data,
        task: {
          ...task,
          name: values.name || task.name,
          command: values.command || task.command,
          cwd: values.cwd || undefined,
          timeout: values.timeout || undefined,
          retry: values.retry || 0,
          when: values.when || undefined,
          on_failure: values.on_failure === 'inherit' ? undefined : values.on_failure,
        },
      };
    }

    // 更新容器类型节点
    if (selectedNode.type === 'editorSubPipeline' || selectedNode.type === 'editorPipeline') {
      updatedNode.data = {
        ...updatedNode.data,
        label: values.name,
        executionStrategy: values.executionStrategy,
        maxConcurrentTasks: values.maxConcurrentTasks ?? undefined,
      };
    }

    onSave(updatedNode);
    onClose();
  }, [selectedNode, onSave, onClose, readOnly]);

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

  /*
   * v13 (2026-12-21): NDV 输入/输出两栏的数据源。
   * 为什么从 edges 推导：画布上的连线就是当前 YAML/graph 的真实依赖关系（yamlToNodes 生成的显式边 +
   * 用户手工连线）；每个任务还会把 YAML 的 depends_on 合并进来，保证即便边尚未绘制也能看到依赖。
   */
  const graphNodes = useMemo(() => nodes ?? [], [nodes]);
  const graphEdges = useMemo(() => edges ?? [], [edges]);
  const upstream = useMemo(() => {
    if (!selectedNode) return [] as string[];
    const found = new Set<string>();
    for (const dep of selectedNode.data?.task?.depends_on ?? []) found.add(dep);
    for (const edge of graphEdges) {
      if (edge.target !== selectedNode.id) continue;
      const source = graphNodes.find((n) => n.id === edge.source);
      if (!source) continue;
      found.add(dependencyLabel(source));
    }
    return [...found];
  }, [graphEdges, graphNodes, selectedNode]);
  const downstream = useMemo(() => {
    if (!selectedNode) return [] as string[];
    const found = new Set<string>();
    for (const edge of graphEdges) {
      if (edge.source !== selectedNode.id) continue;
      const target = graphNodes.find((n) => n.id === edge.target);
      if (!target) continue;
      found.add(dependencyLabel(target));
    }
    return [...found];
  }, [graphEdges, graphNodes, selectedNode]);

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
                <DetailList items={upstream} empty="无上游依赖" />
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

                {/* 命令 (CMD) */}
                {isTask && (
                  <>
                    {/* v12 (2026-12-18): 分组间距用留白（gap-6）替代 Separator，减少“满屏结构线”。 */}
                    {/* v9 (2026-12): 分组标题用「命令配置」而不是「命令」，避免与字段标签「命令」重复 */}
                    <FormSection title="命令配置">
                      <FieldGroup className="gap-3">
                        <FormField
                          name="command"
                          label="命令"
                          render={({ field, id, invalid, describedBy }) => (
                            <Textarea
                              id={id}
                              name={field.name}
                              disabled={readOnly}
                              rows={4}
                              value={field.value ?? ''}
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                              aria-invalid={invalid || undefined}
                              aria-describedby={describedBy}
                              className="min-h-[96px] resize-y font-mono text-xs leading-5"
                            />
                          )}
                        />
                        {/* 工作目录 */}
                        <FormField
                          name="cwd"
                          label="工作目录"
                          render={({ field, id, invalid, describedBy }) => (
                            <Input
                              id={id}
                              name={field.name}
                              disabled={readOnly}
                              value={field.value ?? ''}
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                              placeholder="/home/user"
                              aria-invalid={invalid || undefined}
                              aria-describedby={describedBy}
                              className="font-mono"
                            />
                          )}
                        />
                      </FieldGroup>
                    </FormSection>
                  </>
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
                <DetailList items={downstream} empty="无下游任务" />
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
