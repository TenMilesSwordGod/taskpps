import type { ComponentType } from 'react';
import {
  BoxesIcon,
  CircleCheckIcon,
  CircleXIcon,
  GitBranchIcon,
  Layers,
  Link2Icon,
  ListChecksIcon,
  PackageIcon,
  PlayIcon,
  Puzzle,
  RotateCwIcon,
  ServerIcon,
  SquareIcon,
  TerminalIcon,
  TriangleAlertIcon,
  Workflow,
} from 'lucide-react';
import type { TaskYAML, TaskType } from '@/types';
import type { EditorNodeData } from './yamlToNodes';

/**
 * 工作流节点的「视觉语义」单一事实来源（v9 2026-12）
 *
 * 为什么集中：
 * - 旧实现里同一任务类型在节点、Palette、属性面板各维护一套图标/颜色；
 *   Palette 用 chart-1..5 五色、节点用 success/info/destructive 描边，导致同屏彩虹且与语义脱节；
 * - 重设计统一为「中性墨线图标 + 文字标签」，只有 Post 失败/成功等真实语义才使用语义色；
 * - 节点卡片、节点面板、属性面板 Sheet 头部共享这里的标签与图标，避免再次分叉。
 */
type IconComponent = ComponentType<{
  className?: string;
  strokeWidth?: number | string;
  'aria-hidden'?: boolean | 'true' | 'false';
}>;

export interface TaskTypeMeta {
  /** 类型短标签：卡片右上角与 Palette 使用同一套，保证同一概念同一名称 */
  label: string;
  /** 面板里的中文说明 */
  description: string;
  icon: IconComponent;
  /**
   * 画布图标分类色（v13 2026-12-21，n8n 式图标瓦片）
   * 为什么使用 chart token：n8n 画布靠节点图标色区分类型；v10 的中性单色图标在「图标瓦片」形态下
   * 缺少辨识度。复用已有 --chart-1..5 语义色板（浅/深主题成对），不新增硬编码颜色，也不滥用
   * success/destructive 状态色；命令节点保持前景墨色（最高频、最克制）。
   */
  colorClass: string;
}

export const TASK_TYPE_META: Record<string, TaskTypeMeta> = {
  // v23 (2026-12-22，用户反馈画布丑/要求按审美重做): 种子流水线以 CMD 为主，全黑图标让画布
  // 看起来像线框稿；n8n 默认节点图标是彩色的。高频 CMD 改用 chart-2 蓝（仍克制，不引入新色），
  // 由 96×96 白卡片承载，和灰色分组底拉开层次。
  command: { label: 'CMD', description: 'Shell 命令', icon: TerminalIcon, colorClass: 'text-chart-2' },
  steps: { label: 'STEPS', description: '多步骤脚本', icon: ListChecksIcon, colorClass: 'text-chart-2' },
  plugin: { label: 'PLUGIN', description: '插件任务', icon: Puzzle, colorClass: 'text-chart-4' },
  invoke: { label: 'INVOKE', description: '调用子任务', icon: Link2Icon, colorClass: 'text-chart-3' },
  git: { label: 'GIT', description: '代码拉取', icon: GitBranchIcon, colorClass: 'text-chart-4' },
  nexus: { label: 'NEXUS', description: '制品库操作', icon: PackageIcon, colorClass: 'text-chart-5' },
  ssh: { label: 'SSH', description: '远程命令', icon: ServerIcon, colorClass: 'text-chart-2' },
};

const FALLBACK_TASK_TYPE: TaskTypeMeta = {
  label: 'TASK',
  description: '任务',
  icon: BoxesIcon,
  colorClass: 'text-muted-foreground',
};

export function taskTypeMeta(taskType?: string): TaskTypeMeta {
  return (taskType && TASK_TYPE_META[taskType]) || FALLBACK_TASK_TYPE;
}

/** 推断任务类型：与 yamlToNodes 保持同一优先级（invoke > steps > plugin > git > nexus > command） */
export function inferTaskType(task: TaskYAML | undefined): TaskType {
  if (!task) return 'command';
  // 2026-12-23：与后端 TaskYAML.get_task_type 对齐，空配置字段（plugin: '' 等）也算已声明类型，
  // 否则新建的 PLUGIN/STEPS 节点会在重载后被推断回 CMD。
  if (task.invoke != null) return 'invoke';
  if (task.steps != null) return 'steps';
  if (task.plugin != null) return 'plugin';
  if (task.git != null) return 'git';
  if (task.nexus != null) return 'nexus';
  return 'command';
}

/**
 * 任务卡片的第二行摘要。
 * 为什么不再 `slice(0, 20)`：硬截断没有省略号，用户以为命令就是那么短；
 * 现在返回完整文本，由节点用 CSS ellipsis + title 承载溢出，既不丢信息也能看出被截断。
 */
export function taskSummary(task: TaskYAML | undefined, taskType?: string): string {
  if (!task) return '';
  switch (taskType) {
    case 'invoke':
      return `invoke ${task.invoke?.task ?? ''}`.trim();
    case 'steps':
      return `${Array.isArray(task.steps) ? task.steps.length : 0} 个步骤`;
    case 'plugin':
      return task.plugin ? `plugin ${task.plugin}` : 'plugin';
    case 'git':
      return task.git ? `git ${task.git.repo}` : 'git';
    case 'nexus':
      return task.nexus ? `nexus ${task.nexus.action}` : 'nexus';
    case 'ssh':
      return task.host ? `ssh ${task.host}` : 'ssh';
    default:
      // v2 (2026-12-23): 与 nodeHover 同步做类型防御，避免 command 为数字时调用 .trim 抛错。
      return (
        (typeof task.command === 'string' ? task.command.trim() : '') ||
        (Array.isArray(task.commands) ? task.commands.join(' && ') : '') ||
        '未配置命令'
      );
  }
}

export const POST_VARIANT_META = {
  on_fail: {
    tag: '失败时',
    icon: CircleXIcon,
    // v9 (2026-12): 独立 critique W4 要求画布静态结构色 ≤2 种（中性 + 单一墨蓝强调），
    // Post 变体不再使用 success/destructive 红绿装饰，改用中性标签 + 区分性图标 + 中文文案；
    // 语义由「失败时 / 成功时 / 始终」文字与图标承载，不靠颜色。
    chipClass: 'bg-muted text-muted-foreground',
    // v13 (2026-12-21): n8n 式图标瓦片用分类色区分三种 Post 分支（仍复用 chart token，不引入新色）
    colorClass: 'text-chart-5',
  },
  on_success: {
    tag: '成功时',
    icon: CircleCheckIcon,
    chipClass: 'bg-muted text-muted-foreground',
    colorClass: 'text-chart-3',
  },
  always: {
    tag: '始终',
    icon: RotateCwIcon,
    chipClass: 'bg-muted text-muted-foreground',
    colorClass: 'text-chart-4',
  },
} as const;

export interface NodeIdentity {
  icon: IconComponent;
  /** 属性面板头部显示的类型标识 */
  label: string;
}

/**
 * 属性面板 / 选中态的节点身份。
 * 为什么按节点类型给不同图标而不是统一一个方块：Sheet 头部是用户确认「我在改谁」的第一眼，
 * 类型图标 + 标签与画布卡片保持同一套视觉语言。
 */
export function nodeIdentity(nodeType: string | undefined, data?: EditorNodeData): NodeIdentity {
  switch (nodeType) {
    case 'editorTask': {
      const meta = taskTypeMeta(data?.taskType || inferTaskType(data?.task));
      return { icon: meta.icon, label: `任务 · ${meta.label}` };
    }
    case 'editorPostChild': {
      const variant = data?.postVariant || 'on_fail';
      const meta = POST_VARIANT_META[variant];
      return { icon: meta.icon, label: `Post · ${meta.tag}` };
    }
    case 'editorSubPipeline':
      return { icon: Layers, label: '子流水线' };
    case 'editorPostParent':
      return { icon: TriangleAlertIcon, label: 'Post 容器' };
    case 'editorPipeline':
      return { icon: Workflow, label: '流水线' };
    case 'editorStartEnd':
      return data?.variant === 'end'
        ? { icon: SquareIcon, label: '结束节点' }
        : { icon: PlayIcon, label: '开始节点' };
    default:
      return { icon: BoxesIcon, label: '节点' };
  }
}
