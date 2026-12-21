import { CornerDownRight } from 'lucide-react'
import { cn } from '@/lib/utils'

interface PathPreviewProps {
  /** 左侧说明文字，默认「创建位置」 */
  label?: string
  /** 将写入/移动到的相对路径（相对 pipelines/ 目录） */
  path: string
  className?: string
}

/**
 * 路径预览条（v4 2026-12，第二轮视觉重设计）
 *
 * 为什么这么写：
 * - 新建流水线/文件夹/重命名弹窗里，「文件夹 + 文件名」拼出的最终路径是用户最关心的结果，
 *   但此前只能靠 placeholder 和描述自己脑补；用一条等宽路径预览把结果即时摊开，
 *   减少填错层级/后缀的返工，也让弹窗多一层「运维台账」的信息节奏；
 * - 仅展示由表单值实时拼出的路径，不新增任何输入或请求。
 * v8 (2026-12): 跟随 shadcn 官方表单表面 —— 用 muted/50 底 + 标准 border 的只读代码条，
 *   字号收敛为 text-xs，不再使用自创 12px 与手调透明度；结构与数据来源不变。
 * v12 (2026-12-18，第五轮 Apple × Vercel/Linear)：改为填充式圆角 12px 路径条（bg-secondary/60 +
 *   border-border/60），与表单控件填充式表面一致，不再像独立的描边块。
 */
export function PathPreview({ label = '创建位置', path, className }: PathPreviewProps) {
  return (
    <div
      data-slot="path-preview"
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-xl border border-border/60 bg-secondary/50 px-3.5 py-2.5',
        className,
      )}
    >
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <CornerDownRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      <code
        className="min-w-0 flex-1 truncate font-mono text-xs text-foreground"
        title={path}
      >
        {path}
      </code>
    </div>
  )
}

export default PathPreview
