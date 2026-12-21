import { useEffect, useMemo, useState } from 'react';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Info, Plus, Server, Zap } from 'lucide-react';
import { useCreateAgent, useTryConnectAgent, useUpdateAgent } from '@/api/agents';
import type { AgentUpdatePayload } from '@/api/agents';
import { useCredentials } from '@/api/credentials';
import CredentialFormModal from './CredentialFormModal';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/app/combobox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { FormField } from '@/components/form/form-field';
import { SubmitButton } from '@/components/app/submit-button';
import type { AgentWithConfig, ProjectResponse } from '@/types';

interface AgentFormModalProps {
  open: boolean;
  /** 传入则为编辑模式 */
  agent?: AgentWithConfig | null;
  /** 已注册项目列表（新增时选择归属项目） */
  projects: ProjectResponse[];
  /** 新增时默认选中的项目（例如从空态引导进入） */
  defaultProjectId?: string;
  onClose: () => void;
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

const TYPE_OPTIONS = [
  { value: 'ssh-username-password', label: 'SSH（用户名 + 密码/私钥凭据）' },
  { value: 'ssh-key', label: 'SSH（私钥凭据）' },
  { value: 'execution-agent', label: 'WebSocket Agent（agent 主动回连）' },
  { value: 'local', label: 'Local（本机）' },
];

/**
 * 表单 schema（v2 2026-12：AntD Form rules → zod）
 *
 * 为什么这么写：
 * - 校验文案与原 AntD rules 逐条一致（ID 规则/端口范围/并发范围/SSH 主机必填），
 *   避免用户看到与旧版不同的错误提示；
 * - host 是否必填由连接方式决定（非 SSH 类型不渲染该字段，提交时也会清空），
 *   因此用 superRefine 做跨字段条件校验，而不是给 host 无条件加 required；
 * - 端口/并发以字符串形态存在表单里（原生 number input），提交时统一 Number()，
 *   空值与非数字都会落到同一条范围提示。
 */
const agentFormSchema = z
  .object({
    project_id: z.string().min(1, '请选择项目'),
    id: z
      .string()
      .min(1, '请输入服务器 ID')
      .regex(ID_PATTERN, '只能包含字母、数字、下划线、点和短横线'),
    name: z.string(),
    type: z.string().min(1, '请选择连接方式'),
    host: z.string(),
    port: z
      .string()
      .refine(
        (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535,
        '端口必须在 1-65535 之间',
      ),
    username: z.string(),
    credential_id: z.string(),
    max_parallel: z
      .string()
      .refine(
        (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 64,
        '并发数必须在 1-64 之间',
      ),
    execution_agent: z.boolean(),
    agent_auto_bootstrap: z.boolean(),
    server_ws_host: z.string(),
    description: z.string(),
  })
  .superRefine((values, ctx) => {
    if (values.type.startsWith('ssh') && !values.host.trim()) {
      ctx.addIssue({ code: 'custom', path: ['host'], message: '请输入主机 IP 或域名' });
    }
  });

type AgentFormValues = z.infer<typeof agentFormSchema>;

function buildEmptyValues(projectId: string): AgentFormValues {
  return {
    project_id: projectId,
    id: '',
    name: '',
    type: 'ssh-username-password',
    host: '',
    port: '22',
    username: 'root',
    credential_id: '',
    max_parallel: '1',
    execution_agent: true,
    agent_auto_bootstrap: true,
    server_ws_host: '',
    description: '',
  };
}

/**
 * 服务器新增/编辑弹窗（v2 2026-12：AntD Modal/Form → Dialog + RHF + zod + FormField）
 *
 * 设计决策（为什么这么写）：
 * - 配置直接落盘到 `<项目>/agents/<id>.yaml`，弹窗顶部明示目标路径，避免"保存到哪个项目"歧义。
 * - ID 创建后不可改（YAML 文件名/任务 host 引用都依赖它），编辑时禁用并提示。
 * - 凭据下拉内嵌「新建凭据」入口，避免新增服务器时因缺凭据被迫中断流程去别的页面。
 * - 「测试连接」只对已保存的服务器开放：后端按 agent_id 读取磁盘配置，未保存配置无法测试；
 *   新增模式下禁用并说明原因，不做假按钮。
 * - 因底部需要额外的「测试连接」动作（FormDialog 只有取消/提交），这里用 Dialog 原语组合，
 *   但表单字段仍统一走 FormField + SubmitButton，保持与其它表单一致的校验与 pending 锁定。
 */
export default function AgentFormModal({ open, agent, projects, defaultProjectId, onClose }: AgentFormModalProps) {
  const createAgent = useCreateAgent();
  const updateAgent = useUpdateAgent();
  const tryConnect = useTryConnectAgent();
  const isEdit = !!agent;
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [credentialModalOpen, setCredentialModalOpen] = useState(false);

  const form = useForm<AgentFormValues>({
    resolver: zodResolver(agentFormSchema),
    defaultValues: buildEmptyValues(defaultProjectId || projects[0]?.id || ''),
  });
  const type = useWatch({ control: form.control, name: 'type' }) ?? 'ssh-username-password';
  const projectId = useWatch({ control: form.control, name: 'project_id' }) ?? '';
  const idValue = useWatch({ control: form.control, name: 'id' }) ?? '';
  const needsSsh = type.startsWith('ssh');
  const pending = createAgent.isPending || updateAgent.isPending;

  const { data: credentials } = useCredentials(projectId || undefined, open && needsSsh);
  const currentProject = projects.find((p) => p.id === projectId);

  useEffect(() => {
    if (!open) return;
    setSubmitError(null);
    if (agent) {
      form.reset({
        project_id: agent.project_id,
        id: agent.agent_id,
        name: agent.name ?? '',
        description: agent.description ?? '',
        type: agent.type || 'ssh-username-password',
        host: agent.host ?? '',
        port: String(agent.port || 22),
        username: agent.username || 'root',
        credential_id: agent.credential_id || '',
        max_parallel: String(agent.max_parallel || 1),
        execution_agent: agent.execution_agent ?? true,
        agent_auto_bootstrap: agent.agent_auto_bootstrap ?? true,
        // v2 (2026-09): 回连地址回填，远端不可达时用户才能在网页端修正后重新部署
        server_ws_host: agent.server_ws_host ?? '',
      });
    } else {
      form.reset(buildEmptyValues(defaultProjectId || projects[0]?.id || ''));
    }
  }, [open, agent, defaultProjectId, projects, form]);

  /** 把表单值整理为接口 payload（同时用于新增与编辑，编辑再裁剪不可改字段） */
  const buildValues = (values: AgentFormValues) => ({
    project_id: values.project_id,
    id: values.id.trim(),
    name: values.name ?? '',
    description: values.description ?? '',
    type: values.type ?? 'ssh-username-password',
    host: needsSsh ? (values.host ?? '') : '',
    port: needsSsh ? Number(values.port || 22) : 22,
    username: needsSsh ? (values.username ?? '') : '',
    credential_id: needsSsh ? (values.credential_id ?? '') : '',
    max_parallel: Number(values.max_parallel || 1),
    execution_agent: values.execution_agent ?? true,
    agent_auto_bootstrap: values.agent_auto_bootstrap ?? true,
    // v2 (2026-09): 非 SSH 类型清空，避免切类型后残留无效的回连地址
    server_ws_host: needsSsh ? (values.server_ws_host ?? '') : '',
  });

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      if (isEdit && agent) {
        const built = buildValues(values);
        // 编辑只提交可改字段（payload 类型即排除 project_id/id），避免误改归属与文件名
        const payload: AgentUpdatePayload = {
          name: built.name,
          description: built.description,
          type: built.type,
          host: built.host,
          port: built.port,
          username: built.username,
          credential_id: built.credential_id,
          max_parallel: built.max_parallel,
          execution_agent: built.execution_agent,
          agent_auto_bootstrap: built.agent_auto_bootstrap,
          server_ws_host: built.server_ws_host,
        };
        await updateAgent.mutateAsync({ projectId: agent.project_id, agentId: agent.agent_id, payload });
        toast.success(`服务器 ${agent.agent_id} 已更新`);
      } else {
        const built = buildValues(values);
        await createAgent.mutateAsync(built);
        toast.success(`服务器 ${built.id} 已创建`);
      }
      onClose();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : '保存服务器失败';
      setSubmitError(message);
      toast.error(message);
    }
  });

  const handleTest = async () => {
    if (!agent) return;
    try {
      const result = await tryConnect.mutateAsync(agent.agent_id);
      if (result.status === 'connected') {
        toast.success(`连接成功（${result.latency_ms}ms）`);
      } else {
        toast.warning(`连接失败：${result.error || result.status}`);
      }
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : '测试连接失败');
    }
  };

  const handleOpenChange = (next: boolean) => {
    // pending 期间禁止关闭（Esc/遮罩/X），避免提交中状态丢失
    if (pending) return;
    if (!next) onClose();
  };

  const credentialOptions = useMemo(
    () =>
      (credentials ?? []).map((c) => ({
        value: c.id,
        label: `${c.id}${c.name ? ` · ${c.name}` : ''}${c.username ? `（${c.username}）` : ''}`,
      })),
    [credentials],
  );

  const targetPath = `${currentProject?.workdir ?? ''}/agents/${isEdit ? agent?.agent_id : (idValue || '<id>')}.yaml`;

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="gap-4 sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Server className="size-4 text-muted-foreground" aria-hidden="true" />
              <span className="text-base font-semibold">
                {isEdit ? `编辑服务器：${agent?.agent_id}` : '新增服务器'}
              </span>
            </DialogTitle>
            <DialogDescription>
              {isEdit
                ? '修改服务器连接方式与执行配置，保存后写回项目的 agents/ 目录。'
                : '填写服务器连接配置，保存后写入项目 agents/ 目录。'}
            </DialogDescription>
          </DialogHeader>

          <FormProvider {...form}>
            <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-col gap-4">
              <div className="-mx-1 flex max-h-[min(60vh,560px)] min-h-0 flex-col gap-4 overflow-y-auto px-1 py-0.5">
                {submitError && (
                  <Alert variant="destructive">
                    <AlertTitle>操作未完成</AlertTitle>
                    <AlertDescription>{submitError}</AlertDescription>
                  </Alert>
                )}
                <Alert>
                  <Info aria-hidden="true" />
                  <AlertTitle>配置写入位置</AlertTitle>
                  <AlertDescription>
                    {currentProject ? (
                      <>
                        配置将写入 <code>{targetPath}</code>
                      </>
                    ) : (
                      '请选择服务器归属的项目，配置将写入该项目的 agents/ 目录'
                    )}
                  </AlertDescription>
                </Alert>

                <FieldGroup>
                  <FormField
                    name="project_id"
                    label="归属项目"
                    required
                    render={({ field, id, invalid, describedBy }) => (
                      <Select
                        value={field.value ?? ''}
                        onValueChange={field.onChange}
                        disabled={isEdit}
                      >
                        <SelectTrigger
                          id={id}
                          aria-label="归属项目"
                          aria-invalid={invalid || undefined}
                          aria-describedby={describedBy}
                          className="w-full"
                        >
                          <SelectValue placeholder="选择项目" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {projects.map((p) => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.name || p.workdir}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    )}
                  />

                  <FormField
                    name="id"
                    label="服务器 ID"
                    required
                    description={isEdit ? 'ID 是流水线 host 引用，不可修改' : '将作为文件名保存，例如 web-01'}
                    render={({ field, id, invalid, describedBy }) => (
                      <Input
                        id={id}
                        name={field.name}
                        value={field.value ?? ''}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        placeholder="web-01"
                        disabled={isEdit}
                        aria-invalid={invalid || undefined}
                        aria-describedby={describedBy}
                      />
                    )}
                  />

                  <FormField
                    name="name"
                    label="显示名称（可选）"
                    render={({ field, id, invalid, describedBy }) => (
                      <Input
                        id={id}
                        name={field.name}
                        value={field.value ?? ''}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        placeholder="测试机 A"
                        aria-invalid={invalid || undefined}
                        aria-describedby={describedBy}
                      />
                    )}
                  />

                  <FormField
                    name="type"
                    label="连接方式"
                    required
                    render={({ field, id, invalid, describedBy }) => (
                      <Select value={field.value ?? ''} onValueChange={field.onChange}>
                        <SelectTrigger
                          id={id}
                          aria-label="连接方式"
                          aria-invalid={invalid || undefined}
                          aria-describedby={describedBy}
                          className="w-full"
                        >
                          <SelectValue placeholder="选择连接方式" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {TYPE_OPTIONS.map((option) => (
                              <SelectItem key={option.value} value={option.value}>
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    )}
                  />

                  {needsSsh && (
                    <>
                      <FormField
                        name="host"
                        label="主机地址"
                        required
                        render={({ field, id, invalid, describedBy }) => (
                          <Input
                            id={id}
                            name={field.name}
                            value={field.value ?? ''}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            placeholder="10.0.0.1"
                            aria-invalid={invalid || undefined}
                            aria-describedby={describedBy}
                          />
                        )}
                      />

                      <FormField
                        name="port"
                        label="SSH 端口"
                        render={({ field, id, invalid, describedBy }) => (
                          <Input
                            id={id}
                            name={field.name}
                            type="number"
                            min={1}
                            max={65535}
                            value={field.value ?? ''}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            placeholder="22"
                            aria-invalid={invalid || undefined}
                            aria-describedby={describedBy}
                          />
                        )}
                      />

                      <FormField
                        name="username"
                        label="登录用户名"
                        render={({ field, id, invalid, describedBy }) => (
                          <Input
                            id={id}
                            name={field.name}
                            value={field.value ?? ''}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            placeholder="root"
                            autoComplete="off"
                            aria-invalid={invalid || undefined}
                            aria-describedby={describedBy}
                          />
                        )}
                      />

                      <FormField
                        name="credential_id"
                        label="凭据"
                        description="留空则尝试免密登录；密码/私钥在凭据中管理"
                        render={({ field, id, invalid, describedBy }) => (
                          <div className="flex items-center gap-2">
                            <Combobox
                              id={id}
                              options={credentialOptions}
                              value={field.value ?? ''}
                              onChange={field.onChange}
                              placeholder="选择凭据（可选）"
                              searchPlaceholder="搜索凭据…"
                              emptyText="没有匹配的凭据"
                              clearable
                              className="flex-1"
                              aria-label="凭据"
                              aria-invalid={invalid || undefined}
                              aria-describedby={describedBy}
                            />
                            {/* 凭据下拉内嵌「新建凭据」入口：放在字段旁而不是 SelectContent 内，
                                避免 Radix Select 弹层中的按钮抢焦点/点击被当成选中项 */}
                            <Button
                              type="button"
                              variant="outline"
                              disabled={!projectId}
                              onClick={() => setCredentialModalOpen(true)}
                            >
                              <Plus data-icon="inline-start" />
                              新建凭据
                            </Button>
                          </div>
                        )}
                      />

                      <FormField
                        name="server_ws_host"
                        label="Agent 回连地址（可选）"
                        description="agent 向本服务器建立 WebSocket 的地址。留空自动探测；若探测到的 IP（如内网地址）远端连不上，填写远端可达的地址（VPN/公网 IP）"
                        render={({ field, id, invalid, describedBy }) => (
                          <Input
                            id={id}
                            name={field.name}
                            value={field.value ?? ''}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            placeholder="203.0.113.9（留空自动探测）"
                            aria-invalid={invalid || undefined}
                            aria-describedby={describedBy}
                          />
                        )}
                      />
                    </>
                  )}

                  <FormField
                    name="max_parallel"
                    label="最大并发任务数"
                    description="该服务器同时执行任务的槽位数"
                    render={({ field, id, invalid, describedBy }) => (
                      <Input
                        id={id}
                        name={field.name}
                        type="number"
                        min={1}
                        max={64}
                        value={field.value ?? ''}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        className="w-40"
                        aria-invalid={invalid || undefined}
                        aria-describedby={describedBy}
                      />
                    )}
                  />

                  <FormField
                    name="execution_agent"
                    label="优先 WebSocket 执行"
                    description="上线 agent 后走常驻连接，避免每次 SSH"
                    orientation="horizontal"
                    render={({ field, id, describedBy }) => (
                      <Switch
                        id={id}
                        checked={!!field.value}
                        onCheckedChange={field.onChange}
                        aria-describedby={describedBy}
                      />
                    )}
                  />

                  <FormField
                    name="agent_auto_bootstrap"
                    label="允许自动部署 Agent"
                    orientation="horizontal"
                    render={({ field, id, describedBy }) => (
                      <Switch
                        id={id}
                        checked={!!field.value}
                        onCheckedChange={field.onChange}
                        aria-describedby={describedBy}
                      />
                    )}
                  />

                  <FormField
                    name="description"
                    label="描述（可选）"
                    render={({ field, id, invalid, describedBy }) => (
                      <Textarea
                        id={id}
                        name={field.name}
                        rows={2}
                        value={field.value ?? ''}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        placeholder="用途、机房、负责人等"
                        aria-invalid={invalid || undefined}
                        aria-describedby={describedBy}
                      />
                    )}
                  />
                </FieldGroup>
              </div>

              <DialogFooter>
                {isEdit ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="sm:mr-auto"
                    onClick={handleTest}
                    disabled={tryConnect.isPending}
                  >
                    {tryConnect.isPending ? (
                      <Spinner
                        data-icon="inline-start"
                        role="presentation"
                        aria-label={undefined}
                        aria-hidden="true"
                      />
                    ) : (
                      <Zap data-icon="inline-start" />
                    )}
                    测试连接
                  </Button>
                ) : (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span tabIndex={0} className="inline-flex sm:mr-auto">
                        <Button type="button" variant="outline" disabled>
                          <Zap data-icon="inline-start" />
                          测试连接
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>保存后才能测试连接（需要读取磁盘上的配置与凭据）</TooltipContent>
                  </Tooltip>
                )}
                <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={pending}>
                  取消
                </Button>
                <SubmitButton type="submit" pending={pending} pendingText="保存中…">
                  保存
                </SubmitButton>
              </DialogFooter>
            </form>
          </FormProvider>
        </DialogContent>
      </Dialog>

      <CredentialFormModal
        open={credentialModalOpen}
        projectId={projectId}
        onClose={() => setCredentialModalOpen(false)}
        onSaved={(newId) => form.setValue('credential_id', newId, { shouldValidate: true })}
      />
    </>
  );
}
