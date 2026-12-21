import { type ReactElement } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { renderWithProviders, screen } from '@/test/render';

/**
 * 测试工具：用 ReactFlowProvider 包裹组件，并复用全局 renderWithProviders
 * React Flow 的 Handle/useReactFlow 等组件需要使用 ReactFlowProvider 上下文，
 * 必须在 ReactFlowProvider 上下文中渲染；
 * v8 (2026-12): 迁移后组件依赖 TooltipProvider/Toaster/ThemeProvider 等全局上下文，
 * 因此统一委托给 @/test/render 的 renderWithProviders，避免各测试文件重复拼装 providers。
 *
 * 用于独立测试节点组件（不依赖完整 WorkflowEditor 画布）
 */
export function renderWithProvider(
  ui: ReactElement,
  options?: Parameters<typeof renderWithProviders>[1],
) {
  return renderWithProviders(<ReactFlowProvider>{ui}</ReactFlowProvider>, options);
}

/**
 * 查询右键菜单项（v8 2026-12）
 *
 * 为什么：右键菜单迁移到 Radix DropdownMenu 后会 portal 到 document.body，
 * 且语义为 role=menuitem；统一通过 screen 全局查询，不再依赖手写 div 的 fixed 样式。
 */
export function findContextMenuItem(text: string): HTMLElement | null {
  return screen.queryByRole('menuitem', { name: text });
}

/** 查询全部同名菜单项（用于断言不重复渲染） */
export function findAllContextMenuItems(text: string): HTMLElement[] {
  return screen.queryAllByRole('menuitem', { name: text });
}
