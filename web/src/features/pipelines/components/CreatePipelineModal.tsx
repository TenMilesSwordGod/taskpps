import { useEffect, useId, useMemo, useState } from 'react'
import { FormProvider, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useNavigate } from 'react-router-dom'
import { FileText, Terminal, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { useProjects } from '@/api/projects'
import { usePipelines, useCreatePipeline } from '@/api/pipelines'
import { buildPipelineContent, pipelineNameFromFile, type PipelineTemplateId } from './pipelineTemplates'
import { FormDialog } from '@/components/app/form-dialog'
import { FormField } from '@/components/form/form-field'
import { Combobox } from '@/components/app/combobox'
import { Input } from '@/components/ui/input'
import { FieldGroup } from '@/components/ui/field'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { relativePathSchema } from '@/lib/relative-path'
import { pipelineUrl } from '../pipelinePaths'
import PathPreview from './PathPreview'

interface CreatePipelineModalProps {
  open: boolean
  onClose: () => void
  /** v13 (2026-12): 项目/文件夹页进入时预选所属项目，避免深层目录下重复查找 */
  defaultProjectId?: string
  /** v13 (2026-12): 文件夹页新建时把当前目录作为默认文件夹路径 */
  defaultFolder?: string
}

/** 文件名允许的字符：中英文、数字、点、下划线、短横线（避免 YAML/URL 转义问题） */
const FILE_NAME_PATTERN = /^[A-Za-z0-9._\-\u4e00-\u9fa5]+$/

const schema = z.object({
  project_id: z.string().min(1, '请选择项目'),
  folder: relativePathSchema('请输入文件夹路径', '文件夹路径不能包含 ..').or(z.literal('')),
  filename: z
    .string()
    .trim()
    .min(1, '请输入文件名')
    .regex(FILE_NAME_PATTERN, '仅支持中英文、数字、点、下划线和短横线'),
  template: z.enum(['blank', 'example']),
})
type FormValues = z.infer<typeof schema>

/**
 * 网页端新建流水线弹窗（v3 2026-09 功能；v2 2026-12 迁移到 FormDialog + RHF/zod + shadcn 控件）
 *
 * 为什么这么写：
 * - 交互流程保持：选项目 → 可选文件夹 → 文件名 → 初始模板 → 创建后跳转编辑页；
 * - 模板从 AntD Radio.Button 改为 RadioGroup 卡片式单选（原生 radio 语义 + 键盘方向键可用）；
 * - 文件夹用 Input + datalist 兼顾自由输入与已有文件夹建议；
 * - 校验规则/文案保持原样（文件名后缀自动补 .yaml，路径禁止 ..，空项目禁用创建）；
 * - 创建成功跳转逻辑与原实现一致（优先 definition_id，否则文件路由）。
 *
 * v3 (2026-12，第二轮视觉重设计)：
 * - 文件夹与文件名并排成一组「路径字段」，下方实时显示根据输入推导的创建路径（不落假数据，
 *   只回显用户输入 + 与提交逻辑一致的 .yaml 后缀规则），让「会创建到哪」在提交前可见；
 * - 模板从两枚文字单选升级为带说明与 YAML 预览的选项卡：每张卡直接展示会写进文件的
 *   骨架内容（与 pipelineTemplates.buildPipelineContent 完全同源），降低「空白/示例」的猜测成本；
 * - radio 用 aria-label 固定可访问名称，预览代码 aria-hidden，读屏不会被示例代码淹没。
 * v8 (2026-12，回到 shadcn 官方表单语言)：
 * - 字段用 FieldGroup 统一纵向节奏（gap-5），错误/描述仍由 FormField(Field) 承担；
 * - 模板单选用官方 RadioGroup + 带 border-input 的选项卡（选中态走 primary 描边 + accent 底），
 *   文案字号回到 text-sm/text-xs；去掉与 placeholder 重复的字段描述，改用真实校验规则提示；
 * - 全部 label/placeholder/dialog title/提交行为保持不变。
 */
export default function CreatePipelineModal({
  open,
  onClose,
  defaultProjectId,
  defaultFolder,
}: CreatePipelineModalProps) {
  const navigate = useNavigate()
  const templateId = useId()
  const { data: projects } = useProjects(open)
  const { data: pipelineData } = usePipelines()
  const createPipeline = useCreatePipeline()
  const [submitError, setSubmitError] = useState<string | null>(null)

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { project_id: '', folder: '', filename: '', template: 'blank' },
  })
  const selectedProjectId = form.watch('project_id')
  const folderValue = form.watch('folder')
  const filenameValue = form.watch('filename')

  const projectOptions = useMemo(
    () => (projects ?? []).map((p) => ({ value: p.id, label: p.name || p.workdir })),
    [projects],
  )

  // 文件夹建议：合并已有流水线路径中的目录与后端返回的空文件夹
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

  // v3 (2026-12): 创建路径/流水线名预览 —— 与 handleSubmit 的后缀补全、斜杠裁剪规则保持同源，
  // 仅用于界面回显，不参与提交值；文件名留空时给出示意名避免预览代码出现空 name。
  const preview = useMemo(() => {
    const folder = (folderValue ?? '').trim().replace(/^\/+|\/+$/g, '')
    const rawName = (filenameValue ?? '').trim()
    if (!rawName) return { path: '', name: 'my-pipeline' }
    const fileName = /\.ya?ml$/i.test(rawName) ? rawName : `${rawName}.yaml`
    return {
      path: `pipelines/${folder ? `${folder}/` : ''}${fileName}`,
      name: pipelineNameFromFile(fileName),
    }
  }, [folderValue, filenameValue])

  useEffect(() => {
    if (!open) return
    setSubmitError(null)
    form.reset({ project_id: '', folder: defaultFolder ?? '', filename: '', template: 'blank' })
    // 默认项目只有在确实存在于项目列表时才预选；否则沿用旧的“仅一个项目自动选中”行为。
    const hasDefaultProject =
      !!defaultProjectId && (projects ?? []).some((project) => project.id === defaultProjectId)
    if (hasDefaultProject) form.setValue('project_id', defaultProjectId)
    else if (projects?.length === 1) form.setValue('project_id', projects[0].id)
  }, [open, projects, form, defaultProjectId, defaultFolder])

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null)
    try {
      const folder = values.folder.trim().replace(/^\/+|\/+$/g, '')
      const rawName = values.filename.trim()
      const fileName = /\.ya?ml$/i.test(rawName) ? rawName : `${rawName}.yaml`
      const file = folder ? `${folder}/${fileName}` : fileName
      const content = buildPipelineContent(
        values.template as PipelineTemplateId,
        pipelineNameFromFile(fileName),
      )
      const result = await createPipeline.mutateAsync({
        projectId: values.project_id,
        file,
        content,
      })
      toast.success('流水线已创建')
      onClose()
      // v14 (2026-12，路由丰富化): 与列表/面包屑共用同一套 /projects/... 地址生成规则
      navigate(
        pipelineUrl(values.project_id, {
          id: result.definition_id ?? '',
          file: result.file,
          valid: !!result.definition_id,
        }),
      )
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : '创建流水线失败')
    }
  })

  return (
    <FormProvider {...form}>
      <FormDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        title="新建流水线"
        description="选择项目与初始模板，创建后进入流水线编辑页。"
        onSubmit={handleSubmit}
        pending={createPipeline.isPending}
        error={submitError}
        submitLabel="创建并编辑"
        pendingSubmitLabel="创建中…"
        size="lg"
      >
        {projectOptions.length === 0 && (
          <Alert>
            <TriangleAlert aria-hidden="true" className="text-warning" />
            <AlertTitle>暂无可选项目，请先注册项目目录</AlertTitle>
            <AlertDescription>新建流水线前需要先注册一个项目目录。</AlertDescription>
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
          {/* v4 (2026-12): 文件夹与文件名保持单列铺满 —— 2 列时文件夹 placeholder 被裁断，
              单列更易读且与 PathPreview 的路径语义连贯 */}
          <FormField
            name="folder"
            label="文件夹（可选）"
            render={({ field, id, invalid, describedBy }) => (
              <>
                <Input
                  id={id}
                  list="create-pipeline-folder-suggestions"
                  placeholder="例如：deploy/prod，留空则放在 pipelines/ 根目录"
                  value={typeof field.value === 'string' ? field.value : ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  name={field.name}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
                <datalist id="create-pipeline-folder-suggestions">
                  {folderOptions.map((folder) => (
                    <option key={folder} value={folder} />
                  ))}
                </datalist>
              </>
            )}
          />
          <FormField
            name="filename"
            label="文件名"
            required
            description="仅支持中英文、数字、点、下划线和短横线；省略后缀时自动补 .yaml"
            render={({ field, id, invalid, describedBy }) => (
              <Input
                id={id}
                placeholder="例如：deploy.yaml（省略后缀时自动补 .yaml）"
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
        {/* v4 (2026-12): 复用 PathPreview 统一路径回显；未填文件名时给出 pipelines/… 占位，不再额外解释 */}
        <PathPreview path={preview.path || 'pipelines/…'} />
        <FormField
          name="template"
          label="初始模板"
          required
          render={({ field, invalid }) => (
            <RadioGroup
              value={typeof field.value === 'string' ? field.value : 'blank'}
              onValueChange={field.onChange}
              aria-invalid={invalid || undefined}
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
            >
              <Label
                htmlFor={`${templateId}-blank`}
                className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/70 bg-secondary/50 p-3.5 font-normal transition-colors hover:bg-secondary/70 has-data-checked:border-ring has-data-checked:bg-ring/[0.06]"
              >
                <RadioGroupItem
                  id={`${templateId}-blank`}
                  value="blank"
                  aria-label="空白"
                  className="mt-0.5"
                />
                <span className="flex items-start gap-2.5">
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground">
                      <FileText aria-hidden="true" className="size-4 text-muted-foreground" />
                      空白
                    </span>
                    <span className="text-xs leading-relaxed text-muted-foreground">
                      最小 YAML 骨架，稍后在画布或 YAML 中编排
                    </span>
                  </span>
                </span>
              </Label>
              <Label
                htmlFor={`${templateId}-example`}
                className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/70 bg-secondary/50 p-3.5 font-normal transition-colors hover:bg-secondary/70 has-data-checked:border-ring has-data-checked:bg-ring/[0.06]"
              >
                <RadioGroupItem
                  id={`${templateId}-example`}
                  value="example"
                  aria-label="示例（shell 任务）"
                  className="mt-0.5"
                />
                <span className="flex items-start gap-2.5">
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground">
                      <Terminal aria-hidden="true" className="size-4 text-muted-foreground" />
                      示例（shell 任务）
                    </span>
                    <span className="text-xs leading-relaxed text-muted-foreground">
                      含一个可直接运行的 shell 任务
                    </span>
                  </span>
                </span>
              </Label>
            </RadioGroup>
          )}
        />
      </FormDialog>
    </FormProvider>
  )
}
