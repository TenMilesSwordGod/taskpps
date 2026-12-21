import { useId, type ReactNode } from 'react'
import {
  Controller,
  useFormContext,
  type ControllerFieldState,
  type ControllerProps,
  type ControllerRenderProps,
  type FieldPath,
  type FieldValues,
} from 'react-hook-form'
import { cn } from '@/lib/utils'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'

export interface FormFieldRenderArgs<TFieldValues extends FieldValues> {
  field: ControllerRenderProps<TFieldValues, FieldPath<TFieldValues>>
  fieldState: ControllerFieldState
  /** 由 useId 生成的稳定控件 id，调用方必须传给输入控件的 id 并与 label 关联 */
  id: string
  invalid: boolean
  /** 描述/错误提示的 id 列表；调用方应传给控件的 aria-describedby */
  describedBy?: string
}

interface FormFieldProps<TFieldValues extends FieldValues = FieldValues> {
  name: FieldPath<TFieldValues>
  label: ReactNode
  description?: ReactNode
  required?: boolean
  orientation?: 'vertical' | 'horizontal' | 'responsive'
  className?: string
  labelClassName?: string
  /** 标签仅对读屏可见（例如搜索框/内联筛选） */
  hideLabel?: boolean
  /** 传给 RHF Controller 的字段级校验规则（与 zod resolver 并存，用于动态/简单校验） */
  rules?: ControllerProps<TFieldValues, FieldPath<TFieldValues>>['rules']
  render: (args: FormFieldRenderArgs<TFieldValues>) => ReactNode
}

/**
 * RHF + shadcn Field 的统一字段封装（2026-12 迁移新增）
 *
 * 为什么这么写：
 * - 全站 50+ 表单项，如果每个字段都手写 Controller + Field + Label + Error，
 *   不仅冗长，还极易漏掉 aria-invalid / FieldError 关联；
 * - FormField 负责 id 生成、label 关联、必填星号、描述与错误提示；
 *   控件本身仍由 render 回调按类型选择（Input/Select/Switch），不强行 cloneElement，
 *   避免 Select 的 onValueChange / Switch 的 onCheckedChange 与原生 onChange 语义混淆；
 * - 错误展示用 FieldError（role=alert），并通过 invalid 传给控件设置 aria-invalid；
 * - 使用 useId 防止同页多个表单出现重复 DOM id。
 */
export function FormField<TFieldValues extends FieldValues = FieldValues>({
  name,
  label,
  description,
  required = false,
  orientation = 'vertical',
  className,
  labelClassName,
  hideLabel = false,
  rules,
  render,
}: FormFieldProps<TFieldValues>) {
  const { control } = useFormContext<TFieldValues>()
  const id = useId()
  const descriptionId = `${id}-description`
  const errorId = `${id}-error`

  return (
    <Controller
      control={control}
      name={name}
      rules={rules}
      render={({ field, fieldState }) => {
        const invalid = fieldState.invalid
        const describedBy = [description ? descriptionId : null, invalid ? errorId : null]
          .filter(Boolean)
          .join(' ')
        return (
          <Field
            data-invalid={invalid || undefined}
            orientation={orientation}
            className={className}
          >
            <FieldLabel htmlFor={id} className={cn(hideLabel && 'sr-only', labelClassName)}>
              {label}
              {required && (
                <span aria-hidden="true" className="text-destructive">
                  *
                </span>
              )}
            </FieldLabel>
            {render({
              field,
              fieldState,
              id,
              invalid,
              describedBy: describedBy || undefined,
            })}
            {description && <FieldDescription id={descriptionId}>{description}</FieldDescription>}
            <FieldError id={errorId} errors={[fieldState.error]} />
          </Field>
        )
      }}
    />
  )
}
