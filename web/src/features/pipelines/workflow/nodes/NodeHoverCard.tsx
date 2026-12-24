import { useContext, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import type { NodeHoverInfo } from '../nodeHover';
import { NodeHoverCardSuppressCtx } from './NodeHoverCardContext';

/**
 * 节点悬浮信息卡（v24 2026-12-22，用户反馈）
 *
 * 用户反馈：节点下方的命令摘要基本都是省略号，干脆不要直接显示命令，
 * 鼠标悬浮到节点上时用自定义悬浮窗体展示「大概的信息 + 执行的命令」。
 *
 * 设计决定：
 * - 用 Radix HoverCard（portal 到 body），不受 React Flow 缩放影响，字号/行高稳定在屏幕像素；
 * - 只读信息，指针可移入卡片内部滚动长命令，不抢占节点点击（点击节点仍打开属性面板）；
 * - 用 280ms 打开延迟，避免拖拽节点/划过画布时信息卡乱闪；
 * - 受控 open 并在 pointerdown 时立即收起，避免拖拽节点时卡片悬在上方；
 * - 这是补充信息：完整属性仍在点击后的 PropertyPanel 中，因此不强制成为键盘唯一入口。
 */

interface WorkflowNodeHoverCardProps {
  info: NodeHoverInfo;
  children: ReactNode;
}

export function WorkflowNodeHoverCard({ info, children }: WorkflowNodeHoverCardProps) {
  const Icon: ComponentType<{ className?: string; strokeWidth?: number | string; 'aria-hidden'?: boolean | 'true' | 'false' }> = info.icon;
  const hasBody = Boolean(info.code) || (info.rows?.length ?? 0) > 0;
  const [open, setOpen] = useState(false);
  const suppressed = useContext(NodeHoverCardSuppressCtx);
  // 弹窗打开时立即收起已显示的悬浮卡；否则即使 pointerdown 已收起，仍可能因指针停留而重新打开
  useEffect(() => {
    if (suppressed) setOpen(false);
  }, [suppressed]);
  /**
   * 2026-12：点击节点状态小条打开居中日志弹窗时，指针仍停在节点上；
   * 旧实现 pointerdown 收起后 Radix 会因指针未离开而重新打开悬浮卡，
   * 且悬浮卡 portal 晚于 Dialog 挂载，导致它盖在弹窗上并抢走 Esc（首次 Esc 只关悬浮卡）。
   * 这里在 pointerdown 后抑制重新打开，直到指针真正离开节点。
   */
  const suppressReopenRef = useRef(false);
  return (
    <HoverCard
      open={open && !suppressed}
      onOpenChange={(next) => {
        if (next && (suppressReopenRef.current || suppressed)) return;
        setOpen(next);
      }}
      openDelay={280}
      closeDelay={120}
    >
      <HoverCardTrigger
        asChild
        onPointerDownCapture={() => {
          suppressReopenRef.current = true;
          setOpen(false);
        }}
        onPointerLeave={() => {
          suppressReopenRef.current = false;
        }}
      >
        {children}
      </HoverCardTrigger>
      <HoverCardContent
        side="right"
        align="start"
        sideOffset={10}
        collisionPadding={12}
        data-testid="node-hover-card"
        className="w-[320px] rounded-[12px] border-border/70 bg-popover p-0 shadow-[var(--shadow-float)]"
      >
        <div className="overflow-hidden rounded-[12px]">
          <div className="flex items-start gap-3 p-3.5">
            <span
              className={cn(
                'flex size-9 shrink-0 items-center justify-center rounded-[8px] border border-border/70 bg-card',
                info.iconClassName,
              )}
            >
              <Icon className="size-5" strokeWidth={1.6} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-5 text-foreground">
                  {info.title}
                </div>
                {info.badge && (
                  <Badge variant="secondary" className="h-5 shrink-0 px-2 text-[10.5px]">
                    {info.badge}
                  </Badge>
                )}
              </div>
              <div className="mt-0.5 text-[11.5px] leading-4 text-muted-foreground">{info.kindLabel}</div>
            </div>
          </div>
          {hasBody && <Separator className="bg-border/70" />}
          {hasBody && (
            <div className="flex flex-col gap-2.5 p-3.5">
              {info.code && (
                <div>
                  <div className="mb-1 text-[10.5px] font-medium tracking-wide text-muted-foreground">
                    {info.codeLabel ?? '执行命令'}
                  </div>
                  <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-[7px] bg-muted/70 px-2.5 py-2 font-mono text-[11.5px] leading-4 text-foreground">
                    {info.code}
                  </pre>
                </div>
              )}
              {info.rows && info.rows.length > 0 && (
                <dl className="grid grid-cols-[58px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[11.5px] leading-4">
                  {info.rows.map((row) => (
                    <div key={row.label} className="contents">
                      <dt className="text-muted-foreground">{row.label}</dt>
                      <dd className="min-w-0 break-words text-foreground">{row.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          )}
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}
