import type { ReactNode } from 'react';

/**
 * 属性表单分组标题。
 *
 * 为什么独立成组件：任务类型配置区与通用属性区共用同一分组视觉，
 * 避免在 PropertyPanel 与 TaskConfigFields 中重复写标题结构。
 */
export function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      {/* v12 (2026-12-18): 分组标题 12px/600 muted，间距留给排版而非分隔线（Apple 设置分组）。 */}
      <h3 className="text-[12px] font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}
