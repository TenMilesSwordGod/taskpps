import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/**
 * 业务表单容器（2026-12 迁移新增）
 *
 * 为什么这么写：
 * - 统一 noValidate（校验交给 zod，不出现浏览器原生气泡与自定义错误并存的割裂体验）
 * - 统一纵向间距与宽度；提交逻辑仍由各业务用 react-hook-form 的 handleSubmit 控制。
 */
export function Form({ className, ...props }: ComponentProps<'form'>) {
  return <form noValidate className={cn('flex w-full flex-col gap-4', className)} {...props} />
}
