import { createContext, useContext } from 'react';

/**
 * 工作流画布动作上下文（v13 2026-12-21，第六轮 n8n 式画布）
 *
 * 为什么新增：n8n 式节点在 hover/选中时要在节点上方显示悬浮操作条（属性 / 添加下一步 / 删除），
 * 这些动作由 WorkflowEditor 统一持有（setNodes/edges、dirty 标记、父组件同步）；
 * 若塞进 React Flow 的 node.data，就会污染 YAML 数据模型并导致每次渲染 data 引用变化。
 * 用独立 context 只暴露稳定回调，节点组件只负责呈现。
 */
export interface WorkflowActions {
  readOnly: boolean;
  deleteNode: (nodeId: string) => void;
  openProperties: (nodeId: string) => void;
  openAddNext: (nodeId: string) => void;
  /** 2026-12：打开某任务的运行日志（居中弹窗），由父页面提供 */
  openRunLog: (taskName: string) => void;
}

const noop = () => {};

/** 默认值保证节点组件在独立单测/Storybook 中渲染时无需额外包裹 provider */
export const WorkflowActionsCtx = createContext<WorkflowActions>({
  readOnly: false,
  deleteNode: noop,
  openProperties: noop,
  openAddNext: noop,
  openRunLog: noop,
});

export function useWorkflowActions(): WorkflowActions {
  return useContext(WorkflowActionsCtx);
}
