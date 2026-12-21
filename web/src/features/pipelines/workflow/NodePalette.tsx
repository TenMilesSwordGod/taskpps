import { DragEvent, useState, useCallback } from 'react';
import {
  CircleCheckIcon,
  CircleXIcon,
  GripVerticalIcon,
  Layers,
  PlayIcon,
  RotateCwIcon,
  SquareIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { SearchField } from '@/components/app/search-field';
import { TASK_TYPE_META } from './nodeMeta';

/**
 * 右侧节点面板 — 可拖拽节点库（v10 2026-12，对齐 GitHub Actions / Railway 侧栏列表）
 *
 * 为什么改：
 * - 参考 GHA Actions 侧栏：窄（220–240px）、平直细边、扁平搜索、分组行 32–36px、
 *   以「图标 + 名称」的列表行表达节点，而不是 12 张带大图标瓦片/两行说明的气球卡；
 * - 图标统一墨线中性（仅失败后/成功后保留区分性图标形状，不用红绿颜色），hover 才点亮为墨蓝；
 * - 搜索/清空按钮的可访问名称、分类折叠/展开、默认全部展开、拖拽 dataTransfer 协议保持不变；
 * - 搜索无结果时给出明确空态提示与可尝试关键字，分类标题仍保留方便修改搜索词。
 * v12 (2026-12-18，第五轮 Apple × Vercel/Linear 去 AI 感)：
 *   - 面板改为玻璃/安静侧栏（bg-card/80 + backdrop-blur-xl），标题 15/600，说明 12.5 muted；
 *   - 搜索统一用公共 SearchField（胶囊轨道、可清除）；节点行去掉小 icon 底色瓦片，只保留 14px 单色
 *     Lucide 图标 + 13px 名称，hover 用中性 accent；拖拽手柄只在 hover 出现；无匹配提示去掉虚线框。
 *   - 原有搜索/清空/分类折叠/拖拽协议与 aria 名称完全保留。
 */
interface DraggableCardProps {
  type: string;
  nodeType: string;
  label: string;
  description: string;
  icon: React.ReactNode;
}

function DraggableCard({ type, nodeType, label, description, icon }: DraggableCardProps) {
  const handleDragStart = useCallback(
    (event: DragEvent) => {
      event.dataTransfer.setData('application/reactflow-type', type);
      event.dataTransfer.setData('application/reactflow-node-type', nodeType);
      event.dataTransfer.setData('application/reactflow-label', label);
      event.dataTransfer.effectAllowed = 'move';
    },
    [type, nodeType, label],
  );

  return (
    <div
      draggable
      onDragStart={handleDragStart}
      title={`${label} · ${description}`}
      /* v13 (2026-12-21，n8n 式节点面板)：恢复 28px 图标瓦片 + 名称/说明两行，hover 显示拖拽手柄 */
      className="group flex min-h-11 cursor-grab items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-foreground select-none transition-colors hover:bg-accent active:cursor-grabbing active:bg-accent"
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/30 text-muted-foreground transition-colors group-hover:border-border group-hover:text-foreground">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium leading-5">{label}</span>
        <span className="block truncate text-[11.5px] leading-4 text-muted-foreground">{description}</span>
      </span>
      <GripVerticalIcon
        className="size-3.5 shrink-0 text-muted-foreground/50 opacity-0 transition-opacity group-hover:opacity-100"
        aria-hidden="true"
      />
    </div>
  );
}

/** 图标尺寸 class：交给 Tailwind 语义 token，避免内联样式 */
const PALETTE_ICON_CLASS = 'size-3.5';

interface NodeCategory {
  key: string;
  label: string;
  cards: DraggableCardProps[];
}

export default function NodePalette() {
  const [search, setSearch] = useState('');

  const filterCards = (cards: DraggableCardProps[]) => {
    if (!search) return cards;
    const lower = search.toLowerCase();
    return cards.filter(c => c.label.toLowerCase().includes(lower) || c.description.toLowerCase().includes(lower));
  };

  // v10 (2026-12): 全部单色墨线图标（包括 Post 变体），不再使用红绿/多色图标墙
  const flowCards: DraggableCardProps[] = filterCards([
    { type: 'startEnd', nodeType: 'startend', label: 'Start', description: '流程开始', icon: <PlayIcon className={PALETTE_ICON_CLASS} aria-hidden="true" /> },
    { type: 'startEnd', nodeType: 'startend', label: 'End', description: '流程结束', icon: <SquareIcon className={PALETTE_ICON_CLASS} aria-hidden="true" /> },
  ]);

  const containerCards: DraggableCardProps[] = filterCards([
    { type: 'subpipeline', nodeType: 'subpipeline', label: 'SubPipeline', description: '子流水线容器', icon: <Layers className={PALETTE_ICON_CLASS} strokeWidth={1.75} aria-hidden="true" /> },
    { type: 'post_parent', nodeType: 'post_parent', label: 'Post 父容器', description: '后置动作容器', icon: <TriangleAlertIcon className={PALETTE_ICON_CLASS} aria-hidden="true" /> },
  ]);

  const atomicCards: DraggableCardProps[] = filterCards([
    // v15 (2026-12-21，组件实测): v13 起 Task 为单瓦片任务，不能再当容器嵌套原子节点；
    // 移到「基础任务」并改文案「通用任务」，与 CMD/STEP/PLUGIN/INVOKE 一样直接落入 SubPipeline。
    { type: 'task', nodeType: 'task', label: 'Task', description: '通用任务', icon: <TASK_TYPE_META.command.icon className={PALETTE_ICON_CLASS} aria-hidden="true" /> },
    { type: 'task', nodeType: 'task_atomic_cmd', label: 'CMD', description: '命令执行', icon: <TASK_TYPE_META.command.icon className={PALETTE_ICON_CLASS} aria-hidden="true" /> },
    { type: 'task', nodeType: 'task_atomic_step', label: 'STEP', description: '步骤执行', icon: <TASK_TYPE_META.steps.icon className={PALETTE_ICON_CLASS} aria-hidden="true" /> },
    { type: 'task', nodeType: 'task_atomic_plugin', label: 'PLUGIN', description: '插件', icon: <TASK_TYPE_META.plugin.icon className={PALETTE_ICON_CLASS} aria-hidden="true" /> },
    { type: 'task', nodeType: 'task_atomic_invoke', label: 'INVOKE', description: '调用', icon: <TASK_TYPE_META.invoke.icon className={PALETTE_ICON_CLASS} aria-hidden="true" /> },
  ]);

  const postCards: DraggableCardProps[] = filterCards([
    { type: 'post_child', nodeType: 'post_child_on_fail', label: '失败后', description: '失败时触发', icon: <CircleXIcon className={PALETTE_ICON_CLASS} aria-hidden="true" /> },
    { type: 'post_child', nodeType: 'post_child_on_success', label: '成功后', description: '成功时触发', icon: <CircleCheckIcon className={PALETTE_ICON_CLASS} aria-hidden="true" /> },
    { type: 'post_child', nodeType: 'post_child_always', label: '始终', description: '始终触发', icon: <RotateCwIcon className={PALETTE_ICON_CLASS} aria-hidden="true" /> },
  ]);

  const categories: NodeCategory[] = [
    { key: 'flow', label: '流程控制', cards: flowCards },
    { key: 'container', label: '容器', cards: containerCards },
    { key: 'atomic', label: '基础任务', cards: atomicCards },
    { key: 'post', label: 'Post 处理', cards: postCards },
  ];

  const totalMatched = categories.reduce((sum, category) => sum + category.cards.length, 0);

  return (
    <aside
      aria-label="节点面板"
      className="flex h-full w-[252px] shrink-0 flex-col border-r border-border/70 bg-card/80 backdrop-blur-xl [&_svg.lucide]:stroke-[1.75]"
    >
      {/* v8 (2026-12): 面板标题与搜索对齐官方 Card/InputGroup 语言；
          v12 (2026-12-18): 标题 15/600、说明 12.5 muted，与 Apple/Linear inspector 层级一致；
          v13 (2026-12-21，n8n 式编辑器)：面板移到画布左侧，作为 n8n 左栏节点选择面板 */}
      <div className="border-b border-border/60 px-5 pb-4 pt-5">
        <h2 className="text-[15px] font-semibold leading-5 tracking-[-0.015em] text-foreground">节点面板</h2>
        <p className="mt-1 text-[12.5px] leading-5 text-muted-foreground">
          拖拽到画布或容器内添加
        </p>
      </div>

      <div className="px-4 py-3">
        <SearchField
          value={search}
          onValueChange={setSearch}
          placeholder="搜索节点..."
          aria-label="搜索节点"
          clearLabel="清空搜索"
          className="w-full"
        />
      </div>

      {/* 分组列表：分类行紧凑、节点行 44px 图标瓦片列表（n8n 节点选择器语义） */}
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {search && totalMatched === 0 && (
          <div
            role="status"
            className="mx-2 mb-2 rounded-xl bg-muted/50 px-3 py-2.5 text-xs leading-5 text-muted-foreground"
          >
            没有匹配「{search}」的节点，试试 CMD、SubPipeline 或 失败后。
          </div>
        )}
        <Accordion
          type="multiple"
          defaultValue={['flow', 'container', 'atomic', 'post']}
          className="w-full"
        >
          {categories.map((category) => (
            <AccordionItem key={category.key} value={category.key} className="border-b-0">
              <AccordionTrigger className="px-2 py-1.5 text-[12px] font-medium text-muted-foreground hover:text-foreground hover:no-underline">
                <span>{category.label}</span>
              </AccordionTrigger>
              <AccordionContent className="pb-0.5">
                <div className="flex flex-col">
                  {category.cards.map((c) => (
                    <DraggableCard key={`${category.key}-${c.label}`} {...c} />
                  ))}
                </div>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </aside>
  );
}
