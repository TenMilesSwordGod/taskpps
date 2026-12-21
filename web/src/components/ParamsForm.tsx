import { Controller, useFormContext } from 'react-hook-form'
import { CircleHelp } from 'lucide-react'
import type { AgentWithConfig, ParamFieldDef, PipelineDetail } from '@/types'
import EnvEditor from './EnvEditor'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Combobox } from '@/components/app/combobox'
import { FormField } from '@/components/form/form-field'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { FieldDescription } from '@/components/ui/field'

// 注意(2026-09): dataKey 是 YAML/后端真实字段名，label 仅用于展示。
// retry/on_failure/execution_strategy 与后端 PipelineConfig 默认值保持一致（server/taskpps/schemas/pipeline.py），
// 否则 options 缺失时表单全空，用户无法知道实际生效值。
const CONFIG_FIELDS: ParamFieldDef[] = [
  { key: 'config_timeout', path: 'config.timeout', dataKey: 'timeout', label: 'timeout', type: 'number', placeholder: '超时秒数' },
  { key: 'config_retry', path: 'config.retry', dataKey: 'retry', label: 'retry', type: 'number', default: 0, placeholder: '重试次数' },
  // 注意(2026-09): 后端 Issue #106 已将 max_parallel 更名为 max_concurrent_runs，接口只返回新名
  { key: 'config_max_concurrent_runs', path: 'config.max_concurrent_runs', dataKey: 'max_concurrent_runs', label: 'max_concurrent_runs', type: 'number', placeholder: '最大并发' },
  { key: 'config_host', path: 'config.host', dataKey: 'host', label: 'host', type: 'host', placeholder: '执行主机' },
  {
    key: 'config_credential', path: 'config.credential', dataKey: 'credential', label: 'credential', type: 'string',
    placeholder: '凭证名称', hint: 'credentials/ 目录下定义的凭证标识，用于 SSH/Git/Nexus 认证',
  },
  { key: 'config_cwd', path: 'config.cwd', dataKey: 'cwd', label: 'cwd', type: 'string', placeholder: '工作目录' },
  { key: 'config_on_failure', path: 'config.on_failure', dataKey: 'on_failure', label: 'on_failure', type: 'select', default: 'fail', options: [{ label: 'fail', value: 'fail' }, { label: 'continue', value: 'continue' }] },
  // 注意(2026-09): label 展示为 strategy，真实字段名是 execution_strategy，两者不可混用
  { key: 'config_execution_strategy', path: 'config.execution_strategy', dataKey: 'execution_strategy', label: 'strategy', type: 'select', default: 'sequential', options: [{ label: 'sequential', value: 'sequential' }, { label: 'parallel', value: 'parallel' }] },
]

const TASK_FIELDS: ParamFieldDef[] = [
  { key: 'task_timeout', path: 'timeout', dataKey: 'timeout', label: 'timeout', type: 'number', placeholder: '超时秒数' },
  { key: 'task_retry', path: 'retry', dataKey: 'retry', label: 'retry', type: 'number', placeholder: '重试次数' },
  { key: 'task_host', path: 'host', dataKey: 'host', label: 'host', type: 'host', placeholder: '执行主机' },
  {
    key: 'task_credential', path: 'credential', dataKey: 'credential', label: 'credential', type: 'string',
    placeholder: '凭证名称', hint: '引用 credentials/ 目录下定义的凭证',
  },
  { key: 'task_cwd', path: 'cwd', dataKey: 'cwd', label: 'cwd', type: 'string', placeholder: '工作目录' },
  { key: 'task_on_failure', path: 'on_failure', dataKey: 'on_failure', label: 'on_failure', type: 'select', options: [{ label: 'fail', value: 'fail' }, { label: 'continue', value: 'continue' }] },
  {
    key: 'task_when', path: 'when', dataKey: 'when', label: 'when', type: 'string', placeholder: '${{ env.xxx == "prod" }}',
    hint: '条件表达式，支持 ${{ env.xxx }}、${{ task.xxx.output }} 等变量引用',
  },
]

function parseValue(val: unknown, type: string): unknown {
  if (val === undefined || val === null || val === '') return val
  if (type === 'number') {
    const n = Number(val)
    return Number.isNaN(n) ? val : n
  }
  if (type === 'json') {
    try {
      return JSON.parse(val as string)
    } catch {
      return val
    }
  }
  return val
}

function toFormValue(val: unknown, type: string): unknown {
  if (type === 'json' && typeof val === 'object' && val !== null) {
    return JSON.stringify(val, null, 2)
  }
  return val
}

function extractTasks(pipelineData: PipelineDetail): Array<Record<string, unknown>> {
  if (pipelineData.tasks && pipelineData.tasks.length > 0) {
    return pipelineData.tasks as unknown as Array<Record<string, unknown>>
  }
  if (pipelineData.pipelines && pipelineData.pipelines.length > 0) {
    return pipelineData.pipelines[0].tasks as unknown as Array<Record<string, unknown>>
  }
  return []
}

function getConfig(pipelineData: PipelineDetail): Record<string, unknown> {
  return (pipelineData.options || pipelineData.config || {}) as Record<string, unknown>
}

// eslint-disable-next-line react-refresh/only-export-components
export function buildInitialValues(pipelineData: PipelineDetail): Record<string, unknown> {
  const initial: Record<string, unknown> = {}
  const config = getConfig(pipelineData)

  for (const field of CONFIG_FIELDS) {
    // 注意(2026-09): 按 dataKey 读真实字段；options 缺失时用 default 回填有效默认值。
    // 只有 default 为 undefined 的字段（timeout/host 等）才保持空，空表示"不覆盖"。
    initial[field.key] = toFormValue(config[field.dataKey] ?? field.default, field.type)
  }
  initial['config_env'] = config['env'] || {}

  const tasks = extractTasks(pipelineData)
  for (const task of tasks) {
    for (const field of TASK_FIELDS) {
      const taskKey = `task_${task.name}_${field.label}`
      // 注意(2026-09): task 层不做默认值回填——on_failure 为 None 表示继承 pipeline，
      // 若在此伪造默认值会改变"空 = 继承/不覆盖"的语义
      initial[taskKey] = toFormValue(task[field.dataKey], field.type)
    }
    initial[`task_${task.name}_env`] = task['env'] || {}
  }

  return initial
}

// eslint-disable-next-line react-refresh/only-export-components
export function buildOverrideParams(
  formValues: Record<string, unknown>,
  pipelineData: PipelineDetail,
): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  const config = getConfig(pipelineData)

  for (const field of CONFIG_FIELDS) {
    // 注意(2026-09): 比较基准是"有效值"（已有值 ?? 默认值），
    // 否则回填的默认值会被误判为改动，提交出多余的覆盖项
    const currentVal = toFormValue(config[field.dataKey] ?? field.default, field.type)
    const newVal = formValues[field.key]
    const parsed = parseValue(newVal, field.type)

    if (parsed === undefined || parsed === null || parsed === '') continue
    if (JSON.stringify(parsed) === JSON.stringify(parseValue(currentVal, field.type))) continue

    params[field.path] = parsed
  }

  const envVal = (formValues['config_env'] || {}) as Record<string, string>
  const currentEnv = (config['env'] || {}) as Record<string, string>
  if (JSON.stringify(envVal) !== JSON.stringify(currentEnv)) {
    params['config.env'] = envVal
  }

  const tasks = extractTasks(pipelineData)
  for (const task of tasks) {
    for (const field of TASK_FIELDS) {
      const taskKey = `task_${task.name}_${field.label}`
      const currentVal = toFormValue(task[field.dataKey], field.type)
      const newVal = formValues[taskKey]
      const parsed = parseValue(newVal, field.type)

      if (parsed === undefined || parsed === null || parsed === '') continue
      if (JSON.stringify(parsed) === JSON.stringify(parseValue(currentVal, field.type))) continue

      params[`tasks["${task.name}"].${field.dataKey}`] = parsed
    }

    const taskEnvVal = (formValues[`task_${task.name}_env`] || {}) as Record<string, string>
    const taskCurrentEnv = (task['env'] || {}) as Record<string, string>
    if (JSON.stringify(taskEnvVal) !== JSON.stringify(taskCurrentEnv)) {
      params[`tasks["${task.name}"].env`] = taskEnvVal
    }
  }

  return params
}

/** 字段标签：有 hint 时用 Tooltip 显示说明（保留原交互），触发按钮可聚焦且带可读名称 */
function FieldLabelWithHint({ field }: { field: ParamFieldDef }) {
  if (!field.hint) return <>{field.label}</>
  return (
    <span className="inline-flex items-center gap-1">
      {field.label}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`${field.label} 说明`}
            className="inline-flex size-4 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <CircleHelp aria-hidden="true" className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs whitespace-normal text-xs">{field.hint}</TooltipContent>
      </Tooltip>
    </span>
  )
}

function fieldToFormValue(value: unknown): string {
  if (value === undefined || value === null) return ''
  return String(value)
}

/**
 * 触发运行参数表单（v2 2026-12 迁移）
 *
 * 为什么改为 useFormContext：
 * - 原来 ParamsForm 依赖 AntD Form.Item 自动注入 field name/value；迁移后统一由外层
 *   TriggerRunModal 提供 RHF FormProvider，ParamsForm 只负责按照既有字段表渲染控件，
 *   不再持有表单状态，提交值仍走 buildInitialValues/buildOverrideParams（纯函数不变）；
 * - 数字输入使用 type="number" 的受控 Input，由 parseValue 在提交时恢复数值类型；
 * - 主机与枚举字段用共享 Combobox（可搜索/可清空），其中空值表示"不覆盖/继承"。
 */
export default function ParamsForm({
  pipelineData,
  agents,
}: {
  pipelineData: PipelineDetail
  agents?: AgentWithConfig[]
}) {
  const { control } = useFormContext<Record<string, unknown>>()
  const tasks = extractTasks(pipelineData)
  const config = getConfig(pipelineData)

  const hostOptions = (agents || []).map((agent) => ({
    value: agent.agent_id,
    label: agent.agent_id,
    keywords: [agent.host || ''],
  }))

  const renderControl = (field: ParamFieldDef) => {
    if (field.type === 'number') {
      return (
        <FormField
          key={field.key}
          name={field.key}
          label={<FieldLabelWithHint field={field} />}
          render={({ field: rhfField, id, invalid, describedBy }) => (
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              placeholder={field.placeholder}
              value={fieldToFormValue(rhfField.value)}
              onChange={(event) =>
                rhfField.onChange(
                  event.target.value === '' ? undefined : Number(event.target.value),
                )
              }
              onBlur={rhfField.onBlur}
              name={rhfField.name}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
            />
          )}
        />
      )
    }
    if (field.type === 'select') {
      const options = (field.options || []).map((option) => ({
        value: option.value,
        label: option.label,
      }))
      return (
        <FormField
          key={field.key}
          name={field.key}
          label={<FieldLabelWithHint field={field} />}
          render={({ field: rhfField, id, invalid, describedBy }) => (
            <Combobox
              id={id}
              options={options}
              value={rhfField.value === undefined || rhfField.value === null ? '' : String(rhfField.value)}
              onChange={(value) => rhfField.onChange(value || undefined)}
              placeholder={field.placeholder || '不覆盖'}
              clearable
              aria-invalid={invalid}
              aria-describedby={describedBy}
              className="w-full"
            />
          )}
        />
      )
    }
    if (field.type === 'host') {
      return (
        <FormField
          key={field.key}
          name={field.key}
          label={<FieldLabelWithHint field={field} />}
          render={({ field: rhfField, id, invalid, describedBy }) => (
            <Combobox
              id={id}
              options={hostOptions}
              value={rhfField.value === undefined || rhfField.value === null ? '' : String(rhfField.value)}
              onChange={(value) => rhfField.onChange(value || undefined)}
              placeholder={field.placeholder || '选择执行主机'}
              searchPlaceholder="搜索主机…"
              clearable
              aria-invalid={invalid}
              aria-describedby={describedBy}
              className="w-full"
            />
          )}
        />
      )
    }
    return (
      <FormField
        key={field.key}
        name={field.key}
        label={<FieldLabelWithHint field={field} />}
        render={({ field: rhfField, id, invalid, describedBy }) => (
          <Input
            id={id}
            placeholder={field.placeholder}
            value={fieldToFormValue(rhfField.value)}
            onChange={(event) => rhfField.onChange(event.target.value)}
            onBlur={rhfField.onBlur}
            name={rhfField.name}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
          />
        )}
      />
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Pipeline 参数</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {CONFIG_FIELDS.map((field) => renderControl(field))}
          </div>
          <Controller
            control={control}
            name="config_env"
            render={({ field }) => (
              <EnvEditor
                value={(field.value as Record<string, string>) || {}}
                onChange={field.onChange}
              />
            )}
          />
          {typeof config['env'] !== 'object' && (
            <FieldDescription>环境变量会覆盖流水线默认环境。</FieldDescription>
          )}
        </CardContent>
      </Card>

      {tasks.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">任务参数</CardTitle>
          </CardHeader>
          <CardContent>
            <Accordion type="multiple" className="w-full">
              {tasks.map((task) => {
                const taskName = String(task.name ?? '')
                return (
                  <AccordionItem key={taskName} value={taskName} className="border-border">
                    <AccordionTrigger className="text-sm font-medium hover:no-underline">
                      {taskName}
                    </AccordionTrigger>
                    <AccordionContent className="flex flex-col gap-4 pb-4">
                      <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                        {TASK_FIELDS.map((field) =>
                          renderControl({
                            ...field,
                            key: `task_${taskName}_${field.label}`,
                          }),
                        )}
                      </div>
                      <Controller
                        control={control}
                        name={`task_${taskName}_env`}
                        render={({ field }) => (
                          <EnvEditor
                            value={(field.value as Record<string, string>) || {}}
                            onChange={field.onChange}
                          />
                        )}
                      />
                    </AccordionContent>
                  </AccordionItem>
                )
              })}
            </Accordion>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
