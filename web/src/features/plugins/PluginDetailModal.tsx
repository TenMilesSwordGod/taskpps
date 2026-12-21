import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { MarkdownContent } from '@/components/app/markdown-content';
import { pluginStatusInfo, pluginTypeInfo } from './pluginMeta';
import type { PluginResponse } from '@/types';
import { cn } from '@/lib/utils';
import { BookOpenText, PlugZap } from 'lucide-react';

interface PluginDetailModalProps {
  plugin: PluginResponse | null;
  onClose: () => void;
}

/**
 * v8 (2026-12): 把 typography 的 --tw-prose-* 颜色桥接到项目语义 token。
 *
 * 为什么在调用点补一层 utilities：@tailwindcss/typography 的 .prose 默认灰阶变量
 * 会盖掉 index.css 里 @layer components 的同名桥接（实测暗色下帮助正文仍是默认深灰），
 * 因此在 MarkdownContent 的 .prose 元素上直接挂 utilities 层自定义属性，
 * 保证插件帮助在浅/深主题下都跟随 --foreground / --muted-foreground / --terminal 等语义 token。
 */
const PROSE_TOKEN_CLASSES = [
  '[--tw-prose-body:var(--foreground)]',
  '[--tw-prose-headings:var(--foreground)]',
  '[--tw-prose-lead:var(--muted-foreground)]',
  '[--tw-prose-links:var(--link)]',
  '[--tw-prose-bold:var(--foreground)]',
  '[--tw-prose-counters:var(--muted-foreground)]',
  '[--tw-prose-bullets:var(--border)]',
  '[--tw-prose-hr:var(--border)]',
  '[--tw-prose-quotes:var(--foreground)]',
  '[--tw-prose-quote-borders:var(--border)]',
  '[--tw-prose-captions:var(--muted-foreground)]',
  '[--tw-prose-kbd:var(--foreground)]',
  '[--tw-prose-kbd-shadows:0_0_0]',
  '[--tw-prose-code:var(--foreground)]',
  '[--tw-prose-pre-code:var(--terminal-foreground)]',
  '[--tw-prose-pre-bg:var(--terminal)]',
  '[--tw-prose-th-borders:var(--border)]',
  '[--tw-prose-td-borders:var(--border)]',
].join(' ');

/**
 * v11 (2026-12-17): 创建时间统一为 `YYYY-MM-DD HH:mm:ss`（与运行/服务器页的等宽时间一致）。
 * 为什么不用 toLocaleString：不同浏览器/语言对斜杠、逗号、时区的输出不同，弹窗里会与全站 mono 时间风格割裂；
 * 这里用本地时区显式格式化，无第三方依赖；后端为 ISO8601 UTC 字符串，空值安全回退 '—'。
 */
function formatDateTime(iso: string | undefined | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * 插件详情弹窗（v4 2026-12 重设计；v10 2026-12-18 Apple × Linear 去 AI 感）
 *
 * 演进：
 * - v4：元数据中文化，未知类型/状态回退原文，帮助内容经 MarkdownContent 净化；
 * - v8：改用官方 Dialog + Badge 语义底 + DetailList；长帮助限制 85vh 可滚动；
 * - v11：统一稳定日期格式，帮助面板带标题栏；
 * - v10（本轮）：用户指出 v9 仍“非常 AI”。Apple/Linear 的详情不是彩色图标瓦片 + 多枚 Badge 拼装：
 *   改为单色类型图标 + 20px/600 安静标题，元数据用一组带 hairline 的 label/value 行，
 *   启用/运行状态只做「小色点 + 文字」（保留 Tooltip/描述与未知状态回退原文），
 *   帮助区只保留顶部 hairline + h3 + 净化 prose，不再套灰色面板/彩色底。
 *   保留字段、帮助净化、空帮助文案、关闭按钮与全部既有测试契约。
 */
export default function PluginDetailModal({ plugin, onClose }: PluginDetailModalProps) {
  const typeInfo = plugin ? pluginTypeInfo(plugin.type) : null;
  const statusInfo = plugin ? pluginStatusInfo(plugin.status) : null;
  const TypeIcon = typeInfo?.icon;

  return (
    <Dialog
      open={!!plugin}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[85vh] gap-6 overflow-y-auto sm:max-w-2xl">
        <DialogHeader className="gap-2">
          <div className="flex items-start gap-3 pr-8">
            {TypeIcon ? (
              <TypeIcon
                className="mt-0.5 size-[18px] shrink-0 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            ) : (
              <PlugZap
                className="mt-0.5 size-[18px] shrink-0 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <DialogTitle className="truncate text-[20px] leading-[1.2] font-semibold tracking-[-0.02em] text-foreground">
                {plugin?.name}
              </DialogTitle>
              <DialogDescription className="text-[13px] leading-relaxed">
                插件元数据与帮助信息。
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {plugin && (
          <>
            {/* v10：一组安静 hairline label/value 行取代 2 列 DetailList + Badge 拼接；
                label 12px muted，值 14px；长值可换行不溢出 */}
            <dl className="m-0 divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60">
              <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3 px-4 py-3">
                <dt className="text-[12px] leading-5 text-muted-foreground">类型</dt>
                <dd className="m-0 min-w-0 text-[14px] leading-5 text-foreground">
                  {typeInfo && TypeIcon ? (
                    <span className="inline-flex items-center gap-2">
                      <TypeIcon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                      {typeInfo.label}
                    </span>
                  ) : (
                    <span className="break-words text-muted-foreground">{plugin.type || '—'}</span>
                  )}
                </dd>
              </div>
              <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3 px-4 py-3">
                <dt className="text-[12px] leading-5 text-muted-foreground">版本</dt>
                <dd className="m-0 min-w-0 font-mono text-[13px] leading-5 tabular-nums text-foreground">
                  {plugin.version}
                </dd>
              </div>
              <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3 px-4 py-3">
                <dt className="text-[12px] leading-5 text-muted-foreground">启用</dt>
                <dd className="m-0 min-w-0">
                  <span className="inline-flex items-center gap-1.5 text-[14px] leading-5 text-foreground">
                    <span
                      aria-hidden="true"
                      className={cn(
                        'size-[7px] shrink-0 rounded-full',
                        plugin.enabled ? 'bg-success' : 'bg-muted-foreground/45',
                      )}
                    />
                    {plugin.enabled ? '已启用' : '已关闭'}
                  </span>
                </dd>
              </div>
              <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3 px-4 py-3">
                <dt className="text-[12px] leading-5 text-muted-foreground">运行状态</dt>
                <dd className="m-0 min-w-0">
                  {statusInfo ? (
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 text-[14px] leading-5',
                        statusInfo.textClass,
                      )}
                      title={statusInfo.description}
                    >
                      <span
                        aria-hidden="true"
                        className={cn('size-[7px] shrink-0 rounded-full', statusInfo.dotClass)}
                      />
                      {statusInfo.label}
                    </span>
                  ) : (
                    <span className="text-[14px] leading-5 text-muted-foreground">未知</span>
                  )}
                </dd>
              </div>
              <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-3 px-4 py-3">
                <dt className="text-[12px] leading-5 text-muted-foreground">创建时间</dt>
                <dd className="m-0 min-w-0 font-mono text-[12px] leading-5 tabular-nums text-muted-foreground">
                  {formatDateTime(plugin.created_at)}
                </dd>
              </div>
            </dl>

            {/* v10：帮助信息以 hairline 分隔 + h3 标题 + 净化 Markdown；无外层灰底卡片 */}
            <section className="flex flex-col gap-3 border-t border-border/60 pt-5">
              <div className="flex items-center gap-2">
                <BookOpenText
                  className="size-4 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <h3 className="text-[15px] leading-5 font-semibold tracking-[-0.01em] text-foreground">
                  帮助信息
                </h3>
              </div>
              <MarkdownContent
                content={plugin.help_msg}
                emptyText="(无帮助信息)"
                className={cn('text-[14px] leading-relaxed', PROSE_TOKEN_CLASSES)}
              />
            </section>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
