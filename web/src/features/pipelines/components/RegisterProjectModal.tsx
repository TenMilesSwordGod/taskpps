import { useEffect, useState } from 'react'
import { FormProvider, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Info } from 'lucide-react'
import { toast } from 'sonner'
import { useRegisterProject } from '@/api/projects'
import { FormDialog } from '@/components/app/form-dialog'
import { FormField } from '@/components/form/form-field'
import { Input } from '@/components/ui/input'
import { FieldGroup } from '@/components/ui/field'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

interface RegisterProjectModalProps {
  open: boolean
  onClose: () => void
}

const schema = z.object({
  workdir: z.string().trim().min(1, '请输入项目目录路径'),
  name: z.string().trim(),
})
type FormValues = z.infer<typeof schema>

/**
 * 网页端注册项目目录弹窗（v3 2026-09 功能；v2 2026-12 迁移到 FormDialog + RHF/zod）
 *
 * 设计决策：workdir 是 server 所在机器上的路径（浏览器无法浏览服务器文件系统），
 * 后端会严格校验目录存在并自动创建 pipelines/，因此这里只做必填校验；
 * 成功 toast 展示后端返回的项目名/目录，失败错误显示在表单顶部 Alert。
 * v8 (2026-12): 字段集合用 FieldGroup 包裹；Alert 保持官方组件（只把图标染成 info 语义色），
 *   文案、校验与提交行为不变。
 */
export default function RegisterProjectModal({ open, onClose }: RegisterProjectModalProps) {
  const registerProject = useRegisterProject()
  const [submitError, setSubmitError] = useState<string | null>(null)
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { workdir: '', name: '' },
  })

  useEffect(() => {
    if (!open) return
    setSubmitError(null)
    form.reset({ workdir: '', name: '' })
  }, [open, form])

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null)
    try {
      const project = await registerProject.mutateAsync({
        workdir: values.workdir.trim(),
        name: (values.name ?? '').trim(),
      })
      toast.success(`项目已注册：${project.name || project.workdir}`)
      onClose()
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : '注册项目失败')
    }
  })

  return (
    <FormProvider {...form}>
      <FormDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        title="注册项目目录"
        description="把 server 所在机器上的一个项目目录注册到 Taskpps。"
        onSubmit={handleSubmit}
        pending={registerProject.isPending}
        error={submitError}
        submitLabel="注册"
        pendingSubmitLabel="注册中…"
        size="md"
      >
        <Alert>
          <Info aria-hidden="true" className="text-muted-foreground" />
          <AlertTitle>目录路径说明</AlertTitle>
          <AlertDescription>
            目录路径指 server 所在机器上的绝对路径；注册后会在该目录下自动创建 pipelines/ 子目录
          </AlertDescription>
        </Alert>
        <FieldGroup className="[&_svg.lucide]:stroke-[1.75]">
          <FormField
            name="workdir"
            label="项目目录（绝对路径）"
            required
            description="例如：/home/user/projects/my-app"
            render={({ field, id, invalid, describedBy }) => (
              <Input
                id={id}
                placeholder="/path/to/your/project"
                value={typeof field.value === 'string' ? field.value : ''}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
              />
            )}
          />
          <FormField
            name="name"
            label="项目名称（可选）"
            render={({ field, id, invalid, describedBy }) => (
              <Input
                id={id}
                placeholder="留空则显示为目录名"
                value={typeof field.value === 'string' ? field.value : ''}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                aria-invalid={invalid || undefined}
                aria-describedby={describedBy}
              />
            )}
          />
        </FieldGroup>
      </FormDialog>
    </FormProvider>
  )
}
