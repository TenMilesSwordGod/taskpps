import { useEffect, useMemo, useState } from 'react';
import { XIcon } from 'lucide-react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { SearchField } from '@/components/app/search-field';
import { TASK_TYPE_META } from './nodeMeta';

/** Add next 可创建的任务类型（与 NodePalette「基础任务」一致的四类原子任务） */
export type AddNextTaskType = 'command' | 'steps' | 'plugin' | 'invoke';

interface AddNextNodeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 来源任务名称，用于说明「在哪个节点之后添加」 */
  sourceLabel?: string;
  onSelect: (taskType: AddNextTaskType) => void;
}

const ADD_NEXT_TYPES: AddNextTaskType[] = ['command', 'steps', 'plugin', 'invoke'];

/**
 * n8n 式「添加下一步」节点选择弹层（v13 2026-12-21，第六轮）
 *
 * 为什么单独做弹层而不是复用左侧 NodePalette：
 * - n8n 的节点右侧 + 点击后会打开一个带搜索的节点选择器，选中即自动连线并放到源节点后；
 * - NodePalette 是「拖拽到任意位置/容器」的入口，二者交互语义不同（拖拽 vs 直接创建+连线）；
 * - 弹层内复用 TASK_TYPE_META 与 SearchField，保持图标、名称、说明与节点面板一致。
 */
export default function AddNextNodeDialog({
  open,
  onOpenChange,
  sourceLabel,
  onSelect,
}: AddNextNodeDialogProps) {
  const [search, setSearch] = useState('');

  // 每次打开都从空搜索开始，避免把上一次的过滤词带进新的选择场景
  useEffect(() => {
    if (open) setSearch('');
  }, [open]);

  const items = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return ADD_NEXT_TYPES.map((type) => ({ type, meta: TASK_TYPE_META[type] })).filter(
      ({ meta }) =>
        !keyword ||
        meta.label.toLowerCase().includes(keyword) ||
        meta.description.toLowerCase().includes(keyword),
    );
  }, [search]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(560px,calc(100vh-120px))] w-[min(460px,calc(100vw-48px))] flex-col gap-0 overflow-hidden rounded-3xl border border-border/70 bg-card/95 p-0 shadow-[var(--shadow-float)] backdrop-blur-xl sm:max-w-[460px] [&_svg.lucide]:stroke-[1.75]"
      >
        <div className="flex shrink-0 items-start gap-2 border-b border-border/60 px-5 py-4 pr-12">
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[17px] font-semibold leading-6 tracking-[-0.02em] text-foreground">
              添加下一步
            </DialogTitle>
            <DialogDescription className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
              {sourceLabel ? `在「${sourceLabel}」之后添加任务` : '选择要添加的任务类型'}
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="关闭添加节点弹层"
              className="rounded-full text-muted-foreground hover:text-foreground"
            >
              <XIcon aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>

        <div className="shrink-0 px-4 pt-3">
          <SearchField
            value={search}
            onValueChange={setSearch}
            placeholder="搜索任务类型…"
            aria-label="搜索任务类型"
            clearLabel="清空搜索"
            className="w-full"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {items.length === 0 ? (
            <p
              role="status"
              className="rounded-xl bg-muted/40 px-3 py-3 text-[13px] leading-5 text-muted-foreground"
            >
              没有匹配「{search}」的任务类型，试试 CMD、步骤、插件或调用。
            </p>
          ) : (
            <div className="flex flex-col">
              {items.map(({ type, meta }) => {
                const Icon = meta.icon;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => onSelect(type)}
                    className="group flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-muted/30">
                      <Icon className={`size-[18px] ${meta.colorClass}`} strokeWidth={1.6} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold leading-5 text-foreground">
                        {meta.label}
                      </span>
                      <span className="block truncate text-xs leading-4 text-muted-foreground">
                        {meta.description}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
