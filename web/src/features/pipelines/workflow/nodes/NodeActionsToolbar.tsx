import { NodeToolbar, Position } from '@xyflow/react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useWorkflowActions } from '../WorkflowActionsContext';

interface NodeActionsToolbarProps {
  nodeId: string;
  /** 是否显示「添加下一步」；容器与 Post 节点不具备同容器连线语义，不显示 */
  allowAddNext?: boolean;
}

/**
 * n8n 式节点悬浮操作条（v13 2026-12-21）
 *
 * 为什么用 React Flow 的 NodeToolbar：它按节点坐标自动定位在节点上方、不随画布缩放变形，
 * 正好对应 n8n 节点选中时上方的 Execute/Disable/Delete/More 工具条。
 * 显示时机交给 workflow.css：仅 hover / selected / focus-within 时显示，避免每个节点常驻按钮。
 * 只读模式不渲染（查看画布保持干净）。
 */
export function NodeActionsToolbar({ nodeId, allowAddNext = false }: NodeActionsToolbarProps) {
  const actions = useWorkflowActions();
  if (actions.readOnly) return null;

  const stop = (event: React.MouseEvent) => {
    // 防止点击操作条冒泡触发节点的选中/拖拽
    event.stopPropagation();
  };

  return (
    <NodeToolbar position={Position.Top} offset={14} className="workflow-node-toolbar">
      <div
        role="toolbar"
        aria-label="节点操作"
        className="flex items-center gap-0.5 rounded-full border border-border/70 bg-popover/95 p-1 shadow-[var(--shadow-float)] backdrop-blur-xl"
        onMouseDown={stop}
      >
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="节点属性"
          title="节点属性"
          className="rounded-full text-muted-foreground hover:text-foreground"
          onClick={(event) => {
            stop(event);
            actions.openProperties(nodeId);
          }}
        >
          <Pencil aria-hidden="true" />
        </Button>
        {allowAddNext && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="添加下一步"
            title="添加下一步"
            className="rounded-full text-muted-foreground hover:text-foreground"
            onClick={(event) => {
              stop(event);
              actions.openAddNext(nodeId);
            }}
          >
            <Plus aria-hidden="true" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="删除节点"
          title="删除节点"
          className="rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          onClick={(event) => {
            stop(event);
            actions.deleteNode(nodeId);
          }}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
    </NodeToolbar>
  );
}
