import { useEffect, useMemo, useState } from 'react'
import { FormProvider, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { useProjects } from '@/api/projects'
import { usePipelines, useCreateFolder } from '@/api/pipelines'
import { FormDialog } from '@/components/app/form-dialog'
import { FormField } from '@/components/form/form-field'
import { Combobox } from '@/components/app/combobox'
import { Input } from '@/components/ui/input'
import { FieldGroup } from '@/components/ui/field'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { normalizeRelativePath, relativePathSchema } from '@/lib/relative-path'
import PathPreview from './PathPreview'

interface CreateFolderModalProps {
  open: boolean
  onClose: () => void
  /** v13 (2026-12): 项目/文件夹页进入时预选所属项目 */
  defaultProjectId?: string
}

const schema = z.object({
  project_id: z.string().min(1, '请选择项目'),
  folder: relativePathSchema('请输入文件夹路径', '文件夹路径不能包含 ..'),
})
type FormValues = z.infer<typeof schema>

/**
 * 网页端新建流水线文件夹弹窗（v3 2026-09 功能；v2 2026-12 迁移到 FormDialog + RHF/zod）
 *
 * 为什么这么写：
 * - 文件夹建议改用原生 datalist：既允许自由输入新路径，又提示已有目录，避免自造可创建输入的
 *   Combobox 复杂度（Combobox 只支持选择）；
 * - 校验规则与旧版一致（必填、去首尾斜杠、拒绝 .. 穿越），统一由 relativePathSchema 提供；
 * - 空项目提示用 Alert（危险/提醒语义明确），无项目时禁用项目选择与提示；
 * - 成功 toast + 关闭，失败通过 FormDialog 的 error Alert 呈现，字段错误由 FormField 展示。
 * v8 (2026-12): 字段集合用 FieldGroup 包裹，保持与其它 shadcn 表单弹窗一致的纵向节奏；
 *   路径预览条（PathPreview）仍只回显用户输入，校验/提交/文案不变。
 */
export default function CreateFolderModal({
  open,
  onClose,
  defaultProjectId,
}: CreateFolderModalProps) {
  const { data: projects } = useProjects(open)
  const { data: pipelineData } = usePipelines()
  const createFolder = useCreateFolder()
  const [submitError, setSubmitError] = useState<string | null>(null)

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { project_id: '', folder: '' },
  })
  const selectedProjectId = form.watch('project_id')
  // v4 (2026-12): 实时展示最终文件夹路径，避免用户对相对层级产生歧义
  const folderValue = form.watch('folder')

  const projectOptions = useMemo(
    () => (projects ?? []).map((p) => ({ value: p.id, label: p.name || p.workdir })),
    [projects],
  )

  // 文件夹建议：避免用户手输的路径与已有目录大小写/层级不一致
  const folderOptions = useMemo(() => {
    if (!selectedProjectId) return []
    const folders = new Set<string>()
    for (const item of pipelineData?.items ?? []) {
      if (item.project_id === selectedProjectId && item.folder) folders.add(item.folder)
    }
    for (const f of pipelineData?.folders ?? []) {
      if (f.project_id === selectedProjectId && f.folder) folders.add(f.folder)
    }
    return [...folders].sort()
  }, [pipelineData, selectedProjectId])

  useEffect(() => {
    if (!open) return
    setSubmitError(null)
    form.reset({ project_id: '', folder: '' })
    // 默认项目只有存在于项目列表时才预选；根页不传默认值，保持原有“单项目自动选中”。
    const hasDefaultProject =
      !!defaultProjectId && (projects ?? []).some((project) => project.id === defaultProjectId)
    if (hasDefaultProject) form.setValue('project_id', defaultProjectId)
    else if (projects?.length === 1) form.setValue('project_id', projects[0].id)
  }, [open, projects, form, defaultProjectId])

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null)
    try {
      await createFolder.mutateAsync({
        projectId: values.project_id,
        folder: normalizeRelativePath(values.folder),
      })
      toast.success('文件夹已创建')
      onClose()
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : '创建文件夹失败')
    }
  })

  const previewFolder = (folderValue ?? '').trim().replace(/^\/+|\/+$/g, '')
  const previewPath = `pipelines/${previewFolder || '…'}`

  return (
    <FormProvider {...form}>
      <FormDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        title="新建文件夹"
        description="在已注册项目下创建流水线文件夹（路径相对 pipelines/ 目录）。"
        onSubmit={handleSubmit}
        pending={createFolder.isPending}
        error={submitError}
        submitLabel="创建"
        pendingSubmitLabel="创建中…"
        size="md"
      >
        {projectOptions.length === 0 && (
          <Alert>
            <TriangleAlert aria-hidden="true" className="text-warning" />
            <AlertTitle>暂无可选项目，请先注册项目目录</AlertTitle>
            <AlertDescription>新建文件夹需要先有一个已注册的项目。</AlertDescription>
          </Alert>
        )}
        <FieldGroup className="[&_svg.lucide]:stroke-[1.75]">
          <FormField
            name="project_id"
            label="所属项目"
            required
            render={({ field, id, invalid, describedBy }) => (
              <Combobox
                id={id}
                options={projectOptions}
                value={typeof field.value === 'string' ? field.value : ''}
                onChange={field.onChange}
                placeholder="选择已注册项目"
                searchPlaceholder="搜索项目…"
                disabled={projectOptions.length === 0}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                className="w-full"
              />
            )}
          />
          <FormField
            name="folder"
            label="文件夹路径"
            required
            description="相对 pipelines/ 目录，可创建多级目录（如 deploy/prod）"
            render={({ field, id, invalid, describedBy }) => (
              <>
                <Input
                  id={id}
                  list="create-folder-suggestions"
                  placeholder="例如：deploy/prod"
                  value={typeof field.value === 'string' ? field.value : ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  name={field.name}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
                <datalist id="create-folder-suggestions">
                  {folderOptions.map((folder) => (
                    <option key={folder} value={folder} />
                  ))}
                </datalist>
              </>
            )}
          />
        </FieldGroup>
        <PathPreview label="文件夹位置" path={previewPath} />
      </FormDialog>
    </FormProvider>
  )
}
