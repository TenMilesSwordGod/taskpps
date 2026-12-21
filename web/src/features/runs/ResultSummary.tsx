import { ClipboardList } from 'lucide-react';
import { StatusBadge } from '@/components/app/status-badge';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { ResultPageResponse, RunStatus } from '@/types';

interface ResultSummaryProps {
  data: ResultPageResponse;
}

const RUN_STATUSES: readonly RunStatus[] = [
  'pending',
  'running',
  'success',
  'failed',
  'cancelled',
  'partial',
];

/**
 * 后端允许返回未知状态（stats.status 原样透传 status_display），
 * 这里先判定是否为已知 RunStatus，未知时回退展示服务端文案，
 * 避免 StatusBadge 查表得到 undefined 导致整块结果页渲染崩溃。
 */
function isRunStatus(value: string): value is RunStatus {
  return (RUN_STATUSES as readonly string[]).includes(value);
}

/** 时间格式化：内嵌渲染时用浏览器本地时区，比服务端预格式化更符合用户预期 */
function formatTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

/**
 * 通过率语义色：有失败用 destructive、有阻塞用 warning、否则 success
 * v2 (2026-12): 迁移到 shadcn/Tailwind v4 后不再引用 nodeTokens 的固定 hex，
 *   统一走语义 token，浅深主题自动适配（旧的深色 hex 在暗色背景上不再合适）。
 */
type RateTone = 'destructive' | 'warning' | 'success';

function rateTone(failCount: number, blockedCount: number): RateTone {
  if (failCount > 0) return 'destructive';
  if (blockedCount > 0) return 'warning';
  return 'success';
}

/**
 * v10 (2026-12-18，Apple × Vercel/Linear): 通过率不再用整块绿色大数字/亮绿进度条抢注意力；
 * 主读数回归前景色（失败才用 destructive），通过分布条用前景色而非绿色，其余语义仅做小面积补充。
 * 保留 RATE_TEXT_CLASS.destructive 供测试断言与失败状态识别。
 */
const RATE_TEXT_CLASS: Record<RateTone, string> = {
  destructive: 'text-destructive',
  warning: 'text-warning',
  success: 'text-foreground',
};


/**
 * 默认结果页摘要（原生 React 渲染）
 *
 * 设计决策：不再把后端生成的手写 HTML 整段注入页面，避免外部样式污染应用，
 * 同时复用应用设计 token（发丝边框、等宽技术文本、状态色）保持视觉一致。
 * 插件产物仍由 ResultViewer 以消毒后的 HTML/MD 形式渲染。
 *
 * v2 (2026-09, 参考 ui-ux-pro-max):
 * - 可访问性：状态数字/进度条改用高对比色，标签色从 slate-400 提到 slate-500
 * - 数据可视化：进度条补 role=img + aria-label + 分段 tooltip，避免仅靠颜色传达
 * - 空状态：无任务时给出说明文案，而不是一排 0
 *
 * v3 (2026-09, 用户反馈“太空旷”):
 * - 去掉内层卡片与 mx-auto 限宽，铺满已有的面板边框，避免卡片套卡片
 * - 指标从 4 个居中大格改为内联「值 + 标签」，时间从独立页脚上移到标题行
 * - 行高与内边距收紧（py-2.5 / py-3），整体高度约减半，信息密度对齐仪表盘
 *
 * v4 (2026-12, shadcn 迁移):
 * - 旧状态标签组件 -> StatusBadge；slate/gray 固定色全部替换为 border/foreground/muted/success/warning/destructive 语义 token；
 * - 数字保留 font-mono + tabular-nums，进度条分段颜色从内联 hex 改为语义 class，
 *   这样导入 nodeTokens 的耦合也一并移除（该文件归属流水线工作流域，避免跨域依赖）。
 */
export default function ResultSummary({ data }: ResultSummaryProps) {
  const s = data.stats;
  const total = Math.max(s.total_count, 0);
  const passPct = total > 0 ? (s.pass_count / total) * 100 : 0;
  const otherCount = Math.max(total - s.pass_count - s.fail_count - s.blocked_count, 0);
  const tone = rateTone(s.fail_count, s.blocked_count);
  const accentTextClass = RATE_TEXT_CLASS[tone];

  const segments = [
    { key: 'pass', label: '通过', value: s.pass_count, className: 'bg-foreground' },
    { key: 'fail', label: '失败', value: s.fail_count, className: 'bg-destructive' },
    { key: 'block', label: '阻塞', value: s.blocked_count, className: 'bg-warning' },
    { key: 'other', label: '其他', value: otherCount, className: 'bg-muted-foreground/50' },
  ];
  const metrics = [
    { key: 'pass', label: '通过', value: s.pass_count, className: 'text-foreground' },
    { key: 'fail', label: '失败', value: s.fail_count, className: 'text-destructive' },
    { key: 'block', label: '阻塞', value: s.blocked_count, className: 'text-warning' },
    { key: 'total', label: '总计', value: s.total_count, className: 'text-foreground' },
  ];
  const barLabel = `任务分布：通过 ${s.pass_count}，失败 ${s.fail_count}，阻塞 ${s.blocked_count}，总计 ${s.total_count}`;

  return (
    <div className="border-b border-border">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {/* v10: 去掉左侧彩色竖条，标题/状态用字体层级与状态点表达 */}
          <span className="truncate font-mono text-sm font-medium text-foreground">
            {data.pipeline_name}
          </span>
          {isRunStatus(data.status) ? (
            <StatusBadge status={data.status} />
          ) : (
            <Badge variant="outline">{s.status_display || data.status}</Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>
            <span className="text-muted-foreground">耗时</span>{' '}
            <span className="tabular-nums text-foreground">{s.duration || '-'}</span>
          </span>
          <span>
            <span className="text-muted-foreground">开始</span>{' '}
            <span className="tabular-nums text-foreground">{formatTime(s.started_at)}</span>
          </span>
          <span>
            <span className="text-muted-foreground">结束</span>{' '}
            <span className="tabular-nums text-foreground">{formatTime(s.finished_at)}</span>
          </span>
        </div>
      </div>

      {total === 0 ? (
        <div className="flex items-center justify-center gap-2 border-t border-border px-4 py-8 text-sm text-muted-foreground">
          <ClipboardList strokeWidth={1.75} aria-hidden="true" className="size-4 text-muted-foreground/60" />
          本次运行没有任务记录
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border px-4 py-3">
            <div className="flex items-baseline gap-1.5">
              <span
                className={cn(
                  'font-mono text-[28px] font-semibold leading-none tracking-[-0.025em] tabular-nums',
                  accentTextClass,
                )}
              >
                {passPct.toFixed(1)}%
              </span>
              <span className="text-[12.5px] text-muted-foreground">通过率</span>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
              {metrics.map((item) => (
                <span key={item.key} className="inline-flex items-baseline gap-1.5">
                  <span
                    className={cn(
                      'font-mono text-[15px] font-medium tabular-nums',
                      item.className,
                    )}
                  >
                    {item.value}
                  </span>
                  <span className="text-[12.5px] text-muted-foreground">{item.label}</span>
                </span>
              ))}
            </div>
          </div>

          <div className="px-4 pb-3">
            <div
              role="img"
              aria-label={barLabel}
              className="flex h-1 w-full overflow-hidden rounded-full bg-muted"
            >
              {segments.map((seg) =>
                seg.value > 0 ? (
                  <span
                    key={seg.key}
                    title={`${seg.label} ${seg.value}`}
                    className={cn('h-full', seg.className)}
                    style={{ width: `${(seg.value / total) * 100}%` }}
                  />
                ) : null,
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
