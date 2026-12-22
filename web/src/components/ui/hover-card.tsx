import * as React from "react"
import { HoverCard as HoverCardPrimitive } from "radix-ui"
import { cn } from "cn"

/**
 * HoverCard（v24 2026-12-22，节点悬浮信息卡）
 *
 * 为什么新增：
 * - 项目原有 Tooltip 是深色底、小字号、不可交互，只适合一句短提示；节点需要展示
 *   完整命令 + 条件/重试/超时/环境变量等多行信息，所以使用 Radix HoverCard（白底浮层、可滚动、
 *   可停靠阅读），与 Popover/Tooltip 同一套 radix-ui primitive。
 * - 按 shadcn 的 hover-card 结构落地，但沿用本项目 `cn` from "cn" 与语义 token；
 *   z-index/动画/材质交给组件，业务侧只负责内容.
 */
function HoverCard({ ...props }: React.ComponentProps<typeof HoverCardPrimitive.Root>) {
  return <HoverCardPrimitive.Root data-slot="hover-card" {...props} />
}

function HoverCardTrigger({ ...props }: React.ComponentProps<typeof HoverCardPrimitive.Trigger>) {
  return <HoverCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />
}

function HoverCardContent({
  className,
  align = "center",
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Content>) {
  return (
    <HoverCardPrimitive.Portal>
      <HoverCardPrimitive.Content
        data-slot="hover-card-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-64 origin-(--radix-hover-card-content-transform-origin) rounded-md border bg-popover text-popover-foreground shadow-md outline-hidden data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className
        )}
        {...props}
      />
    </HoverCardPrimitive.Portal>
  )
}

export { HoverCard, HoverCardContent, HoverCardTrigger }
