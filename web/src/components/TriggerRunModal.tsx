import { useEffect, useState } from 'react'
import { FormProvider, useForm } from 'react-hook-form'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useCreateRun } from '@/api/runs'
import { usePipelineById } from '@/api/pipelines'
import { useAgentsWithConfig } from '@/api/agents'
import type { PipelineDetail } from '@/types'
import ParamsForm, { buildInitialValues, buildOverrideParams } from './ParamsForm'
import { FormDialog } from '@/components/app/form-dialog'
import { FormField } from '@/components/form/form-field'
import { Input } from '@/components/ui/input'
import { PageLoader } from '@/components/app/page-loader'
import { pipelineDetailUrl } from '@/features/pipelines/pipelinePaths'

interface TriggerRunModalProps {
  open: boolean
  onClose: () => void
  defaultDefinitionId?: string
  defaultProjectId?: string | null
  pipelineData?: PipelineDetail | null
}

/**
 * 触发运行弹窗（v2 2026-12 迁移）
 *
 * 为什么这么写：
 * - 原实现依赖 AntD Form.useForm + Form.Item 的隐式字段绑定；迁移后由本组件持有 RHF form，
 *   用 FormProvider 提供给 ParamsForm，参数回填/差异计算仍完全复用 buildInitialValues/buildOverrideParams，
 *   避免两套参数的默认值/覆盖语义分叉；
 * - 弹窗表单用 FormDialog（统一标题/描述/关闭拦截/pending），提交失败保留弹窗并 toast 错误；
 * - 无默认 definition_id 时显示必填输入框（FormField rules 校验），与旧行为一致；
 * - 2026-12（用户要求）：运行创建成功后跳到被触发流水线自己的详情画布页，
 *   由页面叠加显示最新执行状态；不再跳 /runs/:id。运行历史/rerun 的导航不受影响。
 */
export default function TriggerRunModal({
  open,
  onClose,
  defaultDefinitionId,
  defaultProjectId,
  pipelineData,
}: TriggerRunModalProps) {
  const form = useForm<Record<string, unknown>>({ defaultValues: {} })
  const [submitError, setSubmitError] = useState<string | null>(null)
  const createRun = useCreateRun()
  const navigate = useNavigate()

  const shouldFetch = !pipelineData && !!defaultDefinitionId
  const { data: fetchedPipeline, isLoading: isFetching } = usePipelineById(
    shouldFetch ? defaultDefinitionId : undefined,
    defaultProjectId,
  )
  const effectivePipeline = pipelineData || fetchedPipeline || null

  const { data: agents } = useAgentsWithConfig(open)

  useEffect(() => {
    if (!open) return
    setSubmitError(null)
    if (effectivePipeline) {
      form.reset(buildInitialValues(effectivePipeline))
    } else {
      form.reset(defaultDefinitionId ? {} : { definition_id: '' })
    }
  }, [open, effectivePipeline, defaultDefinitionId, form])

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null)
    const definitionId = defaultDefinitionId || String(values.definition_id || '').trim()
    if (!definitionId) return
    try {
      const params = effectivePipeline ? buildOverrideParams(values, effectivePipeline) : {}
      const result = await createRun.mutateAsync({
        definition_id: definitionId,
        params,
        project_id: defaultProjectId,
      })
      toast.success('运行已创建')
      onClose()
      // 优先用后端返回的真实坐标：运行历史页的触发弹窗没有 defaultProjectId，
      // 且用户输入 definition_id 后也只有创建结果能可靠给出项目归属。
      const targetProjectId = result.project_id ?? defaultProjectId ?? null
      const targetDefinitionId = result.definition_id || definitionId
      navigate(pipelineDetailUrl(targetProjectId, targetDefinitionId))
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '创建运行失败'
      setSubmitError(message)
      toast.error(message)
    }
  })

  return (
    <FormProvider {...form}>
      <FormDialog
          open={open}
          onOpenChange={(next) => {
            if (!next) onClose()
          }}
          title="触发运行"
          description="按需覆盖流水线与任务参数，提交后立即创建一次运行。"
          onSubmit={handleSubmit}
          pending={createRun.isPending}
          error={submitError}
          submitLabel="触发运行"
          pendingSubmitLabel="创建中…"
          size="xl"
        >
          {!defaultDefinitionId && (
            <FormField
              name="definition_id"
              label="流水线 ID"
              required
              rules={{ required: '请输入流水线 ID' }}
              render={({ field, id, invalid, describedBy }) => (
                <Input
                  id={id}
                  placeholder="例如: a1b2c3d4e5f6"
                  value={typeof field.value === 'string' ? field.value : ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  name={field.name}
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                />
              )}
            />
          )}
          {shouldFetch && isFetching ? (
            <PageLoader label="加载流水线参数…" className="py-8" />
          ) : effectivePipeline ? (
            <ParamsForm pipelineData={effectivePipeline} agents={agents} />
          ) : null}
      </FormDialog>
    </FormProvider>
  )
}
