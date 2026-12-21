import { BellRing, SquareTerminal, Zap, type LucideIcon } from 'lucide-react';

/**
 * 插件类型/运行状态展示元数据（v4 2026-12 重写）
 *
 * 为什么重写：
 * - 后端真实数据里类型同时存在 `TriggerPlugin`（Python 类名）与 `executor`（插件清单里的
 *   小写运行时类型），旧映射只认三个 PascalCase 键，导致表格直接露出 `executor` 英文；
 *   状态又直接显示 `loaded` / `db_only`，与中文界面割裂；
 * - 现在把类型归一为 trigger / notifier / executor 三组（大小写与别名都兼容），
 *   统一输出中文标签；未知类型安全回退原文。
 * - 状态映射为中文 + 语义色点 + 解释文案（tooltip），未知值回退原文并弱化样式，
 *   不猜测含义、不丢弃原始信息用于排查。
 * - 类型是分类不是状态：统一用中性图标 + 中文文本，不再给某一种类型上强调色胶囊。
 */
export type PluginTypeKey = 'trigger' | 'notifier' | 'executor';

export interface PluginTypeInfo {
  key: PluginTypeKey;
  label: string;
  icon: LucideIcon;
}

export const PLUGIN_TYPE_META: Record<PluginTypeKey, PluginTypeInfo> = {
  trigger: { key: 'trigger', label: '触发器', icon: Zap },
  notifier: { key: 'notifier', label: '通知器', icon: BellRing },
  executor: { key: 'executor', label: '执行器', icon: SquareTerminal },
};

/** 类型筛选项顺序：全部 + 三类（与旧界面顺序一致） */
export const PLUGIN_TYPE_ORDER: PluginTypeKey[] = ['trigger', 'notifier', 'executor'];

const TYPE_ALIASES: Record<string, PluginTypeKey> = {
  triggerplugin: 'trigger',
  trigger: 'trigger',
  trigger_plugin: 'trigger',
  notifierplugin: 'notifier',
  notifier: 'notifier',
  notifier_plugin: 'notifier',
  executorplugin: 'executor',
  executor: 'executor',
  executor_plugin: 'executor',
};

/** 把后端各种类型写法归一为三类；未知返回 null（调用方回退原始字符串） */
export function normalizePluginType(type: string | undefined | null): PluginTypeKey | null {
  if (!type) return null;
  const key = type.trim().toLowerCase();
  return TYPE_ALIASES[key] ?? null;
}

/** 类型展示信息：已知类型返回中文标签 + 中性图标，未知返回 null */
export function pluginTypeInfo(type: string | undefined | null): PluginTypeInfo | null {
  const key = normalizePluginType(type);
  return key ? PLUGIN_TYPE_META[key] : null;
}

interface PluginStatusMeta {
  label: string;
  dotClass: string;
  textClass: string;
  /** v8 (2026-12): 官方 Badge 语义淡底（列表/详情统一用 Badge 展示状态，不再手写色点文本） */
  badgeClass: string;
  description: string;
}

const STATUS_FALLBACK: Omit<PluginStatusMeta, 'label' | 'description'> = {
  dotClass: 'bg-muted-foreground/50',
  textClass: 'text-muted-foreground',
  badgeClass: 'bg-muted text-muted-foreground',
};

export const PLUGIN_STATUS_META: Record<string, PluginStatusMeta> = {
  loaded: {
    label: '已加载',
    dotClass: 'bg-success',
    textClass: 'text-foreground',
    badgeClass: 'bg-success/10 text-success',
    description: '插件已加载到运行时，可被流水线使用',
  },
  crashed: {
    label: '已崩溃',
    dotClass: 'bg-destructive',
    textClass: 'text-destructive',
    badgeClass: 'bg-destructive/10 text-destructive',
    description: '插件运行时进程异常退出，请检查插件日志',
  },
  db_only: {
    label: '仅数据库登记',
    dotClass: 'bg-warning',
    textClass: 'text-muted-foreground',
    badgeClass: 'bg-warning/10 text-warning',
    description: '数据库中有插件记录，但当前未加载到运行时',
  },
  unloaded: {
    label: '未加载',
    ...STATUS_FALLBACK,
    description: '插件文件存在但当前未加载到运行时',
  },
  disabled: {
    label: '已停用',
    ...STATUS_FALLBACK,
    description: '插件已停用，不会参与执行',
  },
  unknown: {
    label: '未知',
    ...STATUS_FALLBACK,
    description: '后端未返回可识别的运行状态',
  },
};

export interface PluginStatusInfo {
  /** 规范化后的状态键（未知值为原文） */
  key: string;
  label: string;
  dotClass: string;
  textClass: string;
  /** v8 (2026-12): 对应官方 Badge 的语义色 class（未知值回退中性 muted） */
  badgeClass: string;
  description: string;
  /** 是否命中内置映射；false 表示走原文安全回退 */
  known: boolean;
}

/** 状态展示信息：已知状态给中文 + 解释；未知值保留原文并弱化，不伪造含义 */
export function pluginStatusInfo(status: string | undefined | null): PluginStatusInfo {
  const raw = (status ?? '').trim();
  if (!raw) return { key: 'unknown', ...PLUGIN_STATUS_META.unknown, known: true };
  const meta = PLUGIN_STATUS_META[raw] ?? PLUGIN_STATUS_META[raw.toLowerCase()];
  if (meta) {
    return { key: raw.toLowerCase(), ...meta, known: true };
  }
  return {
    key: raw,
    label: raw,
    ...STATUS_FALLBACK,
    description: `未识别的运行状态：${raw}`,
    known: false,
  };
}

/**
 * 提取插件帮助首段纯文本，作为表格名称下的单行摘要（不新增/虚构数据）。
 * 为什么：插件表格较空，帮助内容真实存在；摘要可提供「这个插件做什么」，
 * 但要先去掉 Markdown 标题/代码围栏/行内标记，避免表格里露出 `##` 等原始符号。
 * 若只有标题行则回退标题文字；无帮助返回空串。
 */
export function summarizePluginHelp(helpMsg: string | undefined | null): string {
  if (!helpMsg) return '';
  const lines = helpMsg.split('\n').map((line) => line.trim()).filter(Boolean);
  for (const line of lines) {
    if (line.startsWith('#') || line.startsWith('```')) continue;
    const plain = line
      .replace(/^[-*+]\s+/, '')
      .replace(/[`*_>#]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (plain) return plain;
  }
  const heading = lines.find((line) => line.startsWith('#'));
  return heading ? heading.replace(/^#+\s*/, '').trim() : '';
}
