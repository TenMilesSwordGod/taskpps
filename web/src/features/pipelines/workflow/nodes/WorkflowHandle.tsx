import type { CSSProperties } from 'react';
import { Handle, Position } from '@xyflow/react';

/**
 * Handle
 * 为什么用 CSS 变量而不是样式类：index.css 中 `.react-flow__handle` 有未分层规则会覆盖
 * Tailwind utilities 层，内联 CSS 变量既能保证优先级，又随 light/dark 主题切换。
 * v9 (2026-12): 所有端口统一为「纸面填色 + 1.5px 墨线(--edge)」，尺寸 9px；
 *   独立 critique W4 要求画布静态结构色 ≤2 种，旧版 Post 端口的红色边框与红绿节点配色
 *   已在编辑模式造成满屏彩色小圆点；端口语义由位置（顶部 in / 底部 out / 底部 75% post）承载，
 *   只读模式仍保持透明 + 不可连接（作为边锚点必须保留）。
 * v13 (2026-12-21，n8n 式画布): 端口改为 n8n 参考的常显 12px 白底圆点（1.5px 灰边），
 *   左右布局；hover/focus 由 workflow.css 放大并加柔环。尺寸从 9→12 是 n8n 可发现性的关键，
 *   只读透明契约不变（内联 opacity:0 优先级高于 CSS）。
 */
const HANDLE_COLOR = 'var(--edge)';

/** 端口方位字符串 → React Flow Position 枚举（避免每个节点文件重复 import 枚举） */
const POSITION_MAP = {
  top: Position.Top,
  bottom: Position.Bottom,
  left: Position.Left,
  right: Position.Right,
} as const;

interface WorkflowHandleProps {
  id: string;
  type: 'source' | 'target';
  position: keyof typeof POSITION_MAP;
  readOnly?: boolean;
  /** 附加定位样式（如 Post 端口偏移），合并进 Handle 内联样式 */
  style?: CSSProperties;
}

/**
 * 工作流节点端口（v8 2026-12 抽取）
 *
 * 为什么抽取：
 * - 6 个节点组件此前各自重复定义端口尺寸/边框/只读透明逻辑，且颜色硬编码为 slate/red；
 * - 统一封装后端口尺寸与只读语义（保留 Handle 作为边锚点、透明且不可连接）只有一处；
 * - v9 (2026-12): 端口尺寸 8→9、填充改 --card、统一墨线；只读透明契约与 data-handleid 不变。
 * - v13 (2026-12-21): 端口尺寸 9→12（n8n 式常显圆点），并挂 `.workflow-handle` 供画布 CSS 做 hover 放大。
 */
export function WorkflowHandle({
  id,
  type,
  position,
  readOnly = false,
  style,
}: WorkflowHandleProps) {
  return (
    <Handle
      id={id}
      type={type}
      position={POSITION_MAP[position]}
      isConnectable={!readOnly}
      className="workflow-handle"
      style={{
        width: 12,
        height: 12,
        background: 'var(--card)',
        border: `1.5px solid ${HANDLE_COLOR}`,
        borderRadius: '50%',
        ...(readOnly ? { opacity: 0, pointerEvents: 'none' } : null),
        ...style,
      }}
    />
  );
}
