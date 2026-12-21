import { useEffect, useMemo, useState } from 'react';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Info } from 'lucide-react';
import { useCreateCredential, useUpdateCredential } from '@/api/credentials';
import { CREDENTIAL_TYPE_OPTIONS } from './credentialLabels';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Textarea } from '@/components/ui/textarea';
import { FormDialog } from '@/components/app/form-dialog';
import { FormField } from '@/components/form/form-field';
import type { CredentialView } from '@/types';

interface CredentialFormModalProps {
  open: boolean;
  projectId: string;
  /** 传入则为编辑，否则为新增 */
  credential?: CredentialView | null;
  onClose: () => void;
  /** 保存成功回调：AgentFormModal 用它自动选中新凭据 */
  onSaved?: (credentialId: string) => void;
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

/**
 * 凭据表单 schema（v2 2026-12：AntD Form rules → zod）
 *
 * 为什么这么写：
 * - 新建时按认证方式要求对应字段：密码认证必须填密码、私钥认证必须填路径；
 *   编辑时二者均允许留空（留空 = 保持原值），与旧版 `required: !isEdit` 语义一致；
 * - ID 创建后不可改（文件名/引用依赖它），但编辑模式仍回填并校验，避免脏数据提交；
 * - 跨字段条件（认证方式决定必填项）用 superRefine，错误挂到对应字段路径上，
 *   由 FormField 通过 FieldError 渲染到具体输入框下方。
 */
function buildCredentialSchema(isEdit: boolean) {
  return z
    .object({
      id: z
        .string()
        .min(1, '请输入凭据 ID')
        .regex(ID_PATTERN, '只能包含字母、数字、下划线、点和短横线，且以字母或数字开头'),
      name: z.string(),
      description: z.string(),
      type: z.string().min(1, '请选择认证方式'),
      username: z.string(),
      key_path: z.string(),
      password: z.string(),
    })
    .superRefine((values, ctx) => {
      if (values.type === 'ssh-key') {
        if (!isEdit && !values.key_path.trim()) {
          ctx.addIssue({ code: 'custom', path: ['key_path'], message: '请输入服务器上的私钥文件路径' });
        }
      } else if (!isEdit && !values.password) {
        ctx.addIssue({ code: 'custom', path: ['password'], message: '请输入密码' });
      }
    });
}

type CredentialFormValues = z.infer<ReturnType<typeof buildCredentialSchema>>;

const EMPTY_VALUES: CredentialFormValues = {
  id: '',
  name: '',
  description: '',
  type: 'ssh-username-password',
  username: '',
  key_path: '',
  password: '',
};

/**
 * 凭据新增/编辑弹窗（v2 2026-12：Modal/Form → FormDialog + RHF + zod + FormField）
 *
 * 设计决策（为什么这么写）：
 * - 密码是"只写字段"：编辑时后端不会回传明文，表单留空 = 不修改；输入新值才覆盖。
 * - 切换认证方式时显式发送空串清掉另一种认证字段，避免"改成密码认证但旧 key_path 还在"
 *   导致执行端仍优先用私钥的隐蔽行为。
 * - 类型只暴露 SSH 密码/私钥两类：token 类型当前无任何执行链路消费，不提供假选项。
 */
export default function CredentialFormModal({
  open,
  projectId,
  credential,
  onClose,
  onSaved,
}: CredentialFormModalProps) {
  const createCredential = useCreateCredential();
  const updateCredential = useUpdateCredential();
  const isEdit = !!credential;
  const [submitError, setSubmitError] = useState<string | null>(null);
  const pending = createCredential.isPending || updateCredential.isPending;

  const schema = useMemo(() => buildCredentialSchema(isEdit), [isEdit]);
  const form = useForm<CredentialFormValues>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY_VALUES,
  });
  const type = useWatch({ control: form.control, name: 'type' }) ?? 'ssh-username-password';

  useEffect(() => {
    if (!open) return;
    setSubmitError(null);
    if (credential) {
      form.reset({
        id: credential.id,
        name: credential.name ?? '',
        description: credential.description ?? '',
        type: credential.type || 'ssh-username-password',
        username: credential.username ?? '',
        key_path: credential.key_path ?? '',
        password: '',
      });
    } else {
      form.reset(EMPTY_VALUES);
    }
  }, [open, credential, form]);

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      if (isEdit && credential) {
        await updateCredential.mutateAsync({
          projectId,
          credentialId: credential.id,
          payload: {
            name: values.name ?? '',
            description: values.description ?? '',
            type: values.type,
            username: values.username ?? '',
            // 留空=不改；输入新值=覆盖；切换类型时清空另一种认证方式
            password: values.password ? values.password : values.type === 'ssh-key' ? '' : undefined,
            key_path: values.type === 'ssh-key' ? values.key_path : '',
          },
        });
        toast.success(`凭据 ${credential.id} 已更新`);
      } else {
        const created = await createCredential.mutateAsync({
          project_id: projectId,
          id: values.id.trim(),
          name: values.name ?? '',
          description: values.description ?? '',
          type: values.type,
          username: values.username ?? '',
          password: values.type === 'ssh-key' ? undefined : values.password,
          key_path: values.type === 'ssh-key' ? values.key_path : undefined,
        });
        toast.success(`凭据 ${created.id} 已创建`);
        onSaved?.(created.id);
      }
      onClose();
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : '保存凭据失败';
      setSubmitError(message);
      toast.error(message);
    }
  });

  return (
    <FormProvider {...form}>
      <FormDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        title={isEdit ? `编辑凭据：${credential?.id}` : '新增凭据'}
        description="凭据按项目保存在 credentials/ 目录，密码加密落盘，保存后无法查看明文。"
        onSubmit={handleSubmit}
        pending={pending}
        error={submitError}
        submitLabel="保存"
        pendingSubmitLabel="保存中…"
        size="md"
      >
        <Alert>
          <Info aria-hidden="true" />
          <AlertTitle>保存位置</AlertTitle>
          <AlertDescription>
            凭据保存在项目 <code>{projectId}</code> 的 <code>credentials/</code> 目录；
            密码加密落盘，保存后无法查看明文。
          </AlertDescription>
        </Alert>

        <FieldGroup>
          <FormField
            name="id"
            label="凭据 ID"
            required
            description={isEdit ? 'ID 不可修改' : '将作为文件名保存，例如 prod-ssh'}
            render={({ field, id, invalid, describedBy }) => (
              <Input
                id={id}
                name={field.name}
                value={field.value ?? ''}
                onChange={field.onChange}
                onBlur={field.onBlur}
                placeholder="prod-ssh"
                disabled={isEdit}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
              />
            )}
          />

          <FormField
            name="name"
            label="名称（可选）"
            render={({ field, id, invalid, describedBy }) => (
              <Input
                id={id}
                name={field.name}
                value={field.value ?? ''}
                onChange={field.onChange}
                onBlur={field.onBlur}
                placeholder="生产环境 SSH"
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
              />
            )}
          />

          <FormField
            name="type"
            label="认证方式"
            required
            render={({ field, id, invalid, describedBy }) => (
              <Select value={field.value ?? ''} onValueChange={field.onChange}>
                <SelectTrigger
                  id={id}
                  aria-label="认证方式"
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className="w-full"
                >
                  <SelectValue placeholder="选择认证方式" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {CREDENTIAL_TYPE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
          />

          <FormField
            name="username"
            label="登录用户名"
            render={({ field, id, describedBy }) => (
              <Input
                id={id}
                name={field.name}
                value={field.value ?? ''}
                onChange={field.onChange}
                onBlur={field.onBlur}
                placeholder="root"
                autoComplete="off"
                aria-describedby={describedBy}
              />
            )}
          />

          {type === 'ssh-key' ? (
            <FormField
              name="key_path"
              label="私钥路径"
              required={!isEdit}
              description="填 server 所在机器上的私钥文件路径（不会上传私钥内容）"
              render={({ field, id, invalid, describedBy }) => (
                <Input
                  id={id}
                  name={field.name}
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  placeholder="/home/deploy/.ssh/id_rsa"
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            />
          ) : (
            <FormField
              name="password"
              label={isEdit ? '密码（留空则不修改）' : '密码'}
              required={!isEdit}
              description={isEdit ? '出于安全考虑不回显原密码；输入新值将覆盖' : undefined}
              render={({ field, id, invalid, describedBy }) => (
                <Input
                  id={id}
                  name={field.name}
                  type="password"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  placeholder={isEdit ? '留空保持原密码' : '登录密码'}
                  autoComplete="new-password"
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            />
          )}

          <FormField
            name="description"
            label="描述（可选）"
            render={({ field, id, describedBy }) => (
              <Textarea
                id={id}
                name={field.name}
                rows={2}
                value={field.value ?? ''}
                onChange={field.onChange}
                onBlur={field.onBlur}
                placeholder="用途说明，便于团队识别"
                aria-describedby={describedBy}
              />
            )}
          />
        </FieldGroup>
      </FormDialog>
    </FormProvider>
  );
}
