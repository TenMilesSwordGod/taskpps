import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface PageHeaderProps {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  breadcrumb?: ReactNode
  className?: string
}

/**
 * 页面标题区（2026-12 迁移新增）
 *
 * 为什么这么写：
 * - 迁移前各页各自拼标题/描述/右侧按钮，字号与间距不一致；
 * - 统一由 PageHeader 输出 h1 语义与响应式布局（窄屏换行不挤压操作按钮），页面只传数据。
 * v7 (2026-12): 标题 24px/600、紧字距 -0.02em；v8 回到 shadcn 24px/tracking-tight；
 * v11 (2026-12-17): 26px/600 tracking -0.025em + 14px 描述。
 * v10 (2026-12-18，Apple × Vercel/Linear)：用户指出仍“非常 AI”。Apple 页面/HIG 的大标题是重要识别：
 * - h1 32px/600、tracking -0.032em、leading 1.08；描述 15px、最大 64ch；标题与描述间距 6px；
 * - 去掉任何小装饰/图标，操作区 10px 间距、胶囊按钮由 Button 自身负责；
 * - 详情页可在 breadcrumb 插槽放页内面包屑（不再依赖顶栏重复面包屑）。
 */
export function PageHeader({ title, description, actions, breadcrumb, className }: PageHeaderProps) {
  return (
    <div className={cn('flex flex-col gap-5', className)}>
      {breadcrumb}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="text-[32px] leading-[1.08] font-semibold tracking-[-0.032em] text-foreground text-balance">
            {title}
          </h1>
          {description && (
            <p className="max-w-[64ch] text-[15px] leading-relaxed text-muted-foreground text-pretty">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>
        )}
      </div>
    </div>
  )
}
