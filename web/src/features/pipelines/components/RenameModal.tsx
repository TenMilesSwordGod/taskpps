import { useEffect, useState } from 'react'
import { FormProvider, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from 'sonner'
import { useRenamePipeline, useRenameFolder } from '@/api/pipelines'
import { FormDialog } from '@/components/app/form-dialog'
import { FormField } from '@/components/form/form-field'
import { Input } from '@/components/ui/input'
import { FieldGroup } from '@/components/ui/field'
import { normalizeRelativePath, relativePathSchema } from '@/lib/relative-path'
import PathPreview from './PathPreview'

interface RenameModalProps {
  open: boolean
  onClose: () => void
  kind: 'pipeline' | 'folder'
  projectId: string | null
  /** 当前文件/文件夹的相对路径（相对 pipelines/ 目录） */
  current: string
}

const schema = z.object({
  target: relativePathSchema('请输入新路径', '路径不能包含 ..'),
})
type FormValues = z.infer<typeof schema>

/**
 * 流水线/文件夹重命名（或移动）弹窗（v3 2026-09 功能；v2 2026-12 迁移到 FormDialog + RHF/zod）
 *
 * 设计决策：只改文件/文件夹路径，不修改 YAML 内的 name 字段——
 * name 属于流水线内容，由详情页编辑器负责。提交时流水线省略后缀自动补 .yaml；
 * 路径校验沿用 relativePathSchema（禁止 .. 穿越），失败保留弹窗显示错误。
 * v8 (2026-12): 字段用 FieldGroup 包裹，与其它 shadcn 表单弹窗一致；label/placeholder/标题不变。
 */
export default function RenameModal({
  open,
  onClose,
  kind,
  projectId,
  current,
}: RenameModalProps) {
  const isPipeline = kind === 'pipeline'
  const renamePipeline = useRenamePipeline()
  const renameFolder = useRenameFolder()
  const [submitError, setSubmitError] = useState<string | null>(null)

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { target: current },
  })
  // v4 (2026-12): 目标路径实时预览（流水线省略后缀时自动补 .yaml，与提交逻辑一致）
  const targetValue = form.watch('target')

  useEffect(() => {
    if (!open) return
    setSubmitError(null)
    form.reset({ target: current })
  }, [open, current, form])

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null)
    let target = normalizeRelativePath(values.target)
    if (isPipeline && !/\.ya?ml$/i.test(target)) target = `${target}.yaml`
    if (!projectId) return
    try {
      if (isPipeline) {
        await renamePipeline.mutateAsync({ projectId, file: current, newFile: target })
      } else {
        await renameFolder.mutateAsync({ projectId, folder: current, newFolder: target })
      }
      toast.success(isPipeline ? '流水线已重命名' : '文件夹已重命名')
      onClose()
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : '重命名失败')
    }
  })

  const previewRaw = normalizeRelativePath(targetValue ?? '')
  const previewTarget =
    isPipeline && previewRaw && !/\.ya?ml$/i.test(previewRaw)
      ? `${previewRaw}.yaml`
      : previewRaw
  const previewPath = `pipelines/${previewTarget || '…'}`

  return (
    <FormProvider {...form}>
      <FormDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        title={isPipeline ? '重命名/移动流水线' : '重命名/移动文件夹'}
        description="只修改路径，不修改 YAML 内容；既有运行历史保持原记录。"
        onSubmit={handleSubmit}
        pending={renamePipeline.isPending || renameFolder.isPending}
        error={submitError}
        submitLabel="保存"
        pendingSubmitLabel="保存中…"
        size="md"
      >
        <FieldGroup className="[&_svg.lucide]:stroke-[1.75]">
          <FormField
            name="target"
            label={isPipeline ? '文件路径' : '文件夹路径'}
            required
            description={
              isPipeline
                ? '相对 pipelines/ 目录，例如 debug/deploy.yaml；修改路径不影响运行历史'
                : '相对 pipelines/ 目录，例如 debug/prod'
            }
            render={({ field, id, invalid, describedBy }) => (
              <Input
                id={id}
                placeholder={isPipeline ? '例如：deploy/prod.yaml' : '例如：deploy/prod'}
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
        <PathPreview label="目标路径" path={previewPath} />
      </FormDialog>
    </FormProvider>
  )
}
