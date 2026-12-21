import { ChevronLeft, CircleHelp, Expand, FileCode2, Minus, Shrink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import ExamplePipelineView from './ExamplePipelineView'
import VariableReference from './VariableReference'

interface HelpPanelProps {
  minimized: boolean
  onToggleMinimized: () => void
  maximized?: boolean
  onToggleMaximized?: () => void
}

/**
 * 帮助面板（v2 2026-12 迁移到 shadcn Tabs/Tooltip/Button）
 *
 * 为什么保持 data-testid 与 inline width：
 * - 宽高由父级画布并排布局决定（40px 收起标签条 / 320px 展开侧栏 / 70vw 最大化），
 *   是既有测试与性能布局契约，不改成 Tailwind 断点尺寸；
 * - Tabs 使用 Radix Tabs（role=tab/tabpanel），比 AntD Tabs 更贴近原生可访问语义；
 * - 图标按钮补 aria-label（skill 规则），Tooltip 作为视觉提示不承担唯一语义。
 *
 * v4 (2026-12，第二轮视觉重设计 · 对齐 Vercel/GitHub 侧栏语言)：
 * - 收起态从「孤零零一个小问号」改为整高窄边 tab：Help 线图标 + 垂直「帮助」文字 + 左拉把手，
 *   40px 宽度与 data-testid/aria-label 契约保持不变，用户一眼能发现并能推断点击会展开；
 * - 展开态从 480px 收到 320px 平直侧栏（1px 发丝边 + 8px 圆角、无阴影），
 *   在大画布旁只占必要宽度，和 YAML 编辑器/画布卡片采用同一套表面规则；
 * - 文案保持克制：标题只写「帮助」，不再堆说明。
 *
 * v8 (2026-12，回到 shadcn 官方组件语言)：
 * - 为什么重写外壳：v4 的 rounded-lg border 自创平直侧栏不是官方卡片语言；改为父级 <aside>
 *   保持 40px/320px/70vw 宽度契约，内部用官方 Card（rounded-xl + ring-1 ring-foreground/10）；
 * - 收起态改用官方 Button variant=outline（h-full flex-col），不再手写 hover/焦点环；
 * - Tabs 改用官方默认（muted）胶囊 TabsList 铺满侧栏宽度，替代 line 变体在细窄侧栏里
 *   被裁切的下划线；内容区用官方 ScrollArea 承载，避免长示例撑破卡片；
 * - 所有 testid/aria（展开 Help 面板、最大化、收起、示例 Pipeline、变量参考）逐字保留。
 * v12 (2026-12-18，第五轮 Apple × Vercel/Linear 去 AI 感)：卡片跟 v10 圆角/表面；收起态为 40px
 * 竖向玻璃胶囊（rounded-2xl + bg-card/80），标题 15/600、图标 16 单色 muted；Tabs 继承官方胶囊分段。
 */
export default function HelpPanel({
  minimized,
  onToggleMinimized,
  maximized = false,
  onToggleMaximized,
}: HelpPanelProps) {
  if (minimized) {
    return (
      <Button
        type="button"
        variant="outline"
        data-testid="help-panel-minimized"
        aria-label="展开 Help 面板"
        title="展开帮助面板"
        onClick={onToggleMinimized}
        style={{ width: 40 }}
        className="group h-full shrink-0 flex-col gap-2.5 rounded-2xl border-border/70 bg-card/80 px-0 py-3 text-muted-foreground backdrop-blur-xl hover:bg-accent hover:text-foreground [&_svg.lucide]:stroke-[1.75]"
      >
        <CircleHelp aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
        {/* v4 (2026-12): 用两个显式行堆叠「帮/助」而不是 CSS vertical-rl ——
            vertical-rl 在 40px 窄按钮里实测第二个字被裁切；拆成两行后任何字体下都完整可读 */}
        <span
          aria-hidden="true"
          className="flex flex-col items-center gap-0.5 text-xs leading-none font-medium"
        >
          <span>帮</span>
          <span>助</span>
        </span>
        <ChevronLeft
          aria-hidden="true"
          className="mt-auto size-3.5 shrink-0 opacity-60 transition-transform group-hover:-translate-x-0.5"
        />
      </Button>
    );
  }

  return (
    <aside
      data-testid="help-panel-expanded"
      aria-label="帮助"
      className="flex h-full shrink-0 [&_svg.lucide]:stroke-[1.75]"
      style={{ width: maximized ? '70vw' : 320 }}
    >
      <Card className="flex h-full min-h-0 w-full flex-col gap-0 overflow-hidden py-0">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 px-4">
          <span className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em] text-foreground">
            <CircleHelp aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            帮助
          </span>
          <div className="flex items-center gap-0.5">
            {onToggleMaximized && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    data-testid="help-panel-maximize-btn"
                    aria-label={maximized ? '还原默认宽度' : '最大化'}
                    className="text-muted-foreground hover:text-foreground"
                    onClick={onToggleMaximized}
                  >
                    {maximized ? (
                      <Shrink aria-hidden="true" />
                    ) : (
                      <Expand aria-hidden="true" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="left">{maximized ? '还原' : '最大化'}</TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  data-testid="help-panel-minimize-btn"
                  aria-label="收起"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={onToggleMinimized}
                >
                  <Minus aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="left">收起</TooltipContent>
            </Tooltip>
          </div>
        </div>

        <Tabs defaultValue="example" className="flex min-h-0 flex-1 flex-col gap-0">
          <div className="shrink-0 border-b border-border/60 px-3 py-2.5">
            <TabsList className="w-full">
              <TabsTrigger value="example" className="flex-1">
                <FileCode2 aria-hidden="true" className="size-3.5" strokeWidth={1.75} /> 示例 Pipeline
              </TabsTrigger>
              <TabsTrigger value="variables" className="flex-1">
                <CircleHelp aria-hidden="true" className="size-3.5" strokeWidth={1.75} /> 变量参考
              </TabsTrigger>
            </TabsList>
          </div>
          <ScrollArea className="min-h-0 flex-1">
            <TabsContent value="example" className="p-4">
              <ExamplePipelineView />
            </TabsContent>
            <TabsContent value="variables" className="p-4">
              <VariableReference />
            </TabsContent>
          </ScrollArea>
        </Tabs>
      </Card>
    </aside>
  );
}
