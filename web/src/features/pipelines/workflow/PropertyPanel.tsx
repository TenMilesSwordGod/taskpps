import { useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Trash2Icon, XIcon } from 'lucide-react';
import type { Node } from '@xyflow/react';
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
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import type { EditorNodeData } from './yamlToNodes';
import { nodeIdentity } from './nodeMeta';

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
}

export default function PropertyPanel({ selectedNode, visible, onClose, onSave, onDelete }: PropertyPanelProps) {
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
    if (!selectedNode) return;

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
  }, [selectedNode, onSave, onClose]);

  const handleDelete = useCallback(() => {
    if (selectedNode) {
      onDelete(selectedNode.id);
      onClose();
    }
  }, [selectedNode, onDelete, onClose]);

  const title = useMemo(() => {
    if (!selectedNode) return '节点属性';
    const task = selectedNode.data?.task as TaskYAML | undefined;
    return task?.name || selectedNode.data?.label || '节点属性';
  }, [selectedNode]);

  if (!selectedNode) return null;

  const nodeType = selectedNode.type;
  const isContainer = nodeType === 'editorSubPipeline' || nodeType === 'editorPipeline';
  const isTask = nodeType === 'editorTask';
  const isPost = nodeType === 'editorPostChild';
  const identity = nodeIdentity(nodeType, selectedNode.data);
  const IdentityIcon = identity.icon;

  return (
    <Sheet
      open={visible}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side="right"
        showCloseButton={false}
        // v10 (2026-12): 参考 Vercel 设置面板，收敛到 380px 标准表单密度
        className="gap-0 border-l border-border/70 bg-card/95 p-0 backdrop-blur-xl data-[side=right]:w-[380px] data-[side=right]:sm:max-w-[380px] [&_svg.lucide]:stroke-[1.75]"
      >
        <SheetHeader className="gap-1.5 border-b border-border/60 bg-transparent px-6 py-5 pr-14">
          {/* v10 (2026-12): 去掉 kicker 身份行，图标与标题同一行（参考 Vercel 设置面板），信息更克制；
              v12 (2026-12-18): 再去掉 icon 灰色瓦片，只留 14px 单色图标，标题 17/600。 */}
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex shrink-0 items-center text-muted-foreground" title={identity.label}>
              <IdentityIcon className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </span>
            <SheetTitle className="min-w-0 truncate pr-2 text-[17px] font-semibold leading-6 tracking-[-0.02em] text-foreground">
              属性编辑 — {title}
            </SheetTitle>
          </div>
          <SheetDescription className="text-[13px] leading-5">
            修改节点属性，确认后同步到画布。
          </SheetDescription>
          <SheetClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="关闭属性面板"
              className="absolute top-4 right-4 rounded-full text-muted-foreground hover:text-foreground"
            >
              <XIcon aria-hidden="true" />
            </Button>
          </SheetClose>
        </SheetHeader>

        <FormProvider {...form}>
          <Form
            onSubmit={form.handleSubmit(handleSave)}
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
                            <Select value={field.value} onValueChange={field.onChange}>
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
                            <Select value={field.value} onValueChange={field.onChange}>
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
            <SheetFooter className="flex-row items-center justify-between gap-2 border-t border-border/60 bg-transparent px-6 py-4">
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
            </SheetFooter>
          </Form>
        </FormProvider>
      </SheetContent>
    </Sheet>
  );
}
