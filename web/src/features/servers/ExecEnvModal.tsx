import { useEffect, useRef, useState } from 'react';
import { Controller, FormProvider, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Info, SquareTerminal, TriangleAlert } from 'lucide-react';
import EnvEditor from '@/components/EnvEditor';
import { useUpdateAgent } from '@/api/agents';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { FormDialog } from '@/components/app/form-dialog';
import { FormField } from '@/components/form/form-field';
import { DetailList } from '@/components/app/detail-list';
import type { AgentWithConfig } from '@/types';

/** 与后端 _ENV_KEY_RE 保持一致：合法环境变量名 */
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** 与后端 _SHELL_RE 保持一致：shell 只允许路径/命令名安全字符 */
const SHELL_RE = /^[A-Za-z0-9_./+-]+$/;
/** 工作目录会作为 cwd 直接传给子进程/YAML，禁止换行和空字符避免配置歧义 */
const WORKDIR_INVALID_RE = /[\r\n\0]/;

interface ExecEnvModalProps {
  open: boolean;
  agent: AgentWithConfig | null;
  /** 登录用户可保存；无权限时以只读方式展示（后端写接口同样校验） */
  canEdit?: boolean;
  onClose: () => void;
}

/**
 * 客户端设置表单 schema（v2 2026-12：AntD Form 内联校验 → zod）
 *
 * 为什么这么写：
 * - 超时输入框是原生 number input，空串表示"恢复全局默认(null)"，非空必须是整数；
 *   统一按字符串校验后再转换，避免空串被 Number('') 误当 0；
 * - 错误文案沿用旧版内联提示（Shell 字符集/超时整数范围/工作目录非法字符），
 *   环境变量名合法性还会在 EnvEditor 下方常驻展示，方便直接定位到行；
 * - 工作目录只禁止换行/空字符（与后端 cwd 传参安全约束一致），不限制中文等合法路径字符。
 */
const execEnvSchema = z.object({
  shell: z.string().refine(
    (value) => {
      const trimmed = value.trim();
      return !trimmed || SHELL_RE.test(trimmed);
    },
    '只能包含字母、数字、下划线、点、斜杠、加号和短横线（不能含空格）',
  ),
  env: z
    .record(z.string(), z.string())
    .refine(
      (env) => Object.keys(env).every((key) => ENV_KEY_RE.test(key)),
      '环境变量名非法（只允许字母/数字/下划线，且不以数字开头）',
    ),
  queue_timeout: z
    .string()
    .refine(
      (value) => value.trim() === '' || /^\d+$/.test(value.trim()),
      '排队/断连等待超时必须是不小于 0 的整数秒',
    ),
  offline_timeout: z
    .string()
    .refine(
      (value) => value.trim() === '' || /^\d+$/.test(value.trim()),
      '排队/断连等待超时必须是不小于 0 的整数秒',
    ),
  default_timeout: z
    .string()
    .refine(
      (value) => value.trim() === '' || (/^\d+$/.test(value.trim()) && Number(value.trim()) >= 1),
      '默认任务超时必须是大于等于 1 的整数秒',
    ),
  agent_work_dir: z
    .string()
    .refine((value) => !WORKDIR_INVALID_RE.test(value), '默认工作目录不能包含换行或空字符'),
});

type ExecEnvValues = z.infer<typeof execEnvSchema>;

function timeoutToFormValue(value: number | null): string {
  return value === null ? '' : String(value);
}

function buildValuesFromAgent(agent: AgentWithConfig | null): ExecEnvValues {
  return {
    shell: agent?.shell ?? '',
    env: agent?.env ?? {},
    queue_timeout: timeoutToFormValue(agent?.queue_timeout ?? null),
    offline_timeout: timeoutToFormValue(agent?.offline_timeout ?? null),
    default_timeout: timeoutToFormValue(agent?.default_timeout ?? null),
    agent_work_dir: agent?.agent_work_dir ?? '',
  };
}

/**
 * 客户端设置弹窗：查看/编辑 shell、环境变量、执行超时与默认工作目录，
 * 保存写入 agents/<id>.yaml。
 *
 * 设计决策（为什么独立于 AgentFormModal）：
 * - 客户端执行设置是高频查看项（卡片信息区入口），与服务器连接配置的修改频率和
 *   关注点不同；拆开可以让用户快速编辑，不影响管理员连接配置弹窗的复杂度。
 * - 保存走"只提交本弹窗字段"的更新接口，未触碰的 YAML 高级字段由后端保留。
 * - v2 (2026-12): 既有登录用户均可保存（后端按字段隔离权限，连接配置仍仅 admin 可改）。
 * - v2 (2026-12): 迁移到 Dialog/FormDialog + RHF + zod + FormField；只读态保留 Dialog 展示，
 *   无编辑权限时仍完整展示当前生效值。
 */
export default function ExecEnvModal({ open, agent, canEdit, onClose }: ExecEnvModalProps) {
  const updateAgent = useUpdateAgent();
  const [submitError, setSubmitError] = useState<string | null>(null);
  // v2 (2026-12): 记录打开弹窗时的生效值与是否已覆盖。
  // 输入框预填当前生效值（未覆盖时即全局默认），保存时若未覆盖且未修改则继续提交 null，
  // 保持"继承全局默认"的语义，避免每次保存都把默认值固化进 agents yaml。
  const initialTimeoutsRef = useRef<{ queue: number | null; offline: number | null; default: number | null }>({
    queue: null,
    offline: null,
    default: null,
  });
  const timeoutOverriddenRef = useRef({ queue: false, offline: false, default: false });

  const form = useForm<ExecEnvValues>({
    resolver: zodResolver(execEnvSchema),
    defaultValues: buildValuesFromAgent(agent),
  });

  // v2 (2026-09): 只在弹窗「关→开」时回填。
  // agent 现在由列表实时派生，5s 轮询会不断产生新的对象引用；若依赖 agent 变化
  // 就回填，会周期性覆盖用户正在编辑的 shell/env。
  // v2 (2026-12): 新增超时/工作目录字段同样遵循该回填策略，避免轮询冲掉未保存修改。
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current && agent) {
      const initialQueue = agent.queue_timeout ?? null;
      const initialOffline = agent.offline_timeout ?? null;
      const initialDefault = agent.default_timeout ?? null;
      initialTimeoutsRef.current = {
        queue: initialQueue,
        offline: initialOffline,
        default: initialDefault,
      };
      timeoutOverriddenRef.current = {
        queue: !!agent.queue_timeout_overridden,
        offline: !!agent.offline_timeout_overridden,
        default: !!agent.default_timeout_overridden,
      };
      setSubmitError(null);
      form.reset({
        shell: agent.shell ?? '',
        env: agent.env ?? {},
        queue_timeout: timeoutToFormValue(initialQueue),
        offline_timeout: timeoutToFormValue(initialOffline),
        default_timeout: timeoutToFormValue(initialDefault),
        agent_work_dir: agent.agent_work_dir ?? '',
      });
    }
    wasOpenRef.current = open;
  }, [open, agent, form]);

  const env = useWatch({ control: form.control, name: 'env' }) ?? {};
  // 直接从 watch 结果派生非法 key（派生量很小，无需 useMemo；也避免 lint 对默认值依赖的告警）
  const invalidEnvKeys = Object.keys(env).filter((key) => !ENV_KEY_RE.test(key));
  const envCount = Object.keys(env).length;
  // 默认工作目录（未注册项目）下的 agent 没有 project_id，写接口无法定位工作目录；
  // 该约束与新增/编辑服务器一致，这里明确提示而不是让请求 404
  const missingProject = !!agent && !agent.project_id;
  const readOnly = !canEdit;
  const readOnlyEnvEntries = Object.entries(agent?.env ?? {});

  const handleSubmit = form.handleSubmit(async (values) => {
    if (!agent) return;
    if (missingProject) {
      toast.error('该服务器不属于已注册项目，无法通过网页保存；请先注册项目目录');
      return;
    }
    setSubmitError(null);
    const trimmedShell = values.shell.trim();
    const parseTimeout = (value: string): number | null =>
      value.trim() === '' ? null : Number(value.trim());
    try {
      await updateAgent.mutateAsync({
        projectId: agent.project_id,
        agentId: agent.agent_id,
        // shell/env 均全量提交：空字符串/空对象表示清除，由后端决定是否从 YAML 移除。
        // v2 (2026-12): 超时 null 表示清除覆盖跟随全局；工作目录空串表示清除。
        // 未覆盖且保持默认值时同样提交 null，避免把全局默认值固化进 YAML。
        payload: {
          shell: trimmedShell,
          env: values.env ?? {},
          queue_timeout: timeoutPayload(
            parseTimeout(values.queue_timeout),
            initialTimeoutsRef.current.queue,
            timeoutOverriddenRef.current.queue,
          ),
          offline_timeout: timeoutPayload(
            parseTimeout(values.offline_timeout),
            initialTimeoutsRef.current.offline,
            timeoutOverriddenRef.current.offline,
          ),
          default_timeout: timeoutPayload(
            parseTimeout(values.default_timeout),
            initialTimeoutsRef.current.default,
            timeoutOverriddenRef.current.default,
          ),
          agent_work_dir: values.agent_work_dir.trim(),
        },
      });
      toast.success(`客户端设置已保存：${agent.agent_id}`);
      onClose();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : '保存客户端设置失败';
      setSubmitError(message);
      toast.error(message);
    }
  });

  const infoAlert = (
    <Alert variant={missingProject ? 'destructive' : 'default'}>
      {missingProject ? (
        <TriangleAlert aria-hidden="true" />
      ) : (
        <Info aria-hidden="true" />
      )}
      <AlertTitle>{missingProject ? '无法通过网页保存' : '保存说明'}</AlertTitle>
      <AlertDescription className="text-xs">
        {missingProject ? (
          '该服务器不属于已注册项目（默认 agents/ 目录），只能查看，无法通过网页保存；请先注册项目目录。'
        ) : (
          <>
            保存到 <code>{agent?.source_file || `agents/${agent?.agent_id}.yaml`}</code>；
            流水线 / 任务中同名环境变量会覆盖此处配置；超时预填当前生效值，工作目录留空使用 Agent 进程工作目录。
          </>
        )}
      </AlertDescription>
    </Alert>
  );

  // 只读模式：不渲染表单，避免无权限用户看到可编辑控件；值直接来自当前 agent 快照
  if (readOnly) {
    const shell = (agent?.shell ?? '').trim();
    return (
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <SquareTerminal className="size-4 text-muted-foreground" aria-hidden="true" />
              <span className="text-base font-semibold">
                {`客户端设置${agent ? `：${agent.agent_id}` : ''}`}
              </span>
            </DialogTitle>
            <DialogDescription className="sr-only">
              查看该服务器的 Shell、环境变量、执行超时与默认工作目录。
            </DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[min(60vh,560px)] min-h-0 flex-col gap-4 overflow-y-auto pr-1">
            {infoAlert}
            <div className="flex flex-col gap-1.5">
              <div className="text-xs font-medium text-muted-foreground">Shell 解释器</div>
              <code className="font-mono text-xs text-foreground">
                {shell || '默认（未配置，使用执行器内置 shell）'}
              </code>
            </div>
            <div className="flex flex-col gap-2">
              <div className="text-xs font-medium text-muted-foreground">客户端执行设置</div>
              <div className="text-xs text-muted-foreground">
                以下超时与默认工作目录仅对 WebSocket Agent / Web REPL 执行生效。
              </div>
              <DetailList
                columns={2}
                items={[
                  {
                    label: '任务排队等待超时',
                    value: formatTimeout(agent?.queue_timeout ?? null, !!agent?.queue_timeout_overridden),
                  },
                  {
                    label: '断连等待重连超时',
                    value: formatTimeout(agent?.offline_timeout ?? null, !!agent?.offline_timeout_overridden),
                  },
                  {
                    label: '默认任务超时',
                    value: formatTimeout(agent?.default_timeout ?? null, !!agent?.default_timeout_overridden),
                  },
                  {
                    label: '默认工作目录',
                    value: (agent?.agent_work_dir ?? '').trim() || '默认（Agent 进程工作目录）',
                  },
                ]}
              />
            </div>
            <div className="flex flex-col gap-2">
              <div className="text-xs font-medium text-muted-foreground">
                {`环境变量（${readOnlyEnvEntries.length} 项）`}
              </div>
              {readOnlyEnvEntries.length === 0 ? (
                <span className="text-xs text-muted-foreground">未配置环境变量</span>
              ) : (
                <div className="flex flex-col gap-1">
                  {readOnlyEnvEntries.map(([key, value]) => (
                    <div key={key} className="flex gap-2 font-mono text-xs">
                      <span className="min-w-36 break-all text-foreground">{key}</span>
                      <span className="break-all text-muted-foreground">{value}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <FormProvider {...form}>
      <FormDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        title={`客户端设置${agent ? `：${agent.agent_id}` : ''}`}
        description="修改该服务器的 Shell、环境变量、执行超时与默认工作目录，保存后写入项目 agents 目录。"
        onSubmit={handleSubmit}
        pending={updateAgent.isPending}
        error={submitError}
        submitLabel="保存"
        pendingSubmitLabel="保存中…"
        size="lg"
      >
        {infoAlert}

        <FieldSet>
          <FieldLegend variant="label">Shell 解释器</FieldLegend>
          <FieldGroup>
            <FormField
              name="shell"
              label="Shell 路径"
              description="远程 execution-agent 修改 shell 后需先「更新部署」升级 agent 才会生效"
              render={({ field, id, invalid, describedBy }) => (
                <Input
                  id={id}
                  name={field.name}
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  placeholder="/bin/bash（留空使用默认）"
                  className="font-mono"
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            />
          </FieldGroup>
        </FieldSet>

        <FieldSet>
          <FieldLegend variant="label">客户端执行设置</FieldLegend>
          <FieldDescription>以下超时与默认工作目录仅对 WebSocket Agent / Web REPL 执行生效。</FieldDescription>
          <FieldGroup>
            <FormField
              name="queue_timeout"
              label="任务排队等待超时（秒）"
              description="预填当前生效值；修改后保存为客户端覆盖，清空保存恢复全局默认；0 表示不等待"
              render={({ field, id, invalid, describedBy }) => (
                <Input
                  id={id}
                  name={field.name}
                  type="number"
                  min={0}
                  step={1}
                  placeholder="留空保存恢复全局默认"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            />
            <FormField
              name="offline_timeout"
              label="断连等待重连超时（秒）"
              description="预填当前生效值；修改后保存为客户端覆盖，清空保存恢复全局默认；0 表示不等待"
              render={({ field, id, invalid, describedBy }) => (
                <Input
                  id={id}
                  name={field.name}
                  type="number"
                  min={0}
                  step={1}
                  placeholder="留空保存恢复全局默认"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            />
            <FormField
              name="default_timeout"
              label="默认任务超时（秒）"
              description="预填当前生效值；修改后保存为客户端覆盖，清空保存恢复全局默认"
              render={({ field, id, invalid, describedBy }) => (
                <Input
                  id={id}
                  name={field.name}
                  type="number"
                  min={1}
                  step={1}
                  placeholder="留空保存恢复全局默认"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            />
            <FormField
              name="agent_work_dir"
              label="默认工作目录"
              description="任务未指定 cwd 时使用；留空使用 Agent 进程工作目录"
              render={({ field, id, invalid, describedBy }) => (
                <Input
                  id={id}
                  name={field.name}
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  placeholder="默认（Agent 进程工作目录）"
                  className="font-mono"
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            />
          </FieldGroup>
        </FieldSet>

        <div className="flex flex-col gap-2">
          <div className="text-xs font-medium text-muted-foreground">{`环境变量（${envCount} 项）`}</div>
          <Controller
            control={form.control}
            name="env"
            render={({ field }) => (
              <EnvEditor
                value={field.value ?? {}}
                onChange={field.onChange}
                tooltip={
                  <div className="text-xs leading-relaxed">
                    执行时自动 export 到该服务器的所有命令；不支持流水线模板语法。
                  </div>
                }
              />
            )}
          />
          {/* 常驻内联错误：比只靠保存时 toast 更容易定位是哪一行的问题 */}
          {invalidEnvKeys.length > 0 && (
            <p role="alert" className="text-xs text-destructive">
              {`环境变量名非法：${invalidEnvKeys.join(', ')}（只允许字母/数字/下划线，且不以数字开头）`}
            </p>
          )}
        </div>
      </FormDialog>
    </FormProvider>
  );
}

function formatTimeout(value: number | null, overridden: boolean): string {
  if (value === null) return '默认';
  return overridden ? `${value} 秒` : `${value} 秒（全局默认）`;
}

/** 未覆盖且保持生效值不变时提交 null，让后端继续保持"跟随全局默认"。 */
function timeoutPayload(
  value: number | null,
  initialValue: number | null,
  overridden: boolean,
): number | null {
  if (value === null) return null;
  if (!overridden && value === initialValue) return null;
  return value;
}
