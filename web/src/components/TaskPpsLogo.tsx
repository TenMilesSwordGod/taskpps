interface TaskPpsLogoProps {
  size?: number;
  color?: string;
  /**
   * v8 (2026-12 新增): 透传尺寸/布局 class
   * 为什么需要：SidebarMenuButton 内置 `[&_svg]:size-4` 会覆盖 svg 的 width/height 属性，
   * 品牌瓦片需要更大的字形时只能由调用方用提升优先级后的类（如 `size-[18px]!`）显式指定。
   */
  className?: string;
}

/**
 * Taskpps 品牌字标（极简几何 T monogram，内联 SVG，currentColor 跟随主题）
 *
 * 演进（保留历史原因，按 AGENTS.md 叠加说明）：
 * - v2 (2026-12): 默认颜色由写死 #1F1F1F 改为 currentColor，自动跟随父级语义文字色。
 * - v8 (2026-12): 原 viewBox 0 0 800 800 中字形只占约 62%×44%，曾改为按字形外接框裁切。
 * - v9 (2026-12): 用户反馈“icon is ugly too”，重画过一版 DAG 节点图；但 2026-12-17 用户再次明确
 *   “icon just look like ai / design 也不对”，研究 Linear（极简几何字标）、Vercel（纯黑三角）、
 *   Prefect（简洁品牌蓝图标）后确认：节点图/网络图在 18–22px 下容易像 AI 随机生成的科技图标。
 * - v11 (2026-12-17): 改为两段等粗几何笔画构成的 **T 字标**（顶部横杠 + 居中竖杠、圆角 1.5），
 *   无描边、无节点、无渐变；配合品牌蓝/墨色圆角瓦片（由调用点提供）后 16–28px 都清晰可辨，
 *   与 Vercel/Linear 的“字标即品牌”思路一致。接口（size/color/className/role/aria-label）保持不变。
 */
export default function TaskPpsLogo({
  size = 28,
  color = 'currentColor',
  className,
}: TaskPpsLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      style={{ display: 'block' }}
      role="img"
      aria-label="Taskpps"
    >
      {/* 顶部横杠与竖杠组成大写 T：纯几何色块，无描边/节点，避免小尺寸下糊成 AI 风格图案 */}
      <rect x="3.25" y="3" width="17.5" height="5" rx="1.5" fill={color} />
      <rect x="9" y="6.5" width="6" height="14.5" rx="1.5" fill={color} />
    </svg>
  );
}
