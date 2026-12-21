import { FileText } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { MarkdownContent } from '@/components/app/markdown-content';
import ResultSummary from './ResultSummary';
import type { ResultPageResponse } from '@/types';

interface ResultViewerProps {
  data: ResultPageResponse;
}

type SafeContent = { content: string; format: 'markdown' | 'html' };

/**
 * 执行结果查看器（原生结果摘要 + 插件产物 / Markdown 渲染）
 *
 * 迁移决策（v2, 2026-12）：
 * - 旧实现内联一份正则 sanitizeHtml 与 marked 解析，与 lib/markdown.ts 的白名单清洗重复且更弱；
 *   现在统一交给 MarkdownContent（内部走 markdownToSafeHtml/sanitizeHtml），
 *   组件内不再直接拼 dangerouslySetInnerHTML，也不再保留 marked 依赖调用；
 * - 颜色全部改用语义 token（border/foreground/muted/primary/secondary），去掉了 bg-white、border-gray-200、
 *   text-blue-500、bg-purple-50 等固定色，浅深主题自动适配；
 * - 旧版 Tooltip 替换为 shadcn Tooltip，且 Badge 触发元素补 tabIndex=0，键盘用户也能读到「替换/追加」说明。
 */
export default function ResultViewer({ data }: ResultViewerProps) {
  if (!data) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        暂无结果数据
      </div>
    );
  }

  const isMd = data.format === 'md';
  const isCollectorReplace = data.has_collector && data.collector_mode === 'replace';

  // 插件产物优先展示 HTML，其次 Markdown；空字符串视为未提供（MarkdownContent 也会二次清洗判空）
  const collectorHtml = data.collector_html ? data.collector_html : null;
  const collectorMd = data.collector_md ? data.collector_md : null;
  // v2 (2026-09): 老 result.json 无 collector_html/md 字段，回退旧的整段注入逻辑，
  // 保证历史运行记录仍能展示插件内容
  const isLegacyCollector =
    data.collector_html === undefined && data.collector_md === undefined;

  // 只有声明了插件输出时才渲染额外内容，避免默认结果页被重复注入
  let extraContent: SafeContent | null = null;
  if (data.has_collector) {
    if (collectorHtml) extraContent = { content: collectorHtml, format: 'html' };
    else if (collectorMd) extraContent = { content: collectorMd, format: 'markdown' };
    else if (isLegacyCollector) extraContent = { content: data.html_content, format: 'html' };
  }

  // 插件声明 replace 时只展示插件内容：旧实现只读 collector_html，这里额外支持 collector_md，
  // 避免仅提供 Markdown 的插件在 replace 模式下退回到后端默认 html_content。
  const replaceContent: SafeContent = collectorHtml
    ? { content: collectorHtml, format: 'html' }
    : collectorMd
      ? { content: collectorMd, format: 'markdown' }
      : { content: data.html_content, format: 'html' };

  return (
    <div className="flex h-full flex-col bg-card text-foreground">
      <div className="flex shrink-0 items-center border-b border-border px-5 py-3.5">
        <div className="flex items-center gap-2">
          <FileText strokeWidth={1.75} aria-hidden="true" className="size-4 text-muted-foreground" />
          <span className="text-[14px] font-semibold tracking-[-0.01em]">执行结果</span>
          {data.has_collector && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant="secondary" tabIndex={0} className="cursor-default">
                  {data.collector_mode === 'replace' ? 'Replaced' : 'Appended'}
                </Badge>
              </TooltipTrigger>
              <TooltipContent>
                {data.collector_mode === 'replace' ? '插件已替换默认结果' : '插件已追加到结果'}
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>
      <div className="flex-1 overflow-auto bg-card">
        {isMd ? (
          <div className="p-6">
            <MarkdownContent content={data.md_content} format="markdown" />
          </div>
        ) : isCollectorReplace ? (
          // 插件声明 replace 时尊重其输出：只展示插件内容
          <div className="p-6">
            <MarkdownContent content={replaceContent.content} format={replaceContent.format} />
          </div>
        ) : (
          <>
            <ResultSummary data={data} />
            {extraContent && (
              <div className="border-t border-border p-6">
                <MarkdownContent content={extraContent.content} format={extraContent.format} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
