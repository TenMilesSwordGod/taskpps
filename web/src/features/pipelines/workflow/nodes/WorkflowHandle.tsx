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
 * v20 (2026-12-22，用户反馈「N8N 应该不是靠这个圆点代表输入输出吧？」):
 *   核对 n8n 官方连接文档、CanvasHandleMainInput/MainOutput/CanvasHandleDot 源码与官方示意图后确认：
 *   n8n 的输入是左边缘「灰色小矩形（slot）」，输出是右边缘「灰色圆点（dot）」；
 *   两者形状不同，不是左右各一个同款白圆点。因此把视觉形状拆成子元素 .workflow-handle-shape：
 *   Handle 外层保留 16px 透明命中区（便于抓取/拖线，不影响 React Flow 锚点坐标），
 *   输入画 5×12 圆角矩形、输出画 11×11 圆点，填充统一用 --muted-foreground 中性灰。
 * v23 (2026-12-22，用户反馈丑、要求按审美重做)：重新对照 n8n **当前 2.31** 的
 *   CanvasHandleMainInput.vue / CanvasHandleMainOutput.vue 源码与官方 Canvas Groups 截图：
 *   左右两侧实际都渲染 CanvasHandleDot（白底、灰边圆点，输出未连接时旁边再挂一个方形 +），
 *   "输入灰色矩形"是官网 Connect nodes 页的旧版示意。此前 v20 按旧文档做的 5×12 灰矩形，
 *   在 61% 缩放下看起来像灰条，确实是整张图显旧的原因之一。本轮改回当前 n8n 的白圆点，
 *   并保持 12px 屏幕恒定（由 workflow.css 的 --workflow-zoom-compensation 反向缩放）。
 *   输出未连接时的 + 按钮暂不实现，保留工具栏「添加下一步」。
 */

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
  /**
   * v17 (2026-12-21，用户反馈圆点太多太密): 次要端口（如仅在配置了 post 时才有意义的
   * SubPipeline post）默认隐藏，仅节点 hover / focus / 选中 / 拖线时通过 workflow.css 显形；
   * DOM 与锚点仍保留，既减少常驻噪声又不破坏既有连线与连接契约。
   */
  secondary?: boolean;
  /**
   * v17: 彻底不显示但仍保留 DOM 锚点（根 Pipeline 容器是 sr-only 全画布包络，其端口若常显
   * 会在整个画布边界冒出多余圆点；空流水线骨架边仍需要锚点，所以不能删除节点）。
   */
  hidden?: boolean;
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
  secondary = false,
  hidden = false,
  style,
}: WorkflowHandleProps) {
  // v17: 12→10px 收敛视觉重量；端口数量精简后再略降尺寸，避免 1440/1280 下成片白点
  // v20: 外层不再绘制圆点，改为 16px 透明命中区 + 子元素视觉形状（输入矩形 / 输出圆点）
  // v23: 按当前 n8n 2.31 改回左右一致的白底灰边圆点（12px 屏幕恒定），外形由 workflow.css 绘制。
  const invisible = readOnly || hidden;
  const isInput = type === 'target';
  const shapeStyle: CSSProperties = { width: 12, height: 12, borderRadius: '50%' };
  return (
    <Handle
      id={id}
      type={type}
      position={POSITION_MAP[position]}
      isConnectable={!readOnly && !hidden}
      className={`workflow-handle workflow-handle-${isInput ? 'input' : 'output'}${secondary ? ' workflow-handle-secondary' : ''}`}
      data-handle-secondary={secondary ? 'true' : undefined}
      data-handle-hidden={hidden ? 'true' : undefined}
      style={{
        width: 16,
        height: 16,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'transparent',
        border: 'none',
        borderRadius: 0,
        // v21: 卡片在 Handle 之后渲染，若不抬高层级，卡片会盖住命中区中心（hover/拖线落点只剩半圆）；
        // 与 n8n 的 Handle z-index:1 同理，这里放 2 保证端口在卡片之上。
        zIndex: 2,
        ...(invisible ? { opacity: 0, pointerEvents: 'none' } : null),
        ...style,
      }}
    >
      <span
        aria-hidden="true"
        data-handle-shape={isInput ? 'input' : 'output'}
        className="workflow-handle-shape"
        style={shapeStyle}
      />
    </Handle>
  );
}
