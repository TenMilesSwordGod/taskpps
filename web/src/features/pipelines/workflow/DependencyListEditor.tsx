import { PlusIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { DependencyItem } from './dependencyEditing';

/**
 * 弹窗左/右栏的上下游依赖列表（2026-12-23，用户要求弹窗内可编辑上下游）。
 *
 * 为什么用 DropdownMenu 而不是 Select：可添加候选由同容器节点动态计算，
 * 菜单无需维护“当前选中项”状态；每选一项立即添加，菜单自动关闭，避免 Select
 * 选择后仍显示旧值的受控复位问题。只读/不可编辑节点只渲染展示列表。
 */
interface DependencyListEditorProps {
  items: DependencyItem[];
  addable: DependencyItem[];
  readOnly: boolean;
  empty: string;
  addLabel: string;
  removeLabelPrefix: string;
  hiddenCount?: number;
  onAdd: (nodeId: string) => void;
  onRemove: (nodeId: string) => void;
}

export default function DependencyListEditor({
  items,
  addable,
  readOnly,
  empty,
  addLabel,
  removeLabelPrefix,
  hiddenCount = 0,
  onAdd,
  onRemove,
}: DependencyListEditorProps) {
  return (
    <div className="flex flex-col gap-2">
      {items.length === 0 ? (
        <p className="text-[13px] leading-5 text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {items.map((item) => (
            <li
              key={item.id}
              title={item.label}
              className="flex items-center justify-between gap-1.5 rounded-lg border border-border/60 bg-card px-2.5 py-1.5 text-[13px] leading-5 text-foreground"
            >
              <span className="min-w-0 truncate">{item.label}</span>
              {!readOnly && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`${removeLabelPrefix} ${item.label}`}
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() => onRemove(item.id)}
                >
                  <XIcon aria-hidden="true" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {!readOnly && addable.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full border-dashed text-muted-foreground hover:text-foreground"
            >
              <PlusIcon data-icon="inline-start" aria-hidden="true" />
              {addLabel}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="max-h-64 w-[212px] overflow-y-auto"
          >
            <DropdownMenuGroup>
              {addable.map((item) => (
                <DropdownMenuItem key={item.id} onSelect={() => onAdd(item.id)}>
                  <span className="min-w-0 truncate">{item.label}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {!readOnly && hiddenCount > 0 && (
        <p className="text-[11.5px] leading-4 text-muted-foreground">
          已隐藏 {hiddenCount} 个会形成环的节点
        </p>
      )}
    </div>
  );
}
