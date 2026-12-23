import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import { ArrowRight, History, RefreshCw } from 'lucide-react';
import { usePipelines } from '@/api/pipelines';
import { useRuns } from '@/api/runs';
import { useProjects } from '@/api/projects';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { EmptyState } from '@/components/app/empty-state';
import { ErrorState } from '@/components/app/error-state';
import { MetricCard } from '@/components/app/metric-card';
import { PageHeader } from '@/components/app/page-header';
import { SegmentedControl } from '@/components/app/segmented-control';
import { StatusBadge } from '@/components/app/status-badge';
import PipelineProgressPopover from '@/components/PipelineProgressPopover';
import { OverviewPanel } from '@/features/dashboard/components/OverviewPanel';
import TrendLineChart from '@/features/dashboard/components/TrendLineChart';
import type { RunStatus } from '@/types';
import { cn } from '@/lib/utils';

/**
 * 仪表盘页（v3 2026-12 迁移）
 *
 * 为什么这样迁移：
 * - 旧实现基于 AntD Row/Col/Card/Statistic/Table/Tag/Select/Segmented/Alert；
 *   迁移后统一用 shadcn Card/Select/ToggleGroup/Skeleton + 业务层 DataTable/ErrorState/StatusBadge，
 *   视觉与主题继承 index.css 的语义 token，深浅主题自动适配；
 * - 所有业务计算（统计口径、日期聚合、单次运行成功率、项目过滤、趋势图点击跳转）保持不变，
 *   避免迁移引入指标口径回归；
 * - 统计卡加载中仍渲染 Skeleton 而不是 0，保留 issue #217 的防跳变设计；
 * - 图表继续使用自定义 SVG，颜色改由 TrendLineChart 内部语义 token 决定，文案/背景走 popover token。
 *
 * v4 (2026-12 视觉重设计，桌面 1440×900 运维总览)：
 * - 页面身份：新增 PageHeader（标题 / 一句说明 / 刷新操作），不再让页面一上来就是四张卡片；
 * - 统计区：把 2×2 孤立卡片合并为一条“摘要条”（单表面 + 发丝分隔线），每格除数字外
 *   给出由真实数据推导的一行上下文（注册项目数、今日成功/失败、运行中状态、失败占比），
 *   数值用 tabular-nums 大字，状态色只在计数 > 0 时点亮，避免“0 也红/蓝”的模板感；
 * - 趋势区：全宽卡片承载 0–100% 网格与刻度的可读趋势图（见 TrendLineChart v4），
 *   标题下直接说明当前序列口径与可执行动作（点击数据点查看详情）；
 * - 最近运行：固定列宽 + 数字/时间右对齐 + 等宽运行名/耗时 + 更清楚的表头/操作层级；
 * - 保留全部 data-testid / data-stat / 文案与跳转行为，e2e 与测试语义不变。
 * v4.1 (2026-12 截图迭代): 收紧趋势卡高度让 1440×900 首屏看到 4 行最近运行；
 * TrendLineChart 坐标刻度字号提到 11px，改善 1440 桌面可读性。
 *
 * v4.2 (2026-12，按独立 critic docs/review/round2-critique.md §2/§3.2 回执迭代)：
 * - D1：刷新降为 32px 图标按钮（带 Tooltip + aria-label），与 h1 同处页头；
 * - D2/D6：内容内边距统一 24px、区块间距 16px；摘要条 110px（≤112），数字 32px；
 *   趋势卡约 187px（水平单行标题 + 140px 绘图区），统计+趋势 ≈297px ≤300；
 *   首屏完整露出 8 行最近运行台账（行高 41px，≥40 且 ≤44）；
 * - D3：趋势图改线性折线、去长入场动画、0/50/100% 刻度 + 5 条网格、近十五次 x 轴用
 *   「第 N 次」序号、失败/0 点常驻可辨；「近日/近十五次」选中态用墨色实心（明暗均 ≥3:1 区分）；
 * - D4：最近运行改为台账 —— 项目去掉胶囊改为弱化文字、只保留 1 个状态徽章、时间/耗时用
 *   mono 12px 右对齐、失败行 ≤5% destructive 底 + 左侧 3px destructive 标记；静置卡片取消投影；
 * - D5：本页不使用高饱和强调色填充块（强调色只用于链接/图表线/焦点），状态色只表达状态。
 * v4.3 (2026-12，按 docs/review/references.md + Vercel/Linear 真实截图收尾):
 * - 去药丸化：项目=弱化文字，状态=语义色小点 + 12px 墨色文字（覆盖胶囊底），运行 ID=mono 13px 墨蓝链接；
 * - 统计条压到 ~96px（单面板 + 发丝竖线，30px 等宽数字）；
 * - 趋势图面积填充再压淡（0.08 → 0），保留线性折线与细网格；切换选中态为墨色/纸白反相；
 * - 最近运行面板条数与「查看全部」收进同容器页脚（Vercel/GitHub Actions 台账模式）。
 * v4.4 (2026-12，用户“内敛、成熟、恰到好处”减法):
 * - 趋势图标题旁只留口径说明，删掉重复提示文案；
 * - 视图切换改为中性分段控件（发丝槽 + 浅底/白面选中 + 深字），不再用墨色/蓝色实心大色块；
 * - 运行中副文案收敛为「暂无运行中任务」；图表面积填充再压淡到 0.05 → 0。
 *
 * v8 (2026-12，第三轮「shadcn 官方 UI 重构」，用户否定 v7 自创克制扁平风):
 * - 页面结构回到官方 dashboard-01 blocks 语言：PageHeader + 4 张官方 Card 统计卡
 *   （SectionCards 的 primary/5→card 细渐变、CardHeader/CardAction Badge/CardFooter 真实说明）+
 *   官方 Chart 趋势 Card + 官方 Card+Table 最近运行；
 * - 保留 v4.x 验证过的全部业务口径、data-testid/data-stat/stat-value/stat-skeleton 契约、
 *   加载/空态/错误态与跳转行为，只替换“壳”不换“数”；
 * - 刷新按钮改回可见文字的官方 outline Button（仍 aria-label=刷新），不再用自创 32px 图标钮；
 * - 趋势图与最近运行表头用 h2/heading 语义保留原有分区可访问性；
 * - 去掉 v7 的摘要条发丝分隔、去掉“状态小点去药丸化”的自创设计，状态回到官方 Badge；
 *   失败行仍保留语义浅底 + 左侧标记（可达性不靠颜色单通道）。
 */

/**
 * v10 (2026-12-18，第五轮「Apple × Vercel/Linear 去 AI 感重设计」)：
 * 用户指出 v9 “说是会，还是非常 AI”，要求参考 Apple 的设计风格做 Vercel/Linear 这样的产品样式。
 * 为什么这轮不是换色而是重排信息架构：
 * - v9 的“四张带图标的 KPI 卡 + 两个侧卡 + 彩色堆叠条 + 六列表格”就是典型 AI 后台模板；
 *   Apple 的排版权重是留白、大标题、黑白主操作、胶囊分段控件与少量文字层级；Linear 强调“结构若隐若现”。
 * - 本页改为：安静的分组指标面板（4 列 hairline 分隔，无图标/彩色瓦片/胶囊徽章）→
 *   左 2/3 单色运行走势 + 右 1/3 合并的一张「项目概览 / 状态分布」卡 →
 *   一张 5 列最近运行表（项目作为流水线副行，失败行仅极淡红底 + 2px 左条）；
 * - 页面根使用 p-8 / gap-8（1280 下不横向溢出），页头沿用共享 PageHeader（32px 紧字距标题），
 *   右上仅保留一个小号 ghost 刷新按钮；查询、统计口径、项目筛选、趋势切换、tooltip/键盘跳转、
 *   最近运行 8 条/真实数据与全部 data-testid/data-stat/stat-value/stat-skeleton/e2e 契约保持。
 * - 颜色：唯一主操作为黑白（v10 tokens），蓝色只做链接/焦点；状态色只出现在 7px 状态点与失败数字，
 *   不再有蓝色图标底、彩色胶囊墙、堆叠彩虹条或亮蓝运行名。
 */

/** 计算耗时（基于服务端返回的 duration_ms） */
/* 注意(2026-07): Bug #47 修复 — 从中文长格式改为简短 h/m/s 格式（与 RunListPage 保持一致），
   避免 "15时30分0秒" 这类长字符串在 90px 列宽内换行。同时增加 ellipsis 兜底。 */
function formatDuration(durationMs: number | null): string {
  if (durationMs == null || durationMs < 0) return '-';
  const totalSec = Math.floor(durationMs / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

/**
 * 运行状态配色（v2: 统一引用 nodeTokens STATUS_COLOR，移除本地硬编码）
 * v3 (2026-12): 迁移到语义 token 变量 — 不再引入 AntD 时代的 hex 色值，
 * TrendLineChart tooltip 中直接以内联 color 使用，深浅主题随 :root/.dark 切换。
 * v10: 仅用于 tooltip 的状态点/语义色，不再用于整行背景或大面积色块。
 */
function runStatusColor(status: RunStatus): string {
  if (status === 'running') return 'var(--info)';
  if (status === 'success') return 'var(--success)';
  if (status === 'failed') return 'var(--destructive)';
  if (status === 'partial') return 'var(--warning)';
  if (status === 'pending') return 'var(--muted-foreground)';
  return 'var(--muted-foreground)'; // cancelled 及未知状态用弱文本色
}

/**
 * 单次运行的任务成功率（%）
 * 成功率 = success / (总任务数 - skipped)，分母为 0 时返回 0
 */
function taskSuccessRatePct(summary: Record<string, number> | undefined | null): number {
  if (!summary) return 0;
  const total = Object.values(summary).reduce((a, b) => a + b, 0);
  const skipped = summary.skipped ?? 0;
  const denom = total - skipped;
  if (denom <= 0) return 0;
  return Math.round(((summary.success ?? 0) / denom) * 100);
}

const TREND_DAYS = 14;
const RECENT_RUNS_COUNT = 15;
/**
 * 最近运行卡片展示条数（v8 2026-12）
 * 为什么从 10 改为 8：官方 Card+Table 的头部/页脚占用更多垂直空间，
 * 8 行既能在 1440×900 首屏保持完整可读的台账，又能让卡片不再无限向下滚动。
 * v10 (2026-12-18): 行仍为 8 条；列从 6 列收敛到 5 列（项目并入流水线副行），行高 48–52px，
 * Apple/Linear 的阅读节奏比塞更多行更重要，完整数据由「查看全部」进入运行历史。
 */
const RECENT_RUNS_LIMIT = 8;

type TrendView = 'daily' | 'recent';

/**
 * 运行状态对应的行背景（v3: 语义 token 透明叠加，替代旧 rgba 硬编码）
 * v4.2 (2026-12): 按 critic D4 —— 失败行 ≤5% destructive 底 + 左侧 3px destructive 标记
 * （用首列 inset box-shadow 实现，不改变单元格宽度/行高；hover 时背景让位给行 hover，标记保留）；
 * 运行中行同理用 2px info 标记，状态不再只靠整行底色。
 * v8 (2026-12): 保留该语义标记（达到“失败行可辨”且不只靠颜色），hover 态改用官方 TableRow 的
 * muted/50 语言上的语义浅底，避免旧版自创的整行重底色。
 * v10 (2026-12-18): 进一步收敛——只有失败行保留 ≤2.5% 的极淡 destructive 底 + 2px 左条；
 * 运行中行不再上色，交给 7px 状态点 + 文本；色块退后，内容优先。
 * v10.1 (2026-12-18，Impeccable side-tab)：去掉首列 inset 2px 左侧色条（AI 仪表盘常见的侧边条）；
 * 失败只用极淡行底 + 红色点/文字双通道表达，减少装饰性条纹。
 */
function rowToneClass(status: RunStatus): string | undefined {
  if (status === 'failed') {
    return 'bg-destructive/[0.025] hover:bg-destructive/[0.04]';
  }
  return undefined;
}

/** 表头统一样式（Apple/Linear 的安静表头：40px 高、12px muted、无灰底） */
const TABLE_HEAD_CLASS = 'h-10 px-6 text-xs font-medium text-muted-foreground';

/**
 * 表格列宽（table-fixed 下百分比合计 100%，1440/1280 均不出现横向滚动）
 * v10 (2026-12-18): 5 列 —— 运行名 / 流水线（项目为 muted 副行） / 状态 / 开始时间 / 耗时；
 * 去掉独立「项目」列后，流水线列可容纳更长的真实名称而不拥挤。
 */
const COLUMN_WIDTHS = {
  name: 'w-[23%]',
  pipeline: 'w-[32%]',
  status: 'w-[15%]',
  startedAt: 'w-[17%]',
  duration: 'w-[13%]',
} as const;

export default function DashboardPage() {
  const navigate = useNavigate();
  const {
    data: pipelinesData,
    isLoading: pipelinesLoading,
    error: pipelinesError,
    refetch: refetchPipelines,
  } = usePipelines();
  const {
    data: runsData,
    isLoading: runsLoading,
    error: runsError,
    refetch: refetchRuns,
  } = useRuns({ limit: 500 });
  const {
    data: projectsData,
    isLoading: projectsLoading,
    error: projectsError,
    refetch: refetchProjects,
  } = useProjects();

  // v2 (2026-09, issue #217): 三种查询的加载/失败聚合，供统计卡骨架与错误提示使用
  const isLoading = pipelinesLoading || runsLoading || projectsLoading;
  const loadError = pipelinesError || runsError || projectsError;
  const refetchAll = () => {
    refetchPipelines();
    refetchRuns();
    refetchProjects();
  };

  const pipelines = useMemo(() => pipelinesData?.items ?? [], [pipelinesData]);
  const runs = useMemo(() => runsData?.items ?? [], [runsData]);
  const projects = projectsData ?? [];

  const [selectedProject, setSelectedProject] = useState<string>('all');
  const [trendView, setTrendView] = useState<TrendView>('recent');

  // 统计数据（口径与迁移前一致，仅补充说明行；v4 2026-12）
  const pipelineCount = pipelines.length;
  const todayRunItems = runs.filter((r) => dayjs(r.created_at).isSame(dayjs(), 'day'));
  const todayRuns = todayRunItems.length;
  const todaySuccess = todayRunItems.filter((r) => r.status === 'success').length;
  const todayFailed = todayRunItems.filter((r) => r.status === 'failed').length;
  const runningCount = runs.filter((r) => r.status === 'running').length;
  const failedCount = runs.filter((r) => r.status === 'failed').length;

  // 指标说明行：全部来自真实数据，让每个大数字都能被解释，而不是孤立指标
  const projectCount = projects.length;
  const pipelineHint = projectCount > 0 ? `已注册 ${projectCount} 个项目` : '尚未注册项目';
  const todayHint =
    todayRuns > 0 ? `成功 ${todaySuccess} · 失败 ${todayFailed}` : '今日暂无运行记录';
  const runningHint = runningCount > 0 ? '正在执行中的运行' : '暂无运行中任务';
  const failedShare = runs.length > 0 ? Math.round((failedCount / runs.length) * 100) : 0;
  const failedHint = failedCount > 0 ? `失败 ${failedShare}%` : '暂无失败运行';

  // 最近运行（v8: 最多 8 行，见 RECENT_RUNS_LIMIT 注释）
  const recentRuns = runs.slice(0, RECENT_RUNS_LIMIT);

  // 按天聚合的任务成功率（支持按项目过滤）：每日内所有运行的 pass 任务 / 总任务（剔除 skipped）
  // v14 (2026-12): 改为 useMemo 且仅在「近日」视图计算 —— 旧实现在每次渲染（含切到「近十五次」、
  // 项目筛选、刷新数据）都对最多 500 条运行做 14 天 dayjs 比较，而「近十五次」视图根本用不到它。
  const trend = useMemo(() => {
    if (trendView !== 'daily') return [];
    const days = Array.from({ length: TREND_DAYS }, (_, i) =>
      dayjs().startOf('day').subtract(TREND_DAYS - 1 - i, 'day'),
    );
    const pass = new Array(TREND_DAYS).fill(0);
    const denom = new Array(TREND_DAYS).fill(0);
    // 收集每天出现的运行名（去重），供 tooltip 显示
    const dayNames: string[][] = Array.from({ length: TREND_DAYS }, () => []);
    for (const r of runs) {
      const d = dayjs(r.created_at).startOf('day');
      const idx = days.findIndex((day) => day.isSame(d, 'day'));
      if (idx < 0) continue;
      if (selectedProject !== 'all' && (r.project_id || '') !== selectedProject) continue;
      const total = Object.values(r.task_summary ?? {}).reduce((a, b) => a + b, 0);
      const skipped = r.task_summary?.skipped ?? 0;
      pass[idx] += r.task_summary?.success ?? 0;
      denom[idx] += Math.max(0, total - skipped);
      dayNames[idx].push(r.display_name || r.pipeline_name || r.id.slice(0, 8));
    }
    return days.map((day, i) => {
      const names = dayNames[i];
      const count = names.length;
      // 取前 3 个不重复名字，加「…」缩略
      let detail: string | undefined;
      if (count > 0) {
        const uniq = [...new Set(names)];
        detail = `共 ${count} 次${uniq.length > 0 ? '：' + uniq.slice(0, 3).join('、') : ''}${uniq.length > 3 ? '…' : ''}`;
      }
      return {
        label: day.format('MM-DD'),
        value: denom[i] > 0 ? Math.round((pass[i] / denom[i]) * 100) : 0,
        detail,
      };
    });
  }, [runs, selectedProject, trendView]);

  // 最近 N 次运行（按时间正序，左→右为从早到晚），纵坐标为单次运行的任务成功率，
  // 每点附带运行状态/时间，供 tooltip 展示“跑的情况”
  const recentTrend = useMemo(() => {
    const filtered = runs.filter(
      (r) => selectedProject === 'all' || (r.project_id || '') === selectedProject,
    );
    // v4.2 (2026-12): 依据 critic D3，近十五次 x 轴标「第 N 次」次序（1=窗口内最早，N=最新），
    // 运行名/真实时间仍放在 tooltip 的 label/time 中，轴不再被长运行名挤占。
    const windowRuns = filtered.slice(0, RECENT_RUNS_COUNT);
    return windowRuns
      .map((r, i) => ({
        label: r.display_name || r.pipeline_name || r.id,
        axisLabel: `第 ${windowRuns.length - i} 次`,
        value: taskSuccessRatePct(r.task_summary),
        status: r.status,
        statusColor: runStatusColor(r.status),
        time: r.started_at
          ? dayjs(r.started_at).format('MM-DD HH:mm')
          : dayjs(r.created_at).format('MM-DD HH:mm'),
        id: r.id,
      }))
      .reverse();
  }, [runs, selectedProject]);

  const trendData = trendView === 'daily' ? trend : recentTrend;
  const trendUnitShort = '%';

  /**
   * 趋势卡副标题的真实统计（v8 2026-12）
   * 为什么单独聚合：视图里的每个点是一次运行/一天的百分比，直接求平均会失真；
   * 这里按当前筛选与当前视图窗口聚合任务数（success / (total - skipped)），
   * 得到“近 N 次运行 · 任务成功率 x%”这类可核对的事实，而不是装饰性趋势文案。
   */
  const trendSummary = useMemo(() => {
    const filtered = runs.filter(
      (r) => selectedProject === 'all' || (r.project_id || '') === selectedProject,
    );
    const today = dayjs().startOf('day');
    const windowStart = today.subtract(TREND_DAYS - 1, 'day');
    const scoped =
      trendView === 'recent'
        ? filtered.slice(0, RECENT_RUNS_COUNT)
        : filtered.filter((r) => {
            const day = dayjs(r.created_at).startOf('day');
            return !day.isBefore(windowStart) && !day.isAfter(today);
          });
    let pass = 0;
    let denom = 0;
    for (const r of scoped) {
      const total = Object.values(r.task_summary ?? {}).reduce((a, b) => a + b, 0);
      const skipped = r.task_summary?.skipped ?? 0;
      pass += r.task_summary?.success ?? 0;
      denom += Math.max(0, total - skipped);
    }
    return {
      count: scoped.length,
      rate: denom > 0 ? Math.round((pass / denom) * 100) : null,
    };
  }, [runs, selectedProject, trendView]);

  const trendSummaryText =
    trendView === 'recent'
      ? trendSummary.count === 0
        ? `近 ${RECENT_RUNS_COUNT} 次运行 · 暂无运行`
        : trendSummary.rate == null
          ? `近 ${trendSummary.count} 次运行 · 暂无任务数据`
          : `近 ${trendSummary.count} 次运行 · 任务成功率 ${trendSummary.rate}%`
      : trendSummary.count === 0
        ? `近 ${TREND_DAYS} 天 · 暂无运行`
        : trendSummary.rate == null
          ? `近 ${TREND_DAYS} 天 · 暂无任务数据`
          : `近 ${TREND_DAYS} 天 · 任务成功率 ${trendSummary.rate}%`;

  const projectOptions = [
    { value: 'all', label: '全部项目' },
    ...projects.map((p) => ({ value: p.id, label: p.name })),
  ];

  /**
   * v11 (2026-12): 右侧运行状态分布与项目概览的筛选范围
   * 为什么在页面层计算筛选范围：
   * - 项目概览点击与趋势卡 Select 共用 selectedProject；状态分布必须和趋势图对同一范围说话，
   *   否则用户点选「支付服务」后看到走势只有该项目、状态却是全站 24 条，会误读成数据错误；
   * - scopeLabel 从真实项目列表取名，项目未知时才回退「当前项目」，不编造项目名。
   * v10: 两段合并到 OverviewPanel 一张卡里，仍共享同一 scopedRuns/scopeLabel。
   */
  const scopedRuns = useMemo(
    () =>
      selectedProject === 'all'
        ? runs
        : runs.filter((run) => (run.project_id || '') === selectedProject),
    [runs, selectedProject],
  );
  const projectScopeLabel =
    selectedProject === 'all'
      ? '全部项目'
      : (projects.find((project) => project.id === selectedProject)?.name ?? '当前项目');

  return (
    <div className="flex h-full min-h-0 flex-col gap-6 overflow-y-auto bg-background px-8 py-6">
      {/* v10: 页头沿用共享 PageHeader（32px/600 紧字距 + 15px 说明），右上只保留一个小号 ghost 刷新按钮 */}
      <PageHeader
        className="shrink-0"
        title="仪表盘"
        description="总览流水线健康度、任务成功率走势与最近运行记录。"
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={refetchAll}
            disabled={isLoading}
            aria-label="刷新"
            aria-busy={isLoading}
            className="-mr-2 text-muted-foreground hover:text-foreground"
          >
            <RefreshCw
              data-icon="inline-start"
              aria-hidden="true"
              className={cn(isLoading && 'animate-spin')}
            />
            刷新
          </Button>
        }
      />
      {loadError && (
        <ErrorState
          className="shrink-0"
          title="看板数据加载失败"
          description={loadError instanceof Error ? loadError.message : '请稍后重试'}
          onRetry={refetchAll}
        />
      )}

      {/* v10: 单个安静的分组面板，4 个指标列由 hairline 竖线分隔；不再有 4 张带边框/图标瓦片的 KPI 卡，
          也去掉胶囊 Badge 墙（只保留右侧小号 muted 真实上下文）。MetricCard 已由 Lead 改为无图标版本；
          本页保留 data-testid/data-stat/stat-value/stat-skeleton/summary-strip 契约与全部真实统计口径。 */}
      <Card
        role="region"
        aria-label="关键指标"
        data-testid="summary-strip"
        className="shrink-0 gap-0 overflow-hidden py-0"
      >
        <CardContent className="grid grid-cols-4 divide-x divide-border/70 p-0">
          <MetricCard
            label="流水线总数"
            value={<span data-testid="stat-value">{pipelineCount}</span>}
            loading={isLoading}
            data-testid="stat-card"
            data-stat="流水线总数"
            className="px-6 py-3.5"
            hint={isLoading ? <Skeleton className="h-3.5 w-24" /> : pipelineHint}
            detail={isLoading ? <Skeleton className="h-3 w-32" /> : '来自已注册的项目目录'}
          />
          <MetricCard
            label="今日运行"
            value={<span data-testid="stat-value">{todayRuns}</span>}
            loading={isLoading}
            data-testid="stat-card"
            data-stat="今日运行"
            className="px-6 py-3.5"
            hint={isLoading ? <Skeleton className="h-3.5 w-24" /> : todayHint}
            detail={isLoading ? <Skeleton className="h-3 w-36" /> : '按本地日期统计运行创建数'}
          />
          <MetricCard
            label="运行中"
            value={<span data-testid="stat-value">{runningCount}</span>}
            loading={isLoading}
            data-testid="stat-card"
            data-stat="运行中"
            className="px-6 py-3.5"
            hint={isLoading ? <Skeleton className="h-3.5 w-24" /> : runningHint}
            detail={
              isLoading ? (
                <Skeleton className="h-3 w-32" />
              ) : runs.length > 0 ? (
                `基于最近 ${runs.length} 条运行`
              ) : (
                '暂无可统计的运行'
              )
            }
          />
          <MetricCard
            label="失败"
            value={<span data-testid="stat-value">{failedCount}</span>}
            // 只有失败数字本身使用语义红色（仅数字，不铺整块红底/红胶囊）；0 失败保持中性
            tone={failedCount > 0 ? 'destructive' : 'default'}
            loading={isLoading}
            data-testid="stat-card"
            data-stat="失败"
            className="px-6 py-3.5"
            hint={isLoading ? <Skeleton className="h-3.5 w-24" /> : failedHint}
            detail={
              isLoading ? (
                <Skeleton className="h-3 w-36" />
              ) : runs.length > 0 ? (
                `最近 ${runs.length} 条运行中 ${failedCount} 条失败`
              ) : (
                '暂无可统计的运行'
              )
            }
          />
        </CardContent>
      </Card>

      {/* v10: 中部保持 2/3 + 1/3 的信息架构，但视觉减法：
          左：单张走势卡（monochrome 细线 + 极浅面积 + 胶囊分段/填充 Select），高度约 320px；
          右：合并的一张安静 Card（项目概览 + hairline + 状态分布），去掉堆叠彩虹条与第二张侧卡。 */}
      <div className="grid shrink-0 grid-cols-1 items-stretch gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card
          role="region"
          aria-labelledby="dashboard-trend-title"
          className="flex h-full min-h-0 flex-col gap-0 py-0"
        >
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 px-6 pt-4 pb-1.5">
            <div className="flex min-w-0 flex-col gap-1">
              <CardTitle
                id="dashboard-trend-title"
                role="heading"
                aria-level={2}
              >
                运行走势
              </CardTitle>
              <CardDescription className="tabular-nums">
                {/* v8 行为保留：加载中不展示“暂无运行”这种与事实不符的副标题，用骨架占位 */}
                {isLoading ? <Skeleton className="h-4 w-44" /> : trendSummaryText}
              </CardDescription>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
              <SegmentedControl
                options={[
                  { value: 'daily', label: '近日' },
                  { value: 'recent', label: '近十五次' },
                ]}
                value={trendView}
                onValueChange={(value) => setTrendView(value as TrendView)}
                aria-label="趋势视图切换"
              />
              <Select value={selectedProject} onValueChange={setSelectedProject}>
                <SelectTrigger
                  size="sm"
                  className="w-[132px] rounded-full"
                  aria-label="按项目筛选"
                >
                  <SelectValue placeholder="全部项目" />
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectGroup>
                    {projectOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col px-2 pb-2">
            <TrendLineChart
              data={trendData}
              height={200}
              unit={trendUnitShort}
              loading={isLoading}
              onPointClick={(id) => navigate(`/runs/${id}`)}
            />
          </CardContent>
        </Card>

        <OverviewPanel
          className="h-full"
          projects={projects}
          pipelines={pipelines}
          runs={runs}
          scopedRuns={scopedRuns}
          scopeLabel={projectScopeLabel}
          loading={isLoading}
          selectedProject={selectedProject}
          onSelectProject={setSelectedProject}
        />
      </div>

      {/* v10: 最近运行 Card 保留官方 Card + Table 语义与 table-fixed 列宽；收敛为 5 列，
          项目进入流水线副行；行高 48–52px、失败行极淡红底 + 2px 左条；
          运行名用前景色 + hover 下划线（不再是 v9 的亮蓝链接），页脚/空态/骨架/跳转保留。 */}
      <Card
        role="region"
        aria-labelledby="dashboard-recent-runs-title"
        className="shrink-0 gap-0 overflow-hidden py-0"
      >
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 px-6 pt-4 pb-1.5">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <CardTitle
              id="dashboard-recent-runs-title"
              role="heading"
              aria-level={2}
            >
              最近运行
            </CardTitle>
            <CardDescription>按创建时间倒序</CardDescription>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="-mr-2 text-muted-foreground hover:text-foreground"
            onClick={() => navigate('/runs')}
          >
            查看全部
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Button>
        </CardHeader>
        <CardContent className="px-0">
          <Table className="table-fixed" aria-label="最近运行">
            <TableHeader>
              <TableRow className="border-border/70 hover:bg-transparent">
                <TableHead className={cn(COLUMN_WIDTHS.name, TABLE_HEAD_CLASS)}>运行名</TableHead>
                <TableHead className={cn(COLUMN_WIDTHS.pipeline, TABLE_HEAD_CLASS)}>流水线</TableHead>
                <TableHead className={cn(COLUMN_WIDTHS.status, TABLE_HEAD_CLASS)}>状态</TableHead>
                <TableHead className={cn(COLUMN_WIDTHS.startedAt, TABLE_HEAD_CLASS, 'text-right')}>
                  开始时间
                </TableHead>
                <TableHead className={cn(COLUMN_WIDTHS.duration, TABLE_HEAD_CLASS, 'text-right')}>
                  耗时
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runsLoading ? (
                Array.from({ length: 8 }).map((_, rowIndex) => (
                  <TableRow key={`recent-skeleton-${rowIndex}`} className="border-border/70">
                    {Object.values(COLUMN_WIDTHS).map((width, colIndex) => (
                      <TableCell key={colIndex} className={cn(width, 'px-6 py-2.5')}>
                        <Skeleton
                          className={cn('h-4', colIndex >= 3 ? 'ml-auto w-12' : 'w-full max-w-32')}
                        />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : recentRuns.length === 0 ? (
                <TableRow className="border-border/70 hover:bg-transparent">
                  <TableCell colSpan={5} className="p-0">
                    <EmptyState
                      compact
                      icon={History}
                      title="暂无运行记录"
                      description="运行流水线后，最近记录会显示在这里。"
                    />
                  </TableCell>
                </TableRow>
              ) : (
                recentRuns.map((record) => {
                  const name = record.display_name || record.id.slice(0, 8);
                  return (
                    <TableRow
                      key={record.id}
                      className={cn(
                        'cursor-pointer border-border/60 hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40',
                        rowToneClass(record.status),
                      )}
                      onClick={() => navigate(`/runs/${record.id}`)}
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          navigate(`/runs/${record.id}`);
                        }
                      }}
                    >
                      <TableCell className="px-6 py-1.5">
                        <PipelineProgressPopover
                          runId={record.id}
                          tasks={record.tasks}
                          taskSummary={record.task_summary}
                        >
                          {/* v2 (2026-09, issue #219): 真实链接，键盘可聚焦 */}
                          {/* v3 (2026-12): 阻止冒泡，避免 Link 与行点击同时触发两次导航 */}
                          {/* v10: 运行名使用前景色 + hover 下划线（不再亮蓝），把强调留给真正的主操作 */}
                          <Link
                            to={`/runs/${record.id}`}
                            onClick={(event) => event.stopPropagation()}
                            title={name}
                            className="block truncate font-mono text-[13px] leading-5 font-medium text-foreground hover:underline"
                          >
                            {name}
                          </Link>
                        </PipelineProgressPopover>
                      </TableCell>
                      <TableCell className="px-6 py-1.5">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span
                            className="truncate text-[14px] leading-5 text-foreground"
                            title={record.pipeline_name}
                          >
                            {record.pipeline_name}
                          </span>
                          {record.project_name ? (
                            <span
                              className="truncate text-[12px] leading-4 text-muted-foreground"
                              title={record.project_name}
                            >
                              {record.project_name}
                            </span>
                          ) : record.project_id ? (
                            <span
                              className="truncate font-mono text-[12px] leading-4 text-muted-foreground"
                              title={record.project_id}
                            >
                              {record.project_id}
                            </span>
                          ) : (
                            <span className="text-[12px] leading-4 text-muted-foreground">默认</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="px-6 py-1.5">
                        <StatusBadge status={record.status} error={record.error} />
                      </TableCell>
                      <TableCell className="px-6 py-2 text-right font-mono text-[12px] tabular-nums whitespace-nowrap text-muted-foreground">
                        {record.started_at ? (
                          <span title={dayjs(record.started_at).format('YYYY-MM-DD HH:mm:ss')}>
                            {dayjs(record.started_at).format('MM-DD HH:mm')}
                          </span>
                        ) : (
                          '-'
                        )}
                      </TableCell>
                      {/* 注意(2026-07): Bug #47 — 耗时字符串保持单行不换行（whitespace-nowrap）并等宽数字 */}
                      <TableCell className="px-6 py-2 text-right font-mono text-[12px] tabular-nums whitespace-nowrap text-muted-foreground">
                        {formatDuration(record.duration_ms)}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
        {/* v8 页脚职责保留：标题区负责导航，页脚解释当前表格覆盖的真实数据范围 */}
        <CardFooter className="flex items-center justify-between gap-3 bg-transparent px-6 py-3 text-[12px] text-muted-foreground">
          <span className="tabular-nums">
            {runsLoading ? '加载中…' : `显示最近 ${recentRuns.length} 条`}
          </span>
          <span className="tabular-nums">{runsLoading ? '' : `共 ${runs.length} 条运行记录`}</span>
        </CardFooter>
      </Card>
    </div>
  );
}
