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
 * - v12 (2026-12-23): 用户要求参考 pipeline 编排工具后定稿为 **B1 Step**：一条连续管线经两次
 *   90° 转折（左下 → 中 → 右上），对应流水线的阶段推进；已看过的 20 个 pipeline / workflow 工具
 *   官方 mark 里没有同类阶梯路径符号，16–48px 都清楚，也不必用节点圆点（避开用户否掉的“节点图像 AI”）。
 *   笔画 4.8 / 24 与提案里的 A1 Optical T 同重，两端圆头 + 转角圆角；接口保持不变。
 *   备选：A1 Optical T 仍记录在品牌提案板里，需要保留 T 时可换回。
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
      {/* v12 (2026-12-23): 阶梯路径（B1 Step）：单一连续轮廓，两次 90° 转折表示流水线阶段；无节点圆点，避免“AI 节点图”观感 */}
      <path
        d="M5.6 17H12V7H18.4"
        fill="none"
        stroke={color}
        strokeWidth={4.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
