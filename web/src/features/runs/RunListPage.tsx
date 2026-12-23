import { lazy, Suspense, useState, useMemo, useCallback, useEffect, useId } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Controller, FormProvider, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import dayjs from 'dayjs';
import type { DateRange } from 'react-day-picker';
import {
  Eye,
  Play,
  Trash2,
  RefreshCw,
  History,
  CalendarDays,
  ChevronLeftIcon,
  ChevronRightIcon,
} from 'lucide-react';
import { useRuns, useRunStats, useRunFilterOptions, useCleanRuns, useDeleteRun } from '@/api/runs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
// v14 (2026-12): react-day-picker + date-fns 约 67KB 原始 / 20KB gzip，仅在用户展开
// 日期范围筛选时才需要；按需加载并保留同尺寸骨架，避免进入运行历史页就下载日历库。
const Calendar = lazy(() =>
  import('@/components/ui/calendar').then((module) => ({ default: module.Calendar })),
);
const preloadCalendar = () => {
  void import('@/components/ui/calendar');
};
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
} from '@/components/ui/pagination';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Field, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { StatusBadge } from '@/components/app/status-badge';
import { EmptyState } from '@/components/app/empty-state';
import { ErrorState } from '@/components/app/error-state';
import { Combobox, type ComboboxOption } from '@/components/app/combobox';
import { SearchField } from '@/components/app/search-field';
import { SegmentedControl } from '@/components/app/segmented-control';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { FormDialog } from '@/components/app/form-dialog';
import { FormField } from '@/components/form/form-field';
import { PageHeader } from '@/components/app/page-header';
import { cn } from '@/lib/utils';
import PipelineProgressPopover from '@/components/PipelineProgressPopover';
import TriggerRunModal from '@/components/TriggerRunModal';
import type { RunResponse, RunStatus } from '@/types';

/** 状态过滤选项（ToggleGroup 单选） */
const STATUS_OPTIONS: { label: string; value: RunStatus | 'all' }[] = [
  { label: '全部', value: 'all' },
  { label: '运行中', value: 'running' },
  { label: '成功', value: 'success' },
  { label: '失败', value: 'failed' },
  { label: '已取消', value: 'cancelled' },
  { label: '部分完成', value: 'partial' },
];

/** 分页条数选项（保持旧实现 12 为默认值） */
const PAGE_SIZE_OPTIONS = [12, 20, 50, 100] as const;

/** 清理历史运行方式（与旧表单一致） */
const CLEAN_MODE_OPTIONS = [
  { value: 'older_than', label: '仅保留最近 N 天的运行' },
  { value: 'keep', label: '仅保留最近 N 条运行' },
  { value: 'force', label: '清空所有历史运行' },
] as const;

/**
 * 清理历史表单校验（zod）
 *
 * 为什么把数字存成字符串再用 superRefine 校验：
 * - 原生 number input 清空后值为 ''，若直接用 z.coerce.number() 会被转成 0 而失去「必填」语义；
 *   这里先校验字符串非空与整数，再按模式校验区间，错误文案保持旧表单的「请输入天数/条数」语义；
 * - 只有当前 mode 对应的字段会被校验，force 模式无需填写任何数字。
 */
const cleanSchema = z
  .object({
    mode: z.enum(['older_than', 'keep', 'force']),
    older_than: z.string(),
    keep: z.string(),
  })
  .superRefine((values, ctx) => {
    if (values.mode === 'older_than') {
      const raw = values.older_than.trim();
      const parsed = Number(raw);
      if (!raw || !Number.isInteger(parsed)) {
        ctx.addIssue({ code: 'custom', path: ['older_than'], message: '请输入天数' });
      } else if (parsed < 1 || parsed > 365) {
        ctx.addIssue({ code: 'custom', path: ['older_than'], message: '保留天数需在 1-365 之间' });
      }
    }
    if (values.mode === 'keep') {
      const raw = values.keep.trim();
      const parsed = Number(raw);
      if (!raw || !Number.isInteger(parsed)) {
        ctx.addIssue({ code: 'custom', path: ['keep'], message: '请输入条数' });
      } else if (parsed < 0 || parsed > 10000) {
        ctx.addIssue({ code: 'custom', path: ['keep'], message: '保留条数需在 0-10000 之间' });
      }
    }
  });

type CleanFormValues = z.infer<typeof cleanSchema>;

/** 计算耗时（基于服务端返回的 duration_ms） */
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
 * 合并日期与时间输入（HH:mm 或 HH:mm:ss）为本地时区的 Date。
 * 为什么要显式拆分而不是 new Date(`${date}T${time}`)：后者按 UTC 解析，会出现时区偏差，
 * 而日历选区与筛选展示都按用户本地时区语义。
 */
function combineDateAndTime(date: Date, time: string): Date {
  const [hours = 0, minutes = 0, seconds = 0] = time.split(':').map((part) => Number(part));
  const result = new Date(date);
  result.setHours(
    Number.isFinite(hours) ? hours : 0,
    Number.isFinite(minutes) ? minutes : 0,
    Number.isFinite(seconds) ? seconds : 0,
    0,
  );
  return result;
}

/** 生成分页页码序列：页数少时全展示，多时首尾 + 当前页附近 + 省略号 */
function getPageNumbers(current: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1);
  const pages: Array<number | 'ellipsis'> = [1];
  if (current > 4) pages.push('ellipsis');
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  for (let page = start; page <= end; page += 1) pages.push(page);
  if (current < totalPages - 3) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
}

/**
 * v3 (2026-12): 统计从「5 个彩色胶囊」收敛为一行次级文本 + 状态色点。
 * v10 (2026-12-18，Apple × Vercel/Linear 去 AI 感): 用户指出 v9 仍“非常 AI”。参考 Apple 产品页的
 * 安静信息密度与 Linear 的“结构若隐若现”，删除 v11 的彩色概况 ribbon、大数字与堆叠比例条——
 * 它们把一页运行台账变成了彩色仪表盘。现在只保留一行 13px 的统计文本（小状态点 + 数字 + 成功率），
 * 数据仍全部来自后端 `/api/runs/stats`，表格/筛选重新成为页面唯一焦点。
 */
const STAT_DOT_CLASS = {
  pending: 'bg-muted-foreground/50',
  running: 'bg-info',
  success: 'bg-success',
  failed: 'bg-destructive',
  cancelled: 'bg-muted-foreground/60',
  partial: 'bg-warning',
} as const;

/** 运行概况的统计字段（与后端 /api/runs/stats 返回保持一致） */
interface RunOverviewStats {
  total: number;
  pending: number;
  running: number;
  success: number;
  failed: number;
  cancelled: number;
  partial: number;
}

const RUN_STAT_LABELS: Record<Exclude<keyof RunOverviewStats, 'total'>, string> = {
  success: '成功',
  failed: '失败',
  running: '运行中',
  partial: '部分完成',
  cancelled: '已取消',
  pending: '等待中',
};

const RUN_STAT_ORDER: Array<Exclude<keyof RunOverviewStats, 'total'>> = [
  'success',
  'failed',
  'running',
  'partial',
  'cancelled',
  'pending',
];

/**
 * 运行统计行（v10，替换 v11 的 RunOverviewRibbon）
 *
 * 为什么这么改：
 * - Apple/Vercel/Linear 的运行类页面不会把状态计数做成彩色带状图；需要的是可扫读的一句事实；
 * - 只显示真实 >0 的状态（成功/失败/运行中/部分完成/已取消/等待中），数字和成功率 tabular-nums；
 * - 仍保留 data-testid（run-stat-total / run-success-rate）与 aria-live，加载时用一条 Skeleton 占位；
 * - 色点只是辅助（文字同时给出状态与数量），符合“不能只靠颜色传意”。
 */
function RunStatsLine({ stats, loading }: { stats: RunOverviewStats; loading: boolean }) {
  const total = Math.max(stats.total ?? 0, 0);
  const successRate = total > 0 ? Math.round((stats.success / total) * 100) : 0;
  const entries = RUN_STAT_ORDER.filter((key) => (stats[key] ?? 0) > 0).map((key) => ({
    key,
    label: RUN_STAT_LABELS[key],
    value: stats[key],
    dot: STAT_DOT_CLASS[key],
  }));

  if (loading) {
    return (
      <div className="flex min-h-5 items-center" aria-busy="true" data-testid="run-stats-summary">
        <Skeleton className="h-4 w-72 max-w-full" />
        <span className="sr-only">加载运行统计…</span>
      </div>
    );
  }

  return (
    <div
      data-testid="run-stats-summary"
      aria-live="polite"
      className="flex min-h-5 flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] leading-5 text-muted-foreground"
    >
      <span data-testid="run-stat-total" className="tabular-nums text-foreground">
        共 {total} 次运行
      </span>
      {entries.map((entry) => (
        <span key={entry.key} className="inline-flex items-center gap-2.5">
          <span aria-hidden="true" className="text-muted-foreground/35">
            ·
          </span>
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <span aria-hidden="true" className={cn('size-[6px] rounded-full', entry.dot)} />
            <span>{`${entry.label} ${entry.value}`}</span>
          </span>
        </span>
      ))}
      <span className="inline-flex items-center gap-2.5">
        <span aria-hidden="true" className="text-muted-foreground/35">
          ·
        </span>
        <span className="inline-flex items-center gap-1.5">
          成功率
          <span
            data-testid="run-success-rate"
            className="font-medium tabular-nums text-foreground"
          >
            {successRate}%
          </span>
        </span>
      </span>
    </div>
  );
}

interface DateRangeFilterProps {
  value: [Date, Date] | null;
  onChange: (value: [Date, Date] | null) => void;
}

/**
 * 日期范围筛选（Popover + Calendar + 时间输入）
 *
 * 为什么这么写：
 * - 替代旧版 DatePicker.RangePicker（showTime）：Calendar 负责日期区间选择（range 模式），
 *   两个原生 time 输入补齐 showTime 的时间精度，默认 00:00:00 ~ 23:59:59 覆盖整天；
 * - 内部维护「草稿」状态，只有点击「应用」才提交筛选，避免选第一个日期时就触发一次无效请求；
 * - 重新打开弹层时用当前已生效的筛选值回填草稿，关闭再打开不会残留上次未应用的临时选择。
 */
function DateRangeFilter({ value, onChange }: DateRangeFilterProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>(() =>
    value ? { from: value[0], to: value[1] } : undefined,
  );
  const [fromTime, setFromTime] = useState(() => (value ? dayjs(value[0]).format('HH:mm:ss') : '00:00:00'));
  const [toTime, setToTime] = useState(() => (value ? dayjs(value[1]).format('HH:mm:ss') : '23:59:59'));
  const fromTimeId = useId();
  const toTimeId = useId();

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setDraft(value ? { from: value[0], to: value[1] } : undefined);
      setFromTime(value ? dayjs(value[0]).format('HH:mm:ss') : '00:00:00');
      setToTime(value ? dayjs(value[1]).format('HH:mm:ss') : '23:59:59');
    }
    setOpen(next);
  };

  const handleApply = () => {
    if (!draft?.from) {
      onChange(null);
      setOpen(false);
      return;
    }
    const start = combineDateAndTime(draft.from, fromTime);
    const end = combineDateAndTime(draft.to ?? draft.from, toTime);
    onChange([start, end]);
    setOpen(false);
  };

  const handleClear = () => {
    setDraft(undefined);
    setFromTime('00:00:00');
    setToTime('23:59:59');
    onChange(null);
    setOpen(false);
  };

  const label = value
    ? `${dayjs(value[0]).format('MM-DD HH:mm')} ~ ${dayjs(value[1]).format('MM-DD HH:mm')}`
    : '日期范围';

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label="日期范围筛选"
          onPointerEnter={preloadCalendar}
          onFocus={preloadCalendar}
          className="h-9 gap-1.5 bg-secondary/70 px-3.5 font-normal text-foreground hover:bg-secondary"
        >
          <CalendarDays strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" className="text-muted-foreground" />
          <span className={cn('tabular-nums', !value && 'text-muted-foreground')}>{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-3">
        <PopoverHeader className="gap-0.5">
          <PopoverTitle>按日期范围筛选</PopoverTitle>
          <PopoverDescription>选择起止日期，并可调整具体时间。</PopoverDescription>
        </PopoverHeader>
        <Suspense
          fallback={<Skeleton aria-hidden="true" className="h-[268px] w-[252px] rounded-xl" />}
        >
          <Calendar
            mode="range"
            selected={draft}
            onSelect={setDraft}
            numberOfMonths={1}
            showOutsideDays={false}
            className="p-0"
          />
        </Suspense>
        <div className="grid grid-cols-2 gap-2">
          <Field>
            <FieldLabel htmlFor={fromTimeId} className="text-xs font-normal text-muted-foreground">
              开始时间
            </FieldLabel>
            <Input
              id={fromTimeId}
              type="time"
              step={1}
              value={fromTime}
              onChange={(event) => setFromTime(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={toTimeId} className="text-xs font-normal text-muted-foreground">
              结束时间
            </FieldLabel>
            <Input
              id={toTimeId}
              type="time"
              step={1}
              value={toTime}
              onChange={(event) => setToTime(event.target.value)}
            />
          </Field>
        </div>
        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={handleClear}>
            清除
          </Button>
          <Button type="button" size="sm" onClick={handleApply} disabled={!draft?.from}>
            应用
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface TablePaginationProps {
  currentPage: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}

/** v8 (2026-12): 运行台账列定义（官方 Table 原语直接渲染，不再经过自建 DataTable 外壳） */
interface RunColumn {
  id: string;
  header: string;
  headerClassName?: string;
  className?: string;
  cell: (record: RunResponse) => ReactNode;
}

/**
 * 服务端分页条（替代旧版表格内置 pagination）
 *
 * 为什么手写组合而不是直接使用 ui Pagination：
 * - ui Pagination 的 PaginationLink 是 <a href> 语义；本页分页是纯客户端状态切换，不是 URL 导航，
 *   用 <a> 会误导读屏/中键新开标签行为，因此复用 Pagination 的 nav/ul 结构 + Button 实现；
 * - 保留旧分页器的三要素：总条数文案「共 N 条」、每页条数下拉（12/20/50/100）、页码跳转；
 * - 页码按钮用 aria-label「第 N 页」+ aria-current="page"，键盘与读屏可明确当前页。
 * v8 (2026-12)：分页条收进官方 CardFooter；页码沿用官方 Pagination 结构 + Button 变体，
 *   当前页用 outline（与官方 PaginationLink isActive 一致），其余 ghost，去掉手写底色。
 */
function TablePagination({
  currentPage,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
}: TablePaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const pages = getPageNumbers(currentPage, totalPages);

  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <span className="text-[13px] text-muted-foreground tabular-nums">共 {total} 条</span>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={String(pageSize)} onValueChange={(value) => onPageSizeChange(Number(value))}>
          <SelectTrigger aria-label="每页条数" size="sm" className="h-8 w-28 rounded-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectGroup>
              {PAGE_SIZE_OPTIONS.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size} 条/页
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Pagination aria-label="分页导航" className="mx-0 w-auto">
          <PaginationContent>
            <PaginationItem>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="上一页"
                disabled={currentPage <= 1}
                onClick={() => onPageChange(currentPage - 1)}
              >
                <ChevronLeftIcon strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </PaginationItem>
            {pages.map((item, index) => (
              <PaginationItem key={item === 'ellipsis' ? `ellipsis-${index}` : item}>
                {item === 'ellipsis' ? (
                  <PaginationEllipsis className="size-7" />
                ) : (
                  <Button
                    type="button"
                    variant={item === currentPage ? 'secondary' : 'ghost'}
                    size="icon-sm"
                    aria-label={`第 ${item} 页`}
                    aria-current={item === currentPage ? 'page' : undefined}
                    onClick={() => onPageChange(item)}
                    className="text-xs tabular-nums"
                  >
                    {item}
                  </Button>
                )}
              </PaginationItem>
            ))}
            <PaginationItem>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="下一页"
                disabled={currentPage >= totalPages}
                onClick={() => onPageChange(currentPage + 1)}
              >
                <ChevronRightIcon strokeWidth={1.75} aria-hidden="true" />
              </Button>
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      </div>
    </div>
  );
}

/** 运行历史页面（2026-12 迁移到 shadcn/Tailwind v4） */
export default function RunListPage() {
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState<RunStatus | 'all'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchText, setSearchText] = useState('');
  const [treeSelectValue, setTreeSelectValue] = useState<string | undefined>(undefined);
  const [dateRange, setDateRange] = useState<[Date, Date] | null>(null);
  const [triggerOpen, setTriggerOpen] = useState(false);
  const [pageSize, setPageSize] = useState(12);
  const [currentPage, setCurrentPage] = useState(1);
  const [cleanOpen, setCleanOpen] = useState(false);
  const [cleanError, setCleanError] = useState<string | null>(null);
  const cleanRuns = useCleanRuns();
  const deleteRun = useDeleteRun();
  const cleanModeId = useId();

  const cleanForm = useForm<CleanFormValues>({
    resolver: zodResolver(cleanSchema),
    defaultValues: { mode: 'older_than', older_than: '7', keep: '50' },
  });
  const cleanMode = useWatch({ control: cleanForm.control, name: 'mode' });

  // 从 treeSelectValue 解析出 projectFilter 和 pipelineFilter
  const { projectFilter, pipelineFilter } = useMemo(() => {
    if (!treeSelectValue) return { projectFilter: null, pipelineFilter: null };
    if (treeSelectValue.includes('::')) {
      const [proj, pipe] = treeSelectValue.split('::');
      return { projectFilter: proj === '__default__' ? null : proj, pipelineFilter: pipe };
    }
    return { projectFilter: treeSelectValue === '__default__' ? null : treeSelectValue, pipelineFilter: null };
  }, [treeSelectValue]);

  // 关键字输入做 300ms 防抖，避免每敲一个字符就发起一次服务端查询
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchText(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // 仅当防抖后的关键字真正变化时才回到第一页（避免首屏挂载的定时器误重置页码）
  useEffect(() => {
    setCurrentPage(1);
  }, [searchText]);

  // 服务端分页：limit/offset 与筛选条件全部下发给后端，保证跨页筛选和总数一致
  const queryParams = useMemo(
    () => ({
      limit: pageSize,
      offset: (currentPage - 1) * pageSize,
      status: statusFilter === 'all' ? undefined : statusFilter,
      project_id: projectFilter ?? undefined,
      pipeline: pipelineFilter ?? undefined,
      search: searchText || undefined,
      created_after: dateRange ? dateRange[0].toISOString() : undefined,
      created_before: dateRange ? dateRange[1].toISOString() : undefined,
    }),
    [pageSize, currentPage, statusFilter, projectFilter, pipelineFilter, searchText, dateRange],
  );
  const { data, isLoading, error, refetch, isFetching } = useRuns(queryParams);
  // v11 (2026-12): 概况 ribbon 需要加载态；统计字段缺省时仍按 0 兜底
  const { data: statsData, isLoading: statsLoading } = useRunStats();
  const { data: filterOptions } = useRunFilterOptions();
  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const total = data?.total ?? 0;

  // 删除或筛选导致总页数减少时回落到最后一页，避免停留在空页
  useEffect(() => {
    if (isFetching || !data) return;
    const maxPage = Math.max(1, Math.ceil((data.total ?? 0) / pageSize));
    if (currentPage > maxPage) setCurrentPage(maxPage);
  }, [data, isFetching, currentPage, pageSize]);

  // 统计胶囊（来自后端全量统计 API）；字段缺省时按 0 补齐，避免接口部分字段缺失出现 undefined
  const stats = useMemo(
    () => ({
      total: 0,
      pending: 0,
      running: 0,
      success: 0,
      failed: 0,
      cancelled: 0,
      partial: 0,
      ...(statsData ?? {}),
    }),
    [statsData],
  );

  // 项目/流水线筛选选项（来自服务端历史运行聚合，不能用当前分页数据推导）。
  // 兼容旧 TreeSelect 的取值协议：`<projectKey>` 表示整个项目，`<projectKey>::<pipeline>` 表示流水线，
  // 默认项目用 `__default__` 占位。
  const filterSelectOptions = useMemo<ComboboxOption[]>(() => {
    const options: ComboboxOption[] = [];
    for (const project of filterOptions?.projects ?? []) {
      const projKey = project.project_id || '__default__';
      const projName = project.project_id ? (project.project_name || project.project_id) : '默认项目';
      options.push({ value: projKey, label: projName });
      for (const pipeline of project.pipelines) {
        options.push({
          value: `${projKey}::${pipeline}`,
          label: pipeline,
          group: projName,
          keywords: [projName],
        });
      }
    }
    return options;
  }, [filterOptions]);

  // 打开清理弹窗时重置表单
  const handleOpenClean = useCallback(() => {
    cleanForm.reset({ mode: 'older_than', older_than: '7', keep: '50' });
    setCleanError(null);
    setCleanOpen(true);
  }, [cleanForm]);

  const handleCleanOpenChange = useCallback((open: boolean) => {
    setCleanOpen(open);
    if (!open) setCleanError(null);
  }, []);

  // 提交清理：校验通过后按模式组装参数；失败保留弹窗并展示错误，成功 toast 后关闭
  const handleCleanSubmit = cleanForm.handleSubmit(async (values) => {
    const params: { older_than?: number; keep?: number; force?: boolean } = {};
    if (values.mode === 'older_than') params.older_than = Number(values.older_than);
    else if (values.mode === 'keep') params.keep = Number(values.keep);
    else params.force = true;

    try {
      setCleanError(null);
      const result = await cleanRuns.mutateAsync(params);
      toast.success(`已清理 ${result.deleted_runs} 条历史运行，删除 ${result.deleted_logs} 个日志文件`);
      setCleanOpen(false);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '清理失败';
      setCleanError(msg);
      toast.error(msg);
    }
  });

  // 稳定化：避免列定义无谓重建
  const handleOpenDetail = useCallback(
    (id: string) => navigate(`/runs/${id}`),
    [navigate],
  );

  // 服务端分页回调：只切页码时不改变页大小；切换页大小时回到第一页
  const handlePageChange = useCallback((page: number) => {
    setCurrentPage(page);
  }, []);

  const handlePageSizeChange = useCallback((size: number) => {
    setPageSize(size);
    setCurrentPage(1);
  }, []);

  const handleDeleteConfirm = useCallback(
    async (id: string) => {
      try {
        await deleteRun.mutateAsync(id);
        toast.success('已删除');
      } catch (e: unknown) {
        // 与旧实现一致：失败时 toast 提示后 Promise 继续 resolve，让确认弹层自动关闭（重试=重新点击删除）
        const msg = e instanceof Error ? e.message : '删除失败';
        toast.error(msg);
      }
    },
    [deleteRun],
  );

  /** 清除全部筛选条件（issue #218：筛选无结果时给用户一条出路） */
  const handleClearFilters = useCallback(() => {
    setStatusFilter('all');
    setSearchInput('');
    setSearchText('');
    setTreeSelectValue(undefined);
    setDateRange(null);
    setCurrentPage(1);
  }, []);

  const handleStatusFilterChange = useCallback((value: string) => {
    // Radix 单选 ToggleGroup 再次点击当前项会回传空串；忽略它，保持「总有一个状态被选中」
    if (!value) return;
    setStatusFilter(value as RunStatus | 'all');
    setCurrentPage(1);
  }, []);

  const handleTreeFilterChange = useCallback((value: string) => {
    setTreeSelectValue(value || undefined);
    setCurrentPage(1);
  }, []);

  const handleDateRangeChange = useCallback((next: [Date, Date] | null) => {
    setDateRange(next);
    setCurrentPage(1);
  }, []);

  const hasActiveFilter =
    statusFilter !== 'all' || !!searchInput || !!searchText || !!treeSelectValue || !!dateRange;

  /**
   * 表格空态/错误态文案（issue #215 / #218）。
   *
   * 设计决策（为什么这么写）：
   * - 接口失败必须显式报警 + 重试，不能落成空表；
   * - 无任何运行记录 → 提供「触发运行」引导；
   * - 有记录但筛选无命中 → 区分文案并给出「清除筛选」，避免用户以为数据丢了。
   *
   * v8 (2026-12): 空态/错误态作为表格的整行单元格渲染，表头（运行历史列表）与筛选工具条
   *   在无结果时仍然可见，用户能直接看出是「筛选后无结果」而不是页面坏了。
   */
  const errorState = Boolean(error) && !data;
  const isEmpty = !errorState && !isLoading && items.length === 0;
  const emptyRow = errorState ? (
    <div className="flex min-h-[360px] items-center justify-center p-6">
      <ErrorState
        description={error instanceof Error ? error.message : '请稍后重试'}
        onRetry={() => refetch()}
      />
    </div>
  ) : hasActiveFilter ? (
    <div className="flex min-h-[420px] items-center justify-center p-6">
      <EmptyState
        compact
        icon={History}
        title="无匹配运行"
        description="调整筛选条件，或清除筛选查看全部运行。"
        action={
          <Button type="button" variant="outline" size="sm" onClick={handleClearFilters}>
            清除筛选
          </Button>
        }
      />
    </div>
  ) : (
    <div className="flex min-h-[420px] items-center justify-center p-6">
      <EmptyState
        compact
        icon={History}
        title="还没有运行记录"
        description="触发一次运行后，记录会显示在这里。"
        action={
          <Button type="button" onClick={() => setTriggerOpen(true)}>
            <Play strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
            触发运行
          </Button>
        }
      />
    </div>
  );

  // v8 (2026-12): 列定义改由官方 Table 原语渲染：列宽用 max-w + truncate 控制，
  // 开始时间拆成「日期 / 时间」两行，保证 1440 与 1280 宽度下 9 列全部落在卡片内，不再出现操作列被裁切。
  // v10 (2026-12-18，Apple × Vercel/Linear)：列从 v11 的 9 列收敛为 6 列：
  // 运行（mono、前景色链接）/ 流水线（名称 + 项目·文件 muted 副行）/ 状态（点+文字）/
  // 开始时间 / 耗时 / 操作。执行人、独立文件、独立项目列收进流水线副行，避免表格像“数据仓库导出”。
  const columns = useMemo<RunColumn[]>(
    () => [
      {
        id: 'display_name',
        header: '运行',
        cell: (record) => (
          <PipelineProgressPopover runId={record.id} tasks={record.tasks} taskSummary={record.task_summary}>
            {/* v2 (2026-09, issue #219): 用真实链接替代 <a onClick>，可 Tab 聚焦/回车打开；
                v10 (2026-12-18): 运行名回归前景色 mono + hover 下划线（不再用高饱和蓝色链接抢注意力） */}
            <Link
              to={`/runs/${record.id}`}
              className="block max-w-44 truncate font-mono text-[13px] font-medium text-foreground underline-offset-4 hover:underline"
              title={record.display_name || record.id}
            >
              {record.display_name || record.id.slice(0, 8)}
            </Link>
          </PipelineProgressPopover>
        ),
      },
      {
        id: 'pipeline',
        header: '流水线',
        cell: (record) => {
          const project = record.project_name || record.project_id || '默认';
          const file = record.definition_id || record.pipeline_file || '';
          const secondary = file ? `${project} · ${file}` : project;
          return (
            <div className="flex min-w-0 flex-col gap-0.5">
              <span
                className="block max-w-72 truncate text-[14px] leading-5 text-foreground"
                title={record.pipeline_name}
              >
                {record.pipeline_name || '-'}
              </span>
              <span
                className="block max-w-72 truncate text-[12px] leading-4 text-muted-foreground"
                title={secondary}
              >
                {secondary}
              </span>
            </div>
          );
        },
      },
      {
        id: 'status',
        header: '状态',
        cell: (record) => <StatusBadge status={record.status} error={record.error} />,
      },
      {
        id: 'started_at',
        header: '开始时间',
        headerClassName: 'text-right',
        className: 'text-right',
        cell: (record) =>
          record.started_at ? (
            <span
              className="flex flex-col items-end font-mono text-[12px] leading-tight tabular-nums"
              title={dayjs(record.started_at).format('YYYY-MM-DD HH:mm:ss')}
            >
              <span className="text-muted-foreground">{dayjs(record.started_at).format('YYYY-MM-DD')}</span>
              <span className="text-foreground/75">{dayjs(record.started_at).format('HH:mm:ss')}</span>
            </span>
          ) : (
            <span className="font-mono text-[12px] text-muted-foreground">-</span>
          ),
      },
      {
        id: 'duration',
        header: '耗时',
        headerClassName: 'text-right',
        className: 'text-right',
        cell: (record) => (
          <span className="font-mono text-[12px] tabular-nums text-muted-foreground">
            {formatDuration(record.duration_ms)}
          </span>
        ),
      },
      {
        id: 'action',
        header: '操作',
        headerClassName: 'text-right',
        className: 'w-[104px] text-right',
        cell: (record) => (
          <div className="flex items-center justify-end gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="查看"
              title="查看运行详情"
              className="rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => handleOpenDetail(record.id)}
            >
              <Eye strokeWidth={1.75} aria-hidden="true" />
            </Button>
            <ConfirmDeleteDialog runId={record.id} onConfirm={handleDeleteConfirm} />
          </div>
        ),
      },
    ],
    [handleOpenDetail, handleDeleteConfirm],
  );

  return (
    <div className="flex h-full flex-col gap-6 overflow-hidden bg-background p-8">
      {/* v10 (2026-12-18): 页头继续用共享 PageHeader（32px 紧字距 + 15px muted 描述）；
          操作收敛为「圆形 ghost 刷新 + 黑白胶囊触发运行 + 安静 destructive 删除历史」，
          不再用描边/默认混搭的按钮组。 */}
      <PageHeader
        className="shrink-0"
        title="运行历史"
        description="流水线运行记录、日志与构建产物。"
        actions={
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="刷新"
                  onClick={() => refetch()}
                  disabled={Boolean(isFetching)}
                  className="text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <RefreshCw strokeWidth={1.75} aria-hidden="true" className={cn(isFetching && 'animate-spin')} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>手动刷新</TooltipContent>
            </Tooltip>
            <Button type="button" onClick={() => setTriggerOpen(true)}>
              <Play strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
              触发运行
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={handleOpenClean}
              className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 strokeWidth={1.75} data-icon="inline-start" aria-hidden="true" />
              删除历史
            </Button>
          </>
        }
      />

      {/* v10 (2026-12-18): Card 内只保留「一行安静统计 + 工具条 + 表格 + 分页」。
          删除 v11 的彩色概况 ribbon 与堆叠比例条；数据不变，视觉焦点回到运行台账。 */}
      <Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden py-0">
        <CardHeader className="flex shrink-0 flex-col gap-3 px-6 py-5">
          <RunStatsLine stats={stats} loading={Boolean(statsLoading && !statsData)} />
          <div className="flex flex-wrap items-center gap-2.5">
            <SegmentedControl
              options={STATUS_OPTIONS}
              value={statusFilter}
              onValueChange={handleStatusFilterChange}
              aria-label="按运行状态筛选"
              className="max-w-full"
            />
            <Combobox
              options={filterSelectOptions}
              value={treeSelectValue ?? ''}
              onChange={handleTreeFilterChange}
              placeholder="项目 / 流水线"
              searchPlaceholder="搜索项目或流水线"
              emptyText="无匹配项目或流水线"
              aria-label="项目 / 流水线"
              clearable
              className="h-9 w-52"
            />
            <DateRangeFilter value={dateRange} onChange={handleDateRangeChange} />
            <SearchField
              value={searchInput}
              onValueChange={setSearchInput}
              placeholder="搜索运行名称 / UUID / 项目 / 流水线"
              aria-label="搜索运行"
              clearLabel="清空搜索"
              className="ml-auto w-full sm:w-80"
            />
          </div>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-auto p-0">
          <Table aria-label="运行历史列表">
            <TableHeader>
              <TableRow className="border-b border-border/60 hover:bg-transparent">
                {columns.map((column) => (
                  <TableHead
                    key={column.id}
                    className={cn(
                      'h-11 px-4 text-[12px] font-medium text-muted-foreground',
                      column.headerClassName,
                    )}
                  >
                    {column.header}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 8 }).map((_, rowIndex) => (
                  <TableRow key={`skeleton-${rowIndex}`} className="border-border/60 hover:bg-transparent">
                    {columns.map((column) => (
                      <TableCell key={column.id} className={cn('px-4 py-2.5', column.className)}>
                        <Skeleton className="h-4 w-full max-w-28" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : errorState || isEmpty ? (
                <TableRow className="border-border/60 hover:bg-transparent">
                  <TableCell colSpan={columns.length} className="whitespace-normal p-0">
                    {emptyRow}
                  </TableCell>
                </TableRow>
              ) : (
                items.map((record) => (
                  <TableRow
                    key={record.id}
                    className={cn(
                      'border-border/60',
                      // v10.1 (2026-12-18，Impeccable side-tab)：去掉首列 2px 左条；失败只用极淡 2.5% 红底 + 红点/文字表达
                      record.status === 'failed' && 'bg-destructive/[0.025]',
                    )}
                  >
                    {columns.map((column) => (
                      <TableCell
                        key={column.id}
                        className={cn(
                          // v10: py-2.5 + 流水线两行 ≈ 56px 行高（Apple/Linear 台账的呼吸刻度）
                          'px-4 py-2.5',
                          column.className,
                        )}
                      >
                        {column.cell(record)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
        <CardFooter className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-6 py-3.5">
          <TablePagination
            currentPage={currentPage}
            pageSize={pageSize}
            total={total}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
          />
        </CardFooter>
      </Card>

      <TriggerRunModal open={triggerOpen} onClose={() => setTriggerOpen(false)} />

      {/* 删除历史弹窗 */}
      <FormDialog
        open={cleanOpen}
        onOpenChange={handleCleanOpenChange}
        title="删除历史运行"
        // v3 (2026-12): 确认文案写清作用范围（当前总条数），避免误以为只删当前筛选结果
        description={`当前共 ${total} 条运行记录；清理历史运行记录及对应的任务日志，操作不可恢复。`}
        onSubmit={handleCleanSubmit}
        submitLabel="确认删除"
        pendingSubmitLabel="删除中…"
        cancelLabel="取消"
        pending={Boolean(cleanRuns.isPending)}
        error={cleanError}
      >
        <FormProvider {...cleanForm}>
          <Controller
            control={cleanForm.control}
            name="mode"
            render={({ field }) => (
              <FieldSet>
                <FieldLegend variant="label">清理方式</FieldLegend>
                <RadioGroup
                  value={field.value}
                  onValueChange={field.onChange}
                  aria-label="清理方式"
                  className="gap-2.5"
                >
                  {CLEAN_MODE_OPTIONS.map((option) => {
                    const optionId = `${cleanModeId}-${option.value}`;
                    return (
                      <Field key={option.value} orientation="horizontal" className="items-center gap-2">
                        <RadioGroupItem value={option.value} id={optionId} />
                        <FieldLabel htmlFor={optionId} className="cursor-pointer font-normal">
                          {option.label}
                        </FieldLabel>
                      </Field>
                    );
                  })}
                </RadioGroup>
              </FieldSet>
            )}
          />

          {cleanMode === 'older_than' && (
            <FormField
              name="older_than"
              label="保留天数"
              required
              className="max-w-44"
              render={({ field, id, invalid, describedBy }) => (
                <InputGroup className="w-44">
                  <InputGroupInput
                    id={id}
                    type="number"
                    min={1}
                    max={365}
                    value={field.value}
                    onChange={(event) => field.onChange(event.target.value)}
                    onBlur={field.onBlur}
                    name={field.name}
                    aria-invalid={invalid || undefined}
                    aria-describedby={describedBy}
                  />
                  <InputGroupAddon align="inline-end" className="pr-2.5 text-muted-foreground">
                    天
                  </InputGroupAddon>
                </InputGroup>
              )}
            />
          )}

          {cleanMode === 'keep' && (
            <FormField
              name="keep"
              label="保留条数"
              required
              className="max-w-44"
              render={({ field, id, invalid, describedBy }) => (
                <InputGroup className="w-44">
                  <InputGroupInput
                    id={id}
                    type="number"
                    min={0}
                    max={10000}
                    value={field.value}
                    onChange={(event) => field.onChange(event.target.value)}
                    onBlur={field.onBlur}
                    name={field.name}
                    aria-invalid={invalid || undefined}
                    aria-describedby={describedBy}
                  />
                  <InputGroupAddon align="inline-end" className="pr-2.5 text-muted-foreground">
                    条
                  </InputGroupAddon>
                </InputGroup>
              )}
            />
          )}

          <p className="text-xs text-muted-foreground">
            注意：删除操作会同时清理对应的任务日志文件，且不可恢复。
          </p>
        </FormProvider>
      </FormDialog>
    </div>
  );
}

interface ConfirmDeleteDialogProps {
  runId: string;
  onConfirm: (id: string) => Promise<void>;
}

/**
 * 行内删除确认（ConfirmDialog 封装）
 *
 * 为什么单独抽组件：DataTable 的列定义只接收数据，而行内确认弹层需要每行独立实例；
 * Trigger 的 data-testid 放在按钮上，保持旧测试/自动化对 row-delete-btn 的定位契约。
 */
function ConfirmDeleteDialog({ runId, onConfirm }: ConfirmDeleteDialogProps) {
  return (
    <ConfirmDialog
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="删除"
          title="删除运行"
          data-testid="row-delete-btn"
          className="rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 strokeWidth={1.75} aria-hidden="true" />
        </Button>
      }
      title="确认删除"
      description="删除后不可恢复，确认删除该运行记录？"
      confirmLabel="删除"
      cancelLabel="取消"
      destructive
      onConfirm={() => onConfirm(runId)}
    />
  );
}
