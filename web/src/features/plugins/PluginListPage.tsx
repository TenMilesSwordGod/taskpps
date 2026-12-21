import { useState, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PlugZap, RefreshCw, Eye } from 'lucide-react';
import { usePlugins } from '@/api/plugins';
import PluginDetailModal from './PluginDetailModal';
import {
  PLUGIN_TYPE_META,
  PLUGIN_TYPE_ORDER,
  pluginStatusInfo,
  pluginTypeInfo,
  normalizePluginType,
  summarizePluginHelp,
  type PluginTypeKey,
} from './pluginMeta';
import apiClient from '@/api/client';
import type { PluginResponse } from '@/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { DataTable, type DataTableColumn } from '@/components/app/data-table';
import { EmptyState } from '@/components/app/empty-state';
import { ErrorState } from '@/components/app/error-state';
import { PageHeader } from '@/components/app/page-header';
import { SearchField } from '@/components/app/search-field';
import { SegmentedControl } from '@/components/app/segmented-control';
import { cn } from '@/lib/utils';

/**
 * 插件管理页（v4 2026-12 重设计）
 *
 * 为什么这样改：
 * - 页头从工具栏卡片里移出到页面层（h1「插件管理」24px + 一句真实说明），与运行/服务器页
 *   共用同一套「h1 + 描述 + 单行工具条」骨架，不再像一张孤立的 CRUD 卡片；
 * - 类型筛选改下划线式 ToggleGroup（选中深色文字 + 2px 墨蓝下划线），不再是胶囊墙；
 * - 类型筛选改为客户端过滤：后端 `/api/plugins?type=` 按数据库原始 type 过滤，真实数据里
 *   执行器存的是 `executor`、触发器存的是 `TriggerPlugin`，服务端过滤与实际运行时类型不一致；
 *   现在一次拉全量后按归一化类型过滤，三种类型筛选都能命中真实插件；
 * - 表格行：名称（mono 13px/medium）+ 真实帮助首行摘要（12px muted 截断）、类型=中性图标+中文、
 *   版本=12px mono 文本、状态=色点+中文（未知值回退原文）、操作=32px 眼睛按钮；
 * - 面板占满剩余高度，底部锚定页脚显示「共 N 个 · 已启用 M 个 · 已加载 K 个」，消除半屏空白。
 *
 * v8 (2026-12 第三轮，回到 shadcn 官方 UI)：
 * - 整页主体收进一张官方 Card：CardHeader 承载下划线 Tabs 类型筛选 + InputGroup 搜索 + 刷新，
 *   CardContent 放官方 Table，CardFooter 用官方 border-t/bg-muted/50 汇总统计；
 * - 类型筛选从自创下划线 ToggleGroup 改为官方 Tabs（variant="line"），仍保持客户端归一化过滤；
 * - 运行状态改为官方 Badge（语义淡底 + 状态点 + 中文 + 解释 Tooltip），未知值回退原文/Badge；
 *   类型保持 Lucide 图标 + 中文文本（分类不是状态，不上色）；操作眼睛按钮改官方 icon-sm；
 * - 空态/加载/错误继续用共享 Empty/Skeleton(DataTable)/Alert（ErrorState），不伪造数据。
 *
 * v10 (2026-12-18，Apple × Vercel/Linear 去 AI 感)：
 * - 用户指出 v9 仍“非常 AI”：类型筛选从下划线 Tabs 改为 Apple 胶囊分段（SegmentedControl），
 *   搜索框统一共享 SearchField（清空搜索 aria 保留，e2e 依赖）；
 * - 表格去掉灰底表头、彩色状态 Badge 墙和类型图标底：名称 14/500 + 摘要单行，类型单色 Lucide 图标+文本，
 *   状态只用「小色点 + 文字 + Tooltip 解释」（颜色不单独传意，未知状态仍回退原文）；
 * - 行高 58px、页脚透明安静汇总；空态/加载/错误与全部筛选/搜索/开关/权限/净化逻辑不变。
 */
const TYPE_FILTER_OPTIONS: { label: string; value: PluginTypeKey | 'all' }[] = [
  { label: '全部', value: 'all' },
  ...PLUGIN_TYPE_ORDER.map((key) => ({ label: PLUGIN_TYPE_META[key].label, value: key })),
];

export default function PluginListPage() {
  const [search, setSearch] = useState('');
  // 'all' 表示不按类型过滤
  const [typeFilter, setTypeFilter] = useState<PluginTypeKey | 'all'>('all');
  const [detailPlugin, setDetailPlugin] = useState<PluginResponse | null>(null);
  // v2 (2026-09, issue #214): 记录正在切换的插件名，用于 loading/disabled 防重复提交
  const [togglingName, setTogglingName] = useState<string | null>(null);

  // 始终拉全量，按归一化类型在客户端过滤（见文件头注释：服务端 type 字段与运行时类型不一致）
  const { data: plugins, isLoading, isFetching, error, refetch } = usePlugins();
  const queryClient = useQueryClient();

  /**
   * 切换插件启用状态（issue #214）。
   *
   * 设计决策（为什么这么写）：
   * - 成功/失败都给 message 反馈：旧实现失败仅 console.error，用户无感知；
   * - togglingName 驱动 Switch loading+disabled：慢请求期间禁止重复点击发出多个 PATCH；
   * - 失败后 invalidateQueries 让开关回到服务端真实状态（受控 checked=record.enabled）。
   * v3 (2026-12): AntD App.useApp().message → sonner toast；提示文案保持不变。
   */
  const handleToggle = async (plugin: PluginResponse) => {
    if (togglingName) return;
    setTogglingName(plugin.name);
    try {
      await apiClient.patch(`/api/plugins/${plugin.name}/toggle`);
      queryClient.invalidateQueries({ queryKey: ['plugins'] });
      toast.success(`插件「${plugin.name}」已${plugin.enabled ? '停用' : '启用'}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '未知错误';
      toast.error(`切换插件状态失败: ${msg}`);
      queryClient.invalidateQueries({ queryKey: ['plugins'] });
    } finally {
      setTogglingName(null);
    }
  };

  const filtered = useMemo(() => {
    const list = plugins ?? [];
    const keyword = search.trim().toLowerCase();
    return list.filter((plugin) => {
      if (typeFilter !== 'all' && normalizePluginType(plugin.type) !== typeFilter) {
        return false;
      }
      if (!keyword) return true;
      const typeInfo = pluginTypeInfo(plugin.type);
      const haystack = `${plugin.name} ${plugin.type} ${typeInfo?.label ?? ''} ${plugin.version}`.toLowerCase();
      return haystack.includes(keyword);
    });
  }, [plugins, search, typeFilter]);

  const totalCount = (plugins ?? []).length;
  const enabledCount = (plugins ?? []).filter((p) => p.enabled).length;
  const loadedCount = (plugins ?? []).filter((p) => pluginStatusInfo(p.status).key === 'loaded').length;
  // v11 (2026-12-17): 空态提供一键清除搜索/类型筛选（只有确实存在筛选条件时出现，无插件时仍展示配置说明）
  const hasActiveFilter = search.trim().length > 0 || typeFilter !== 'all';

  // v8 (2026-12): 列定义不缓存（启用列需要跟随 togglingName 更新）；单元格用官方 Badge/Switch/Button
  const columns: DataTableColumn<PluginResponse>[] = [
    {
      id: 'name',
      header: '名称',
      className: 'max-w-[460px] py-2.5',
      cell: (record) => {
        const summary = summarizePluginHelp(record.help_msg);
        return (
          <div className="flex min-w-0 flex-col gap-0.5">
            <span
              className="truncate text-[14px] leading-5 font-medium tracking-[-0.01em] text-foreground"
              title={record.name}
            >
              {record.name}
            </span>
            {summary && (
              <span
                className="max-w-lg truncate text-[12.5px] leading-4 font-normal text-muted-foreground"
                title={summary}
              >
                {summary}
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: 'type',
      header: '类型',
      className: 'w-[128px] py-2.5',
      cell: (record) => {
        const info = pluginTypeInfo(record.type);
        if (!info) {
          // 未知类型安全回退原文（弱化样式），不伪造类别
          return <span className="text-xs text-muted-foreground">{record.type || '—'}</span>;
        }
        const Icon = info.icon;
        return (
          <span className="inline-flex items-center gap-2 text-[13px] leading-5 text-muted-foreground">
            <Icon className="size-[15px] shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="text-foreground/85">{info.label}</span>
          </span>
        );
      },
    },
    {
      id: 'version',
      header: '版本',
      className: 'w-[92px] py-2.5',
      cell: (record) => (
        <span className="font-mono text-[12px] leading-5 tabular-nums text-muted-foreground">{record.version}</span>
      ),
    },
    {
      id: 'enabled',
      header: '启用',
      className: 'w-[92px] py-2.5',
      cell: (record) => {
        const toggling = togglingName === record.name;
        return (
          <div className="flex items-center gap-2">
            <Switch
              checked={record.enabled}
              disabled={toggling}
              aria-label={`启用 ${record.name}`}
              aria-busy={toggling || undefined}
              onCheckedChange={() => void handleToggle(record)}
            />
            {toggling && (
              <Spinner
                className="size-3.5 text-muted-foreground"
                role="presentation"
                aria-label={undefined}
                aria-hidden="true"
              />
            )}
          </div>
        );
      },
    },
    {
      id: 'status',
      header: '运行状态',
      className: 'w-[148px] py-2.5',
      cell: (record) => {
        // v8 (2026-12): 状态中文化 + 色点，未知状态安全回退原文并附解释 tooltip
        // v10 (2026-12-18): 去掉彩色 Badge 底，改为「7px 色点 + 13px 文字」；Tab 可聚焦读 Tooltip 说明
        const info = pluginStatusInfo(record.status);
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                tabIndex={0}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full text-[13px] leading-5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30',
                  info.textClass,
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn('size-[7px] shrink-0 rounded-full', info.dotClass)}
                />
                {info.label}
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs whitespace-normal break-words">
              {info.description}
            </TooltipContent>
          </Tooltip>
        );
      },
    },
    {
      id: 'actions',
      header: '操作',
      headerClassName: 'text-right',
      className: 'w-[64px] py-2.5 text-right',
      cell: (record) => (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="查看详情"
              className="rounded-full text-muted-foreground hover:text-foreground"
              onClick={() => setDetailPlugin(record)}
            >
              <Eye aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>查看详情</TooltipContent>
        </Tooltip>
      ),
    },
  ];

  return (
    <div className="flex min-h-full flex-col gap-6 bg-background p-6 lg:p-8">
      <PageHeader
        title="插件管理"
        description="插件目录中注册的扩展、启用状态与运行时加载情况。"
      />

      {/* v10 (2026-12-18)：Card 随内容自适应高度，不撑满视口；顶部工具栏用 Apple 胶囊分段 + 胶囊搜索，
          表格与 CardFooter 直接作为同一个圆角表面，避免工具栏/表格/页脚三段各自成块 */}
      <Card className="flex flex-col gap-0 overflow-hidden py-0">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 pt-5 pb-3">
          <SegmentedControl
            options={TYPE_FILTER_OPTIONS}
            value={typeFilter}
            onValueChange={(value) => {
              // 受控单选：保留空值保护避免异常事件清空筛选（全部=all 必须始终有值）
              if (value) setTypeFilter(value as PluginTypeKey | 'all');
            }}
            aria-label="插件类型筛选"
          />
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
            <SearchField
              className="w-full sm:w-72"
              value={search}
              onValueChange={setSearch}
              placeholder="搜索名称 / 类型 / 版本"
              aria-label="搜索插件"
              clearLabel="清空搜索"
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="刷新"
                  onClick={() => void refetch()}
                  disabled={isFetching}
                  className="rounded-full text-muted-foreground hover:text-foreground"
                >
                  <RefreshCw strokeWidth={1.75} aria-hidden="true" className={cn(isFetching && 'animate-spin motion-reduce:animate-none')} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>刷新</TooltipContent>
            </Tooltip>
          </div>
        </CardHeader>

        {isLoading ? (
          <CardContent className="p-0">
            <DataTable
              columns={columns}
              data={[]}
              rowKey={(record) => record.id}
              loading
              skeletonRows={6}
              aria-label="插件列表"
              containerClassName="rounded-none border-0 bg-transparent shadow-none"
            />
          </CardContent>
        ) : error && !plugins ? (
          // v2 (2026-09, issue #214): 请求失败必须显式报错，不能伪装成「暂无已注册插件」
          <CardContent className="p-5">
            <ErrorState
              title="插件列表加载失败"
              description={error instanceof Error ? error.message : '请稍后重试'}
              onRetry={() => void refetch()}
            />
          </CardContent>
        ) : (
          <>
            <CardContent className="p-0">
              <DataTable
                columns={columns}
                data={filtered}
                rowKey={(record) => record.id}
                empty={
                  <div className="flex min-h-[280px] items-center justify-center">
                    <EmptyState
                      compact
                      icon={PlugZap}
                      title={totalCount === 0 ? '暂无已注册插件' : '无匹配的插件'}
                      description={
                        totalCount === 0
                          ? '将插件注册到插件目录并重启服务后会显示在这里。'
                          : '尝试调整搜索关键词或切换插件类型筛选。'
                      }
                      action={
                        totalCount > 0 && hasActiveFilter ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSearch('');
                              setTypeFilter('all');
                            }}
                          >
                            清除筛选
                          </Button>
                        ) : undefined
                      }
                    />
                  </div>
                }
                aria-label="插件列表"
                containerClassName="rounded-none border-0 bg-transparent shadow-none"
              />
            </CardContent>
            {/* v10：页脚透明底、只用顶部 hairline 分组，文案保持「共 N 个 / 已启用 N 个 / 已加载 N 个 / 来自插件目录」 */}
            <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-transparent px-5 py-3.5 text-[12px] text-muted-foreground">
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                <span className="tabular-nums">{`共 ${totalCount} 个`}</span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-muted-foreground/45" />
                  {`已启用 ${enabledCount} 个`}
                </span>
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                  {`已加载 ${loadedCount} 个`}
                </span>
                {filtered.length !== totalCount && (
                  <span className="tabular-nums">{`当前显示 ${filtered.length} 个`}</span>
                )}
              </div>
              <span className="text-[12px] text-muted-foreground">来自插件目录</span>
            </CardFooter>
          </>
        )}
      </Card>

      <PluginDetailModal plugin={detailPlugin} onClose={() => setDetailPlugin(null)} />
    </div>
  );
}
