import { lazy, Suspense, useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Boxes,
  ChevronDown,
  Code,
  Copy,
  Download,
  FileImage,
  Loader2,
  Play,
  Save,
  Terminal,
  TriangleAlert,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { EmptyState } from '@/components/app/empty-state';
import { PageLoader } from '@/components/app/page-loader';
import { SubmitButton } from '@/components/app/submit-button';
import {
  usePipelineById,
  usePipelineByFile,
  useSavePipelineById,
  useSavePipelineByFile,
  usePipelines,
} from '@/api/pipelines';
import type { YamlEditorRef, VariableHoverData } from './YamlEditor';
// v14 (2026-12): CodeMirror 体积大（editor-vendor ~378KB 原始 / 125KB gzip），且仅打开 YAML
// 编辑器时才需要；改为按需动态导入，查看画布/运行历史等首屏不再承担编辑器解析与下载成本。
// 用与单测 mock 相同的别名路径，保证 vi.mock('@/features/pipelines/YamlEditor') 仍命中。
const YamlEditor = lazy(() => import('@/features/pipelines/YamlEditor'));
const preloadYamlEditor = () => {
  void import('@/features/pipelines/YamlEditor');
};

/** YAML 编辑器加载中的占位（保持卡片高度，避免打开时布局塌陷） */
function YamlEditorFallback() {
  return <PageLoader className="min-h-0 flex-1" label="YAML 编辑器加载中…" />;
}
import { HelpPanel } from './HelpPanel';
import TriggerRunModal from '@/components/TriggerRunModal';
import PipelineBreadcrumb from '@/components/PipelineBreadcrumb';
import { DEFAULT_PROJECT_SLUG } from './pipelinePaths';
import { exportAsPng, exportAsSvg, copyToClipboard } from '@/utils/exportImage';
import { useAppStore } from '@/stores/appStore';
import { parseYamlToPipeline, pipelineToYaml } from '@/utils/yamlParser';
import type { PipelineDetail, ValidationError } from '@/types';
import { buildVariableIndex, type AgentVariableSource, type CredentialVariableSource } from '@/utils/yamlVariables';
import { useIsAdmin } from '@/hooks/useIsAdmin';
import { useAgentsWithConfig } from '@/api/agents';
import { useCredentials } from '@/api/credentials';
import WorkflowEditor, { type WorkflowEditorRef } from './workflow/WorkflowEditor';
import NodePalette from './workflow/NodePalette';
import PropertyPanel from './workflow/PropertyPanel';
import { nodesToYaml } from './workflow/nodesToYaml';
import { yamlToNodes } from './workflow/yamlToNodes';
import type { EditorNodeData, EditorEdgeData } from './workflow/yamlToNodes';
import type { Node, Edge } from '@xyflow/react';
import { cn } from '@/lib/utils';
import { usePipelineExecution } from './usePipelineExecution';
import { buildRunNodeStates } from './executionRunStates';
import ExecutionLogDialog from '@/features/runs/ExecutionLogDialog';

// v2 (2026-07): issue #195 补充 — 非法 pipeline 无 definition_id
// 通过 _file_/* 路由参数获取文件路径，从文件系统加载原始 YAML
// 画布区域显示错误 banner，编辑器展示原始 YAML 供用户修改

/**
 * 待确认的高风险动作（2026-12 迁移）
 *
 * 为什么改成受控确认状态而不是 AntD Modal.confirm：
 * - Modal.confirm 是命令式全局单例，React 19 下静态调用不再渲染（旧测试已暴露），
 *   且销毁时机不受页面卸载控制；改用 foundation 的 ConfirmDialog（AlertDialog）
 *   后由页面状态统一管理，关闭/取消/确认都走同一套可访问交互。
 */
// v17 (2026-12-21，用户反馈「N8N 不需要专门的编辑模式」): 页面直接进入编辑态，不再有退出编辑确认，
// PendingConfirm 只保留文件模式关闭脏编辑器确认与「有未保存修改仍触发运行」确认。
// v2 (2026-12-23): 新增 leave-with-dirty —— SPA 点击链接离开时未保存草稿的确认，
// 与 beforeunload 守卫行为一致（旧实现只在整页刷新时拦截，点面包屑/侧栏直接丢稿）。
type PendingConfirm = 'discard-yaml' | 'trigger-with-dirty' | 'leave-with-dirty';

/**
 * v15 (2026-12-21，用户反馈「编辑模式和 YAML 编辑器应该合起来」)：
 * 编辑模式内的两种工作区。画布编辑与 YAML 文本编辑不再分成两个入口/两套保存，
 * 而是同一编辑模式下的互斥工作区，共享同一份草稿、dirty 与离开守卫。
 * v16 (2026-12-21，用户反馈「就不能一边看画布 一边编辑渲染吗？」)：
 * 互斥分段工作区改为画布 + YAML 并排同时可见（YAML 面板可折叠），
 * 因此不再需要 EditTab 类型；此段保留记录设计演进。
 */

const CONFIRM_COPY: Record<
  PendingConfirm,
  { title: string; description: string; confirmLabel: string; cancelLabel: string }
> = {
  'discard-yaml': {
    title: '放弃未保存的 YAML 修改？',
    description: '关闭编辑器将丢失未保存的内容。',
    confirmLabel: '放弃并关闭',
    cancelLabel: '继续编辑',
  },
  'trigger-with-dirty': {
    // v15 (2026-12): 编辑模式合并 YAML 后，未保存修改可能来自画布或 YAML 任一面，文案不再只说画布
    title: '存在未保存的修改',
    description: '本次运行将使用服务器上最近保存的版本，画布与 YAML 中未保存的修改不会被包含。',
    confirmLabel: '仍要运行',
    cancelLabel: '返回保存',
  },
  'leave-with-dirty': {
    title: '离开此页面将丢失未保存修改',
    description: '画布与 YAML 中尚未保存的修改会被丢弃，确定要离开吗？',
    confirmLabel: '放弃并离开',
    cancelLabel: '继续编辑',
  },
};

/**
 * v2 (2026-12-23，swarm A7 修复): 判断画布内容是否真的变化时，不能再直接比较
 * pipelineToYaml 字符串 —— 后端模型字段顺序与用户 YAML 原文顺序不同（如 retry 在
 * depends_on 前/后），首次只加注释就会误判为结构变化并重挂画布、重置 fitView。
 * 用按键排序的稳定序列化做语义比较，真正写回 YAML 时仍使用 pipelineToYaml。
 */
function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** 判断空对象（用于忽略默认值/空 config 造成的无意义差异） */
function isEmptyRecord(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0;
}

/**
 * v2 (2026-12-23，swarm A7 根治): 在比较「画布内容是否变化」前归一化默认值。
 * 为什么需要：后端模型总是带默认值（retry:0 / env:{} / on_failure:fail /
 * execution_strategy:sequential / config 默认块），而用户 YAML 原文通常省略它们；
 * 首次只改注释时两者语义完全一致，却会被误判为变化并重挂画布、重置 fitView。
 * 这里只用于比较，真正写回 YAML 时仍保留用户/画布的真实字段。
 */
function normalizeForCompare(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => normalizeForCompare(item));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      if (raw === undefined || raw === null) continue;
      if (key === 'retry' && raw === 0) continue;
      if (key === 'env' && isEmptyRecord(raw)) continue;
      if (key === 'depends_on' && Array.isArray(raw) && raw.length === 0) continue;
      if (key === 'artifacts' && Array.isArray(raw) && raw.length === 0) continue;
      if (key === 'on_failure' && raw === 'fail') continue;
      if (key === 'execution_strategy' && raw === 'sequential') continue;
      if ((key === 'config' || key === 'options' || key === 'post') && isEmptyRecord(raw)) continue;
      if (key === 'params' && isEmptyRecord(raw)) continue;
      const normalized = normalizeForCompare(raw);
      if ((key === 'config' || key === 'options') && isEmptyRecord(normalized)) continue;
      if (Array.isArray(normalized) && normalized.length === 0 && !['steps', 'tasks', 'pipelines'].includes(key)) {
        continue;
      }
      out[key] = normalized;
    }
    return out;
  }
  return value;
}

/** 流水线详情页 */
export default function PipelineDetailPage() {
  const { projectId, definitionId } = useParams<{ projectId: string; definitionId: string }>();
  // v13 (2026-12，多级路由): 缺省项目在 URL 中用 _default 占位；API 侧没有该 project_id，按“不按项目过滤”处理。
  // 这样从 /pipelines/_default 进入的流水线详情不会把 _default 当成真实项目 id 发给后端。
  const isDefaultProject = projectId === DEFAULT_PROJECT_SLUG;
  const apiProjectId = isDefaultProject ? undefined : projectId;
  const metaProjectId = isDefaultProject ? null : (projectId ?? null);
  // React Router v6 splat param：_file_/* 路由的剩余路径
  const splat = useParams<{ '*': string }>()['*'];

  // 判断是否为文件路径模式：当 URL 匹配 /pipelines/:projectId/_file_/* 时
  // 额外检测：如果 definitionId 看起来是文件路径（含 .yaml/.yml）且 route 无 splat 时，也用文件模式
  const isFileMode = !!(splat || (definitionId && !definitionId.match(/^[0-9a-fA-F]{8,}$/) && (definitionId.endsWith('.yaml') || definitionId.endsWith('.yml'))));
  // v2 (2026-12-23，swarm E10 修复): React Router 的 splat 参数已经解码过一次，
  // 旧实现再次 decodeURIComponent 会让文件名含 `%`（如 100%.yaml）时抛 URIError 白屏。
  const actualFilePath = splat ?? (isFileMode && definitionId ? definitionId : undefined);

  // 正常模式：通过 definition_id 加载
  const { data: pipeline, isLoading: pipelineLoading } = usePipelineById(
    !isFileMode ? definitionId : undefined, apiProjectId
  );
  // 文件模式：通过文件路径加载原始 YAML
  const { data: fileData, isLoading: fileLoading } = usePipelineByFile(
    isFileMode ? apiProjectId : undefined,
    isFileMode ? actualFilePath : undefined,
  );
  // v12 (2026-12): 第二轮视觉重设计 —— 标题区的元信息（项目名、文件路径、最近运行）
  // 从列表接口同一行读取：列表响应已含 project_name/file/last_run，且列表页通常已在
  // React Query 缓存中；匹配不到（直接打开文件路由等）时只回退已真实存在的字段，不编造数据。
  const { data: pipelineList } = usePipelines();

  const graphWrapperRef = useRef<HTMLDivElement>(null);
  const [triggerOpen, setTriggerOpen] = useState(false);
  // 2026-12：运行日志居中弹窗（用户明确不要抽屉）；task filter 由节点小条预填、弹窗内可清除后切换。
  const [logDialogOpen, setLogDialogOpen] = useState(false);
  const [logTaskFilter, setLogTaskFilter] = useState<string | null>(null);
  // v8 (2026-12): 受控确认弹窗（替代 AntD Modal.confirm）
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  // v8 (2026-12): 画布 YAML 错误横幅可手动关闭（对应旧 Alert closable）
  const [yamlErrorDismissed, setYamlErrorDismissed] = useState(false);
  const helpPanelMinimized = useAppStore((s) => s.helpPanelMinimized);
  const toggleHelpPanel = useAppStore((s) => s.toggleHelpPanel);

  // YAML 编辑器状态
  const [yamlEditorOpen, setYamlEditorOpen] = useState(isFileMode);
  // v17 (2026-12-21，用户反馈「N8N 不需要专门的编辑模式，可以直接编辑然后手动保存」):
  // 移除 editMode / 查看模式切换 —— 打开详情页即为可编辑工作台（画布 + YAML 默认并排）。
  // 草稿只保存在前端状态，用户手动「保存」/ Ctrl+S 才写回；节点面板随 YAML 折叠展开显隐。
  // v16 (2026-12-21，用户反馈「就不能一边看画布 一边编辑渲染吗？」):
  // YAML 面板默认打开，与画布并排同时可见、实时互相渲染，可通过页头开关折叠。
  const [yamlPanelOpen, setYamlPanelOpen] = useState(true);
  // v23 (2026-12-22，用户反馈画布丑): YAML 收到画布下方后，折叠 YAML 不再自动弹出 252px 节点面板，
  // 否则画布宽度从 1156 缩回 832、fitView 从 84% 掉回 61%（比打开 YAML 时更挤）。
  // 节点面板改为显式开关（页头「节点面板」按钮），打开时才占画布宽度；保持画布优先。
  const [nodePaletteOpen, setNodePaletteOpen] = useState(false);
  // v16: 画布重挂序号 —— YAML 合法改动重建画布结构、或 YAML 面板开合改变画布宽度时递增，
  // 通过 key 让 WorkflowEditor 重新读取 pipeline 并 fitView（不改 workflow 域组件内部状态机）。
  const [canvasRevision, setCanvasRevision] = useState(0);
  // v4 (2026-07): dirty 状态驱动"保存"按钮 disabled；保存成功后清除
  const [editorDirty, setEditorDirty] = useState(false);
  const [yamlText, setYamlText] = useState('');
  const [yamlError, setYamlError] = useState<ValidationError | null>(null);
  // v2 (2026-12-23): 后端保存失败（pydantic/网络）在页面内持续展示，不再只依赖 3s toast；
  // 这样长错误文本不会盖住并消失，用户能看清字段路径。
  const [saveError, setSaveError] = useState<string | null>(null);
  // 离开确认的目标地址：SAVE/guard 确认后由 navigate 跳转
  const leaveHrefRef = useRef<string | null>(null);
  const navigate = useNavigate();
  const [editedPipeline, setEditedPipeline] = useState<PipelineDetail | null>(null);
  const yamlEditorRef = useRef<YamlEditorRef>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  // v6 (2026-08): critique P1 — YAML 草稿保护。
  // 此前每次打开编辑器都 pipelineToYaml() 覆盖 yamlText，「打字→没保存→关闭→重开」
  // 草稿静默蒸发，且与编辑模式（有确认+beforeunload）双标。现在跟踪 dirty：
  // 有未保存修改时关闭需确认、重开恢复草稿、保存成功后自动清零。
  const [yamlDirty, setYamlDirty] = useState(false);
  // v6 (2026-08): 记录当前 yamlText 基于哪个数据源生成 ——
  // 仅当「非 dirty 且数据源已变化」才允许重新生成，否则保留编辑器现有文本。
  // v7 (2026-08): 从 pipeline 对象引用改为「数据源 key」（definitionId / 文件路径）。
  //   保存后 invalidate → refetch 在结构变化时会换对象引用，旧逻辑误判为换流水线
  //   并重新序列化，把用户注释/格式吞掉；key 只随路由参数变化。
  const yamlSourceKey = isFileMode ? `file:${actualFilePath ?? ''}` : `id:${definitionId ?? ''}`;
  const yamlSourceRef = useRef<string | null>(null);

  // v7 (2026-08): 编辑器初始文本优先用磁盘原文（保留注释/空行/字段顺序），
  // 仅当后端未返回 raw_content（旧数据/空串）时回退到结构化序列化
  const pipelineEditorText = useCallback(
    (p: PipelineDetail) =>
      p.raw_content && p.raw_content.trim() ? p.raw_content : pipelineToYaml(p),
    [],
  );

  /**
   * v15 (2026-12-21): 用已保存的 pipeline 重置一份干净 YAML 草稿。
   * 为什么不清 editedPipeline 为解析结果：进入编辑模式时画布仍以 API pipeline 为准，
   * YAML 工作区只展示磁盘原文；只有用户真的改 YAML 后才用解析结果驱动画布/标题。
   */
  const seedCleanYamlDraft = useCallback(
    (p: PipelineDetail) => {
      const yaml = pipelineEditorText(p);
      setYamlText(yaml);
      yamlSourceRef.current = yamlSourceKey;
      setEditedPipeline(null);
      setYamlError(null);
    },
    [pipelineEditorText, yamlSourceKey],
  );

  // v7 (2026-08): P1 跨流水线串稿修复 —— 切换流水线/文件时组件不会重新挂载，
  // 必须清掉上一份 YAML 草稿，否则保存会把 A 的内容写入 B。
  // 用 ref 记录上一个 key，避免首次挂载/普通 re-render 触发清空。
  const prevYamlSourceKeyRef = useRef(yamlSourceKey);
  useEffect(() => {
    if (prevYamlSourceKeyRef.current === yamlSourceKey) return;
    prevYamlSourceKeyRef.current = yamlSourceKey;
    setYamlText('');
    setYamlError(null);
    setEditedPipeline(null);
    setYamlDirty(false);
    // v16 (2026-12): 换源后恢复默认并排展示
    setYamlPanelOpen(true);
    setEditorDirty(false);
    // v17 (2026-12): 换源时清空选中/属性面板，避免上一条流水线的节点状态残留
    setSelectedTaskId(null);
    setPropertyPanelVisible(false);
    setEditingNode(null);
    canvasCanonicalRef.current = null;
    canvasErrorsRef.current = [];
    yamlSourceRef.current = null;
  }, [yamlSourceKey]);

  const [editNodes, setEditNodes] = useState<Node<EditorNodeData>[]>([]);
  const [editEdges, setEditEdges] = useState<Edge<EditorEdgeData>[]>([]);
  const [propertyPanelVisible, setPropertyPanelVisible] = useState(false);
  const [editingNode, setEditingNode] = useState<Node<EditorNodeData> | null>(null);
  const workflowEditorRef = useRef<WorkflowEditorRef>(null);

  // 2026-12：流水线详情页叠加「最新一次执行」状态。运行中只读锁以后端是否存在活跃 run 为准，
  // 包括 Cron / API / 其他页面触发的运行；页面空闲时通过 5s 轮询发现外部触发。
  const execution = usePipelineExecution({
    projectId: apiProjectId,
    definitionId: isFileMode ? undefined : definitionId,
    enabled: !isFileMode,
    logOpen: logDialogOpen,
  });
  const isRunLocked = !isFileMode && execution.hasActiveRun;
  // 进入编辑模式时是否已用 yamlToNodes(pipeline) 初始化过 editNodes/editEdges。
  // 用 ref 防重入：避免后续 render 因 pipeline 引用变化而覆盖用户在画布上的编辑结果。
  // v16 (2026-12-21): 画布改为在进入编辑模式 / YAML 合法解析 / 面板开合时显式同步并重挂，
  // 不再用 effect + editInitializedRef 防重入；改为记录画布上次序列化结果用于判断是否真有 YAML 变化，
  // 以及画布序列化错误（保存前拦截，避免静默保存旧内容）。
  const canvasCanonicalRef = useRef<string | null>(null);
  const canvasErrorsRef = useRef<string[]>([]);

  // 保存：正常模式用 by-id，文件模式用 by-file
  const saveByIdMutation = useSavePipelineById(!isFileMode ? definitionId : undefined);
  const saveByFileMutation = useSavePipelineByFile(isFileMode ? apiProjectId : undefined);

  const saving = isFileMode ? saveByFileMutation.isPending : saveByIdMutation.isPending;

  /**
   * v15 (2026-12-21): 统一保存入口（画布/YAML/文件模式共用）。
   * 为什么合并旧 handleSave + handleSaveFromEditor：
   * - 编辑模式合并后画布与 YAML 共享同一份草稿与唯一页头保存按钮，不能再按“模式”维护两套保存；
   * - 画布有未同步修改时以画布序列化结果为准（用户最后在画布上编辑）；
   * - 否则以 YAML 草稿为准（优先冲刷出的最新内容，保留注释/格式/未声明字段）。
   * v16 (2026-12-21): 画布与 YAML 并排实时同步后，草稿始终由 yamlText 承载（画布结构性改动
   * 已在 handleGraphChange 实时写回）；保存统一冲刷 YAML 草稿即可。若画布序列化有错误且画布
   * 处于 dirty，则先报错阻止保存旧内容。
   */
  const handleSave = useCallback((contentOverride?: string) => {
    // 2026-12：运行中只读锁（页面/快捷键/YAML 保存共用此入口，统一拦截）
    if (isRunLocked) return;
    // v7 (2026-08): 请求进行中忽略重复触发（Ctrl+S 不受按钮 loading 限制）
    if (saving) return;
    // v16: 画布序列化失败（如无法映射的连线）且仍在画布 dirty 状态时，拒绝静默保存旧草稿
    // v17: 直接编辑后不再有 editMode 保护，始终按「正常模式」抑制坏画布静默保存
    if (!isFileMode && editorDirty && canvasErrorsRef.current.length > 0) {
      toast.error(`保存失败: ${canvasErrorsRef.current.join(', ')}`);
      return;
    }
    // v7 (2026-08): 优先使用编辑器冲刷出的最新内容，避免 debounce 窗口内保存丢输入
    // v17: 正常模式与文件模式都先冲刷 YAML 编辑器 debounce；YAML 面板折叠时用最新 yamlText
    const content =
      contentOverride ??
      (isFileMode || yamlPanelOpen
        ? (yamlEditorRef.current?.flushValue() ?? yamlText)
        : yamlText);
    if (!content.trim()) {
      // 旧实现直接 return，点击保存毫无反馈；空内容无法构成流水线，明确报错
      toast.error('YAML 内容为空，无法保存');
      return;
    }
    const parsed = parseYamlToPipeline(content);
    // v2 (2026-12-23，swarm C6 修复): 正常模式内容仍非法时直接拦截，不再发注定 400 的 PUT；
    // 文件模式保留「先保存半成品/非法草稿」的既有能力（by-file 允许结构非法写盘，语法错误由后端拒绝）。
    if (!isFileMode && !parsed.success) {
      setYamlError(parsed.error ?? { message: 'YAML 内容非法' });
      toast.error(`YAML 仍存在错误，无法保存: ${parsed.error?.path ?? parsed.error?.message ?? ''}`);
      return;
    }
    // v5 (2026-09, issue #216): 保存成功后清除未保存标记
    const onSuccess = () => {
      toast.success('已保存');
      // v4 (2026-07): 保存成功后清除 dirty（保存按钮回到 disabled，离开守卫同步重置）
      setYamlDirty(false);
      setEditorDirty(false);
      setYamlText(content);
      // v2 (2026-12-23，swarm E8.10 修复): 文件模式允许保存结构非法内容（200 写入磁盘），
      // 保存成功后不能无条件清掉解析错误，否则页面会误显示「校验通过」；按内容重新解析。
      setYamlError(isFileMode && !parsed.success ? parsed.error! : null);
      setSaveError(null);
      yamlSourceRef.current = yamlSourceKey;
      if (parsed.success) setEditedPipeline(parsed.pipeline!);
      workflowEditorRef.current?.markClean();
    };
    const onError = (err: Error) => {
      // v2: 保存失败错误同时保留在页面内，避免 toast 消失后无从查看
      setSaveError(`保存失败: ${err.message}`);
      toast.error(`保存失败: ${err.message}`);
    };
    if (isFileMode && actualFilePath) {
      saveByFileMutation.mutate({ file: actualFilePath, content }, {
        onSuccess,
        onError,
      });
    } else if (definitionId) {
      saveByIdMutation.mutate(content, {
        onSuccess,
        onError,
      });
    }
  }, [isRunLocked, saving, isFileMode, editorDirty, yamlPanelOpen, yamlText, yamlSourceKey, actualFilePath, definitionId, saveByFileMutation, saveByIdMutation]);

  /**
   * v16 (2026-12-21，用户反馈「就不能一边看画布 一边编辑渲染吗？」):
   * 把 PipelineDetail 应用到编辑画布（节点/连线 + 重挂序号）。
   * 为什么用重挂（canvasRevision → key）而不是受控同步：WorkflowEditor 编辑模式是非受控组件，
   * 重挂能确保 YAML 合法改动立即用最新解析结构重渲染；而折叠/展开等 canonical 未变化的回调
   * 跳过重挂，避免打断用户当前画布视口/交互。序列化错误写入 canvasErrorsRef 供保存前拦截。
   */
  const applyPipelineToCanvas = useCallback(
    (p: PipelineDetail, options?: { force?: boolean }) => {
      const graph = yamlToNodes(p);
      setEditNodes(graph.nodes);
      setEditEdges(graph.edges);
      const serialized = nodesToYaml(graph.nodes, graph.edges);
      canvasErrorsRef.current = serialized.errors;
      // v2 (2026-12-23): 用稳定序列化比较，避免仅字段顺序差异导致首次编辑重挂画布
      const canonical = serialized.pipeline
        ? stableSerialize(normalizeForCompare(serialized.pipeline))
        : null;
      if (!options?.force && canonical !== null && canonical === canvasCanonicalRef.current) {
        return;
      }
      canvasCanonicalRef.current = canonical;
      setCanvasRevision((v) => v + 1);
    },
    [],
  );

  /**
   * v17 (2026-12-21，用户反馈「N8N 不需要专门的编辑模式」):
   * 去掉进入/退出编辑模式后，打开详情页（首次加载或路由换流水线）就要进入可编辑状态：
   * - 用已保存的磁盘原文重置干净 YAML 草稿（保留注释/格式）；
   * - 用 yamlToNodes 初始化画布节点与连线并 force 重挂，确保首屏即可拖拽/连线；
   * - 通过 yamlSourceRef 防重入：保存成功后的 refetch 不再重播初始内容覆盖用户草稿。
   * 换源时的状态清空由上方 yamlSourceKey 变化的 reset effect 负责。
   */
  useEffect(() => {
    if (isFileMode || !pipeline) return;
    if (yamlSourceRef.current === yamlSourceKey) return;
    seedCleanYamlDraft(pipeline);
    setYamlDirty(false);
    setEditorDirty(false);
    applyPipelineToCanvas(pipeline, { force: true });
    setSelectedTaskId(null);
    setPropertyPanelVisible(false);
    setEditingNode(null);
  }, [isFileMode, pipeline, yamlSourceKey, seedCleanYamlDraft, applyPipelineToCanvas]);

  /**
   * v16 (2026-12-21，替代 v15 handleEditTabChange): 折叠/展开并排的 YAML 面板（v17 起页面始终可编辑）。
   * 为什么要先 flushValue：关闭面板会卸载 CodeMirror，若正处于 300ms debounce 窗口，
   * 必须同步冲刷最后输入到父组件，否则丢失刚敲的内容（v7 已证明的时序缺陷）。
   * 同时递增 canvasRevision 重挂画布：YAML 面板开合会改变画布可用宽度（节点面板也随
   * YAML 面板开合显隐），重挂让 React Flow 用新宽度重新 fitView，避免图形被裁切。
   */
  const handleToggleYamlPanel = useCallback(() => {
    if (yamlPanelOpen) {
      // 关闭前冲刷 CodeMirror debounce，确保最后输入已进入页面状态
      yamlEditorRef.current?.flushValue();
    }
    setYamlPanelOpen((open) => !open);
    setCanvasRevision((v) => v + 1);
  }, [yamlPanelOpen]);

  /**
   * v23 (2026-12-22): 节点面板显式开关。
   * 为什么递增 canvasRevision：节点面板打开/关闭会改变画布宽度，必须重挂 React Flow 重新 fitView，
   * 避免还在用旧宽度计算居中的视口导致节点被裁切。
   */
  const handleToggleNodePalette = useCallback(() => {
    // 运行中只读：不打开节点面板，避免用户误以为可以拖入新节点
    if (isRunLocked) return;
    setNodePaletteOpen((open) => !open);
    setCanvasRevision((v) => v + 1);
  }, [isRunLocked]);

  // v2 (2026-07): 未保存修改的离开守卫
  // v5 (2026-09, issue #216): 守卫范围从「仅编辑模式」扩展到「编辑模式或查看模式 YAML 编辑器」；
  // 查看模式没有 workflowEditorRef，用 yamlDirtyRef 读取最新值（避免闭包过期）。
  const yamlDirtyRef = useRef(false);
  useEffect(() => {
    yamlDirtyRef.current = yamlDirty;
  }, [yamlDirty]);
  // v15 (2026-12-21): 画布 dirty 也同步到 ref，离开守卫在 YAML 工作区（画布已卸载）仍能读到。
  const editorDirtyRef = useRef(false);
  useEffect(() => {
    editorDirtyRef.current = editorDirty;
  }, [editorDirty]);

  // v17 (2026-12-21，直接编辑): 页面始终可编辑，不再区分查看/编辑模式；
  // 画布或 YAML 任一有未保存草稿时都注册离开守卫（保存成功即清 dirty，不阻断关闭）。
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (workflowEditorRef.current?.isDirty || yamlDirtyRef.current || editorDirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  /**
   * v2 (2026-12-23，swarm C11/E5/F10 修复): SPA 内点击链接离开时也要拦截未保存草稿。
   * 为什么不用 useBlocker：应用使用 BrowserRouter（非 data router），useBlocker/
   * usePrompt 在 react-router v7 会直接抛错；这里用 document 捕获阶段的点击拦截所有
   * 内部 <a> 跳转，确认后再 navigate，覆盖面包屑、侧栏、列表等真实入口。
   * 限制：浏览器前进/后退按钮不经过点击事件，仍由 beforeunload 只在刷新/关闭时兜底。
   */
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      if (!(workflowEditorRef.current?.isDirty || yamlDirtyRef.current || editorDirtyRef.current)) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#')) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      leaveHrefRef.current = `${url.pathname}${url.search}${url.hash}`;
      setPendingConfirm('leave-with-dirty');
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  // v5 (2026-09, issue #216): 补齐「保存 (Ctrl+S)」提示承诺的快捷键（旧实现仅画布支持 Delete/Backspace）
  // v15 (2026-12-21): 统一编辑模式后 Ctrl+S 覆盖画布与 YAML 两个工作区；
  // 编辑器聚焦时由 CodeMirror 自身 keymap 处理（onSave 已传 handleSave），这里跳过避免双发请求。
  // v17 (2026-12-21，直接编辑): Ctrl+S 始终提示保存；焦点在 YAML 编辑器时由 CodeMirror keymap 处理
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        // v16: 并排后不再有 editTab；焦点在 CodeMirror 内时由其 keymap 调 onSave，避免双发请求
        // v2 (2026-12-23，swarm F9 修复): 只有焦点在正文 .cm-content 时才交给 CodeMirror keymap；
        // 旧判断覆盖整个 .cm-editor，导致焦点在搜索框/面板输入时 Ctrl+S 无人处理。
        if ((e.target as HTMLElement | null)?.closest?.('.cm-content')) return;
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave]);

  // 编辑器节点选择处理
  // v13 (2026-12-21，n8n 式画布): 单击只选中（节点上方显示悬浮工具条），不再立即弹出属性面板；
  // 双击节点 / 悬浮条「节点属性」/ 右键「属性」才打开三栏 NDV。
  const handleEditorNodeSelect = useCallback((nodeId: string | null) => {
    setSelectedTaskId(nodeId);
    if (!nodeId) {
      setPropertyPanelVisible(false);
      setEditingNode(null);
    }
  }, []);

  // v13: 打开节点三栏详情（NDV）—— 选中并把最新节点数据交给 PropertyPanel
  const handleEditorNodeOpenDetails = useCallback((nodeId: string) => {
    // 运行中只读：不允许打开可编辑属性面板（仍可通过节点状态小条查看日志）
    if (isRunLocked) return;
    setSelectedTaskId(nodeId);
    const node = editNodes.find((n) => n.id === nodeId);
    if (node) {
      setEditingNode(node);
      setPropertyPanelVisible(true);
    }
  }, [editNodes, isRunLocked]);

  // 编辑器节点属性保存
  // v4 (2026-07): 同步画布内部状态，否则属性面板改名后画布节点文字不变
  const handlePropertySave = useCallback((updatedNode: Node<EditorNodeData>) => {
    if (isRunLocked) return;
    workflowEditorRef.current?.updateNode(updatedNode);
    setEditNodes(prev => prev.map(n => n.id === updatedNode.id ? updatedNode : n));
  }, [isRunLocked]);

  // 2026-12-23：属性弹窗同时可能增删上下游依赖，节点与连线必须一次性写回画布，
  // 再由 WorkflowEditor 的 onGraphChange 序列化为 YAML，保证「所见即所跑」。
  const handlePropertySaveGraph = useCallback(
    (updatedNodes: Node<EditorNodeData>[], updatedEdges: Edge<EditorEdgeData>[]) => {
      if (isRunLocked) return;
      if (workflowEditorRef.current) {
        workflowEditorRef.current.updateGraph(updatedNodes, updatedEdges);
      } else {
        setEditNodes(updatedNodes);
        setEditEdges(updatedEdges);
      }
    },
    [isRunLocked],
  );

  // 编辑器节点删除
  // v4 (2026-07): 委托给 WorkflowEditor 的 handleDeleteNode（单数据源）
  const handlePropertyDelete = useCallback((nodeId: string) => {
    if (isRunLocked) return;
    workflowEditorRef.current?.deleteNode(nodeId);
  }, [isRunLocked]);

  // graph 变化回调
  // v16 (2026-12-21，用户反馈「就不能一边看画布 一边编辑渲染吗？」):
  // 画布结构性改动实时同步到 YAML 草稿：将当前 nodes/edges 序列化为 canonical YAML 并写回
  // yamlText（CodeMirror 外部 value 同步带防误触守卫，不会反过来触发 onChange）。
  // 用上次 canonical 做对比：折叠/展开等不改变 YAML 的回调保持原草稿与注释、不标脏；
  // 仅当序列化结果真正变化时才更新草稿并标记未保存。
  const handleGraphChange = useCallback((nodes: Node<EditorNodeData>[], edges: Edge<EditorEdgeData>[]) => {
    setEditNodes(nodes);
    setEditEdges(edges);
    if (isFileMode) return;
    const { pipeline: nextPipeline, errors } = nodesToYaml(nodes, edges);
    if (!nextPipeline) {
      // v2 (2026-12-23): 重名/无法映射连线等序列化错误要即时提示，并且不能写回坏 YAML。
      // 旧实现只让保存按钮可点、点保存时才弹错，用户可能误以为改动已同步。
      const message = errors.join('; ');
      if (canvasErrorsRef.current.join('; ') !== message) {
        toast.error(message);
      }
      canvasErrorsRef.current = errors;
      return;
    }
    canvasErrorsRef.current = [];
    // v2: 语义比较（忽略字段顺序），避免注释/格式化编辑触发无效重挂或误标脏
    const canonical = stableSerialize(normalizeForCompare(nextPipeline));
    const prevCanonical = canvasCanonicalRef.current;
    canvasCanonicalRef.current = canonical;
    if (prevCanonical === canonical) return;
    setYamlText(pipelineToYaml(nextPipeline));
    setEditedPipeline(nextPipeline);
    setYamlError(null);
    setSaveError(null);
    setYamlDirty(true);
  }, [isFileMode]);

  // v2 (2026-07): issue #206 / bug #39 — 进入编辑模式时必须用 yamlToNodes(pipeline)
  // 初始化 editNodes/editEdges。否则 WorkflowEditor 仅在保存/连线时触发 onGraphChange，
  // 初始不回调，导致 editNodes 长期为空；保存时 nodesToYaml([],[]) 找不到 __pipeline__
  // 节点而得到 name='unnamed'、pipelines=[]。这里与 WorkflowEditor 内部节点 ID 对齐，
  // 保证保存序列化能还原真实流水线名与 SubPipeline/Task 结构。
  // 退出编辑模式时重置标记，使再次进入能重新从最新 pipeline 初始化。
  // v3 (2026-07): 数据源改为 displayPipeline —— 查看模式 YAML 编辑器里的未保存修改
  // 必须带入编辑模式，否则切换时画布回退到 API 旧数据（e2e 压力测试暴露的不一致）。
  // v15 (2026-12-21): 统一编辑模式后改为按 editTab 初始化：仅在画布工作区挂载/重挂时
  // 从最新有效 pipeline（YAML 草稿解析结果优先）重建画布节点；切到 YAML 时解除挂载。
  // v16 (2026-12-21): 原初始化 effect / editInitializedRef 已移除 ——
  // 进入编辑模式与 YAML 合法改动都由 applyPipelineToCanvas 显式同步并重挂画布，
  // 避免编辑模式内 editedPipeline 因画布自身同步而变化时误覆盖用户正在编辑的画布状态。

  // v2 (2026-07): 文件模式下，数据加载后自动填充编辑器
  // v2 (2026-12-23，swarm E8 修复): 旧实现用 `!yamlText` 判断是否首次加载 ——
  // 用户在文件模式清空编辑器后，300ms 后被误认为"未初始化"并自动回填磁盘原文，
  // 且未保存标记仍残留。改为用 yamlSourceRef 记录是否已为该数据源播种，只播种一次。
  useEffect(() => {
    if (isFileMode && fileData && yamlSourceRef.current !== yamlSourceKey) {
      setYamlText(fileData.raw_content);
      yamlSourceRef.current = yamlSourceKey;
      // 对原始 YAML 做一次解析，生成 yamlError（但不阻止编辑器显示）
      const result = parseYamlToPipeline(fileData.raw_content);
      setYamlError(result.success ? null : result.error!);
    }
  }, [isFileMode, fileData, yamlSourceKey]);

  // v8 (2026-12): YAML 错误内容变化时恢复错误横幅（旧 Alert 关闭态随 key/内容失效）
  useEffect(() => {
    setYamlErrorDismissed(false);
  }, [yamlError]);

  // 打开/关闭 YAML 编辑器
  // v6 (2026-08): critique P1 — 草稿保护重写切换逻辑：
  //   打开时：有未保存草稿则恢复草稿（不重新生成），仅无文本或已同步时才从 pipeline 生成；
  //   关闭时：dirty 需确认丢弃，防止「打字→没保存→关闭→重开」静默丢稿。
  const handleToggleEditor = useCallback(() => {
    if (yamlEditorOpen) {
      if (yamlDirty) {
        // v8 (2026-12): Modal.confirm → 受控 ConfirmDialog；真正的还原逻辑在 handleConfirmAction 中执行
        setPendingConfirm('discard-yaml');
        return;
      }
      setYamlEditorOpen(false);
      return;
    }
    // 打开：草稿优先 —— 仅在「无任何文本」或「非 dirty 且数据源已变化」时重新生成；
    // 其余情况保留编辑器现有文本（用户草稿 / 已保存的用户格式）。
    // v3 (2026-09, issue #216): pipelineEditorText 优先返回后端 raw_content（磁盘原文），
    // 避免已解析模型丢失 schema 未声明字段；旧数据为空时回退 pipelineToYaml。
    if (pipeline && (!yamlText || (!yamlDirty && yamlSourceRef.current !== yamlSourceKey))) {
      const yaml = pipelineEditorText(pipeline);
      setYamlText(yaml);
      yamlSourceRef.current = yamlSourceKey;
      setEditedPipeline(null);
      setYamlError(null);
      setYamlDirty(false);
    }
    setYamlEditorOpen(true);
  }, [yamlEditorOpen, pipeline, yamlDirty, yamlText, yamlSourceKey, pipelineEditorText]);

  /**
   * v8 (2026-12): 确认对话框的确认回调（替代三个 Modal.confirm 的 onOk）
   *
   * 为什么集中处理：三种确认共用同一个 ConfirmDialog；
   * 与旧 Modal.confirm 的行为保持一致——确认后才执行真正动作，取消仅关闭弹窗并保留草稿。
   */
  const handleConfirmAction = useCallback(() => {
    if (pendingConfirm === 'trigger-with-dirty') {
      setTriggerOpen(true);
    } else if (pendingConfirm === 'leave-with-dirty') {
      // v2 (2026-12-23): 用户确认放弃草稿后执行被拦截的 SPA 跳转
      const href = leaveHrefRef.current;
      leaveHrefRef.current = null;
      if (href) navigate(href);
    } else if (pendingConfirm === 'discard-yaml') {
      // v6 (2026-08): e2e 实测发现仅关面板不清草稿，「放弃」名不副实。
      // 放弃 = 回到最后一次已保存状态：重新生成 YAML、清除草稿标记
      if (pipeline) {
        const yaml = pipelineEditorText(pipeline);
        setYamlText(yaml);
        yamlSourceRef.current = yamlSourceKey;
        setEditedPipeline(null);
        setYamlError(null);
      } else if (isFileMode && fileData) {
        // v7 (2026-08): 文件模式 pipeline 为 undefined，旧实现跳过还原，
        // 「放弃并关闭」后草稿仍残留；这里显式回到磁盘原文
        setYamlText(fileData.raw_content);
        const result = parseYamlToPipeline(fileData.raw_content);
        setYamlError(result.success ? null : result.error!);
        setEditedPipeline(null);
        yamlSourceRef.current = yamlSourceKey;
      }
      setYamlDirty(false);
      setYamlEditorOpen(false);
    }
  }, [pendingConfirm, pipeline, pipelineEditorText, yamlSourceKey, isFileMode, fileData, navigate]);

  // YAML 内容变化时解析并更新流程图
  // v16 (2026-12-21): 编辑模式下合法 YAML 改动实时应用到画布（applyPipelineToCanvas），
  // 画布保持上一次有效渲染并重置画布 dirty；非法 YAML 只记录 yamlError（画布进入只读保护）。
  const handleYamlChange = useCallback((text: string) => {
    setYamlText(text);
    // 用户再次编辑即清除上一次保存失败提示（当前内容已变化）
    setSaveError(null);
    // v6 (2026-08): 用户输入即产生未保存草稿
    // v5 (2026-09, issue #216): 任何编辑都标记未保存，供工具栏与 beforeunload 使用
    setYamlDirty(true);
    const result = parseYamlToPipeline(text);
    if (result.success) {
      setEditedPipeline(result.pipeline!);
      setYamlError(null);
      // v17 (2026-12-21): 页面始终为直接编辑，合法 YAML 一律实时同步到画布
      if (!isFileMode) {
        applyPipelineToCanvas(result.pipeline!);
        setEditorDirty(false);
      }
    } else {
      setYamlError(result.error!);
      // 保留上一次有效的 pipeline，不更新
    }
  }, [isFileMode, applyPipelineToCanvas]);

  // 显示的 pipeline：有未保存草稿解析结果时优先用它（标题/计数/画布同步），否则用 API 已保存版本。
  // v17 (2026-12-21): 直接编辑模式下不再有查看态，统一走 editedPipeline ?? pipeline。
  const displayPipeline: PipelineDetail | undefined = useMemo(
    () => editedPipeline ?? pipeline,
    [editedPipeline, pipeline],
  );

  // 2026-12：把最新 run 的 task 状态映射到画布节点（Task + SubPipeline 汇总）。
  // 用 displayPipeline 而不是仅用运行快照，使运行结束后的 YAML 编辑仍能按任务名匹配；
  // 匹配不到的新节点不显示状态小条。
  const nodeRunStates = useMemo(
    () => buildRunNodeStates(execution.run, displayPipeline),
    [execution.run, displayPipeline],
  );

  // 运行中只读锁生效时，收起属性编辑面板与节点面板；不触碰 YAML/画布草稿（仍保留在状态里，解锁后继续编辑）。
  useEffect(() => {
    if (!isRunLocked) return;
    setPropertyPanelVisible(false);
    setEditingNode(null);
    setNodePaletteOpen(false);
  }, [isRunLocked]);

  // v12 (2026-12): 列表行匹配 + 详情元信息聚合。
  // 为什么放在 displayPipeline 之后：YAML 编辑时的未保存内容也应实时反映任务/子流水线计数。
  const metaRow = useMemo(() => {
    const items = pipelineList?.items ?? [];
    if (isFileMode) {
      return items.find(
        (it) => (it.project_id ?? null) === metaProjectId && it.file === actualFilePath,
      );
    }
    return items.find((it) => it.id === definitionId);
  }, [pipelineList, isFileMode, metaProjectId, actualFilePath, definitionId]);

  // v13 (2026-12，多级路由): 详情页顶部面包屑需要补出流水线所在文件夹。
  // 正常模式从列表行读取 folder；非法 YAML/列表尚未命中时用文件路径的目录部分兜底。
  const breadcrumbFolderPath = useMemo(() => {
    if (metaRow) return metaRow.folder || '';
    if (actualFilePath) {
      const parts = actualFilePath.split('/');
      return parts.length > 1 ? parts.slice(0, -1).join('/') : '';
    }
    return '';
  }, [metaRow, actualFilePath]);

  const meta = useMemo(() => {
    const subPipelines = displayPipeline?.pipelines ?? [];
    const hasStructure = !!displayPipeline;
    return {
      projectName:
        metaRow?.project_name || (isDefaultProject ? '默认项目' : projectId) || '—',
      filePath: isFileMode ? actualFilePath : metaRow?.file,
      subCount: hasStructure ? subPipelines.length : undefined,
      taskCount: hasStructure
        ? (displayPipeline?.tasks?.length ?? 0) +
          subPipelines.reduce((sum, sub) => sum + (sub.tasks?.length ?? 0), 0)
        : undefined,
      // v4 (2026-12): 校验态来自真实解析结果/列表摘要，不再用装饰性对勾方块
      // v2 (2026-12-23，swarm E 修复): 文件模式并不等于校验失败（合法文件也可能从
      // files 路由打开；修复保存成功后仍显示失败是误导）。这里只按真实解析错误判断。
      validationFailed: !!yamlError || metaRow?.valid === false,
    };
  }, [displayPipeline, metaRow, isFileMode, yamlError, actualFilePath, projectId, isDefaultProject]);

  // YAML 光标所在行 → 画布节点高亮（taskName → 编辑器节点 ID 映射）
  // v3 (2026-07): 查看模式统一为 WorkflowEditor 后节点 ID 使用 __task__<sub>.<task>，
  // 不再使用旧只读图的 <sub>.<task>；顶层 tasks 编辑器不支持（与编辑模式一致）。
  const taskNameToNodeId = useMemo(() => {
    const map = new Map<string, string>();
    const p = displayPipeline;
    if (!p) return map;
    p.pipelines?.forEach((sub) => {
      sub.tasks?.forEach((t) => {
        map.set(t.name, `__task__${sub.name}.${t.name}`);
      });
    });
    return map;
  }, [displayPipeline]);

  const handleCursorTaskChange = useCallback((taskName: string | null) => {
    if (!taskName) {
      setSelectedTaskId(null);
      return;
    }
    const nodeId = taskNameToNodeId.get(taskName) ?? taskName;
    setSelectedTaskId(nodeId);
  }, [taskNameToNodeId]);

  // v3 (2026-09): YAML 编辑器 ${...} 悬浮解析数据。
  // 仅在文本确实含对应引用时才拉项目配置，避免无变量流水线也发请求；
  // agent 快照关掉 5s 轮询（悬浮只需要静态配置），凭据接口仅管理员可用，
  // 非管理员展示"需管理员权限"而不是误报"未找到"。
  const isAdmin = useIsAdmin();
  const hasAgentRef = yamlText.includes('${agent:');
  const hasCredentialRef = yamlText.includes('${credential:');
  const { data: agentsWithConfig } = useAgentsWithConfig(hasAgentRef, { refetchInterval: false });
  const { data: credentials } = useCredentials(apiProjectId, hasCredentialRef && isAdmin);

  const variableHover = useMemo<VariableHoverData | undefined>(() => {
    if (!yamlText) return undefined;
    const agentMap = new Map<string, AgentVariableSource>();
    for (const agent of agentsWithConfig ?? []) {
      // v2 (2026-12-24): 运行时只按 agent_id / credential id 解析；
      // 旧实现同时按显示名称建索引，会让 hover 显示运行时其实不生效的值（swarm D1）。
      agentMap.set(agent.agent_id, agent);
    }
    const credentialMap = new Map<string, CredentialVariableSource>();
    for (const credential of credentials ?? []) {
      credentialMap.set(credential.id, credential);
    }
    return {
      index: buildVariableIndex(yamlText),
      agents: agentMap,
      credentials: credentialMap,
      credentialsUnavailable: hasCredentialRef && !isAdmin,
    };
  }, [yamlText, agentsWithConfig, credentials, hasCredentialRef, isAdmin]);

  // v13 (2026-12-21): 页面顶栏与画布底部 Execute 胶囊共用的触发入口，统一做 dirty 守卫
  // v15 (2026-12-21): 守卫覆盖画布与 YAML 两份草稿（state 标记，兼容画布已卸载的 YAML 工作区）
  // v17 (2026-12-21，直接编辑): 始终检查画布/YAML 未保存草稿，避免用户误以为运行包含未保存改动
  const handleTriggerRun = useCallback(() => {
    // 2026-12：运行中禁用触发，避免连续创建导致页面展示的最新 run 频繁变化
    if (isRunLocked) return;
    if (editorDirty || yamlDirty || workflowEditorRef.current?.isDirty) {
      setPendingConfirm('trigger-with-dirty');
      return;
    }
    setTriggerOpen(true);
  }, [editorDirty, yamlDirty, isRunLocked]);

  // 打开运行日志居中大弹窗：taskName 有值时按该节点筛选（来自节点状态小条），否则查看全部任务。
  const openRunLog = useCallback((taskName?: string) => {
    setLogTaskFilter(taskName ?? null);
    setLogDialogOpen(true);
  }, []);

  // 加载状态
  const isLoading = isFileMode ? fileLoading : pipelineLoading;

  if (isLoading) {
    return <PageLoader label="加载流水线…" className="h-full" />;
  }

  // 正常模式：pipeline 未找到
  if (!isFileMode && !pipeline) {
    return (
      <EmptyState
        className="h-full border-0 bg-transparent"
        title="流水线未找到"
        description="请确认链接是否正确，或返回流水线列表重新选择。"
      />
    );
  }

  // 文件模式：文件未找到
  if (isFileMode && !fileData) {
    return (
      <EmptyState
        className="h-full border-0 bg-transparent"
        title="文件未找到"
        description={actualFilePath ? `文件未找到: ${actualFilePath}` : '文件未找到'}
      />
    );
  }

  const pageTitle = isFileMode ? (fileData?.name || actualFilePath) : pipeline!.name;
  // v4 (2026-12): 标题优先跟随编辑器里的实时解析结果（改名/YAML 草稿时同步），
  // 其余情况退回路由数据源名称；导出文件名仍用 pageTitle 保持稳定。
  const displayTitle = displayPipeline?.name || pageTitle;

  /** 导出 PNG */
  const handleExportPng = async () => {
    const el = graphWrapperRef.current?.querySelector('.react-flow') as HTMLElement | null;
    if (!el) return;
    try {
      await exportAsPng(el, `${pageTitle}.png`);
      toast.success('PNG 已导出');
    } catch {
      toast.error('导出失败');
    }
  };

  /** 导出 SVG */
  const handleExportSvg = async () => {
    const el = graphWrapperRef.current?.querySelector('.react-flow') as HTMLElement | null;
    if (!el) return;
    try {
      await exportAsSvg(el, `${pageTitle}.svg`);
      toast.success('SVG 已导出');
    } catch {
      toast.error('导出失败');
    }
  };

  /** 复制到剪贴板 */
  const handleCopy = async () => {
    const el = graphWrapperRef.current?.querySelector('.react-flow') as HTMLElement | null;
    if (!el) return;
    try {
      await copyToClipboard(el);
      toast.success('已复制到剪贴板');
    } catch {
      toast.error('复制失败，请尝试导出下载');
    }
  };

  // v8 (2026-12，回到 shadcn 官方页面语言)：
  // 页头 = 面包屑 + h1（text-2xl/600 tracking-tight，跟随 YAML 草稿实时更新）+ 一行真实元信息
  // （项目、mono 文件路径、任务/子流水线计数、校验 Badge、未保存 Badge）；动作组全部官方 Button：
  // 编辑/查看模式 outline、保存 default（仅编辑 dirty 时可点）、YAML 编辑器/关闭编辑器 outline、
  // 导出 DropdownMenu ghost、触发运行 default 主操作；主区每个面板都是官方 Card 表面。
  // v11 (2026-12，第四轮参考产品重设计)：
  // - 页面统一 p-6 padding 与 56px 顶栏/240px 侧栏的 v9 壳层对齐，主区 gap-4；
  // - 页头沿用 PageHeader 的 26px/600 tracking -0.025em 标题 + 12px 元信息行（项目/路径/
  //   任务/子流水线/校验），让详情页与列表页共享同一目录层级；画布高度约 700px。
  // v12 (2026-12-18，第五轮 Apple × Vercel/Linear 去 AI 感):
  // - 页头大标题 30px/600、紧凑 tracking；元信息行去掉 icon/分隔符/彩色胶囊，改为点 + 文本 + 中点；
  // - 校验状态用绿/红小点 + 文本（不再用淡色底胶囊）；未保存用红色小点 + 文本；
  // - 主区 p-8 / gap-6 与列表页一致；所有动作仍是胶囊按钮（编辑/YAML outline，触发运行黑/白主操作）。
  // v17 (2026-12-21): 页面始终为编辑态，画布或 YAML 任一草稿未保存都显示「未保存」
  const hasUnsavedChanges = editorDirty || yamlDirty;
  const dirtyBadge = hasUnsavedChanges;
  /**
   * v1 (2026-07): issue #195 — 画布错误态横幅（查看模式 YAML 编辑器打开的旧实现保留说明）
   * v16 (2026-12-21): 编辑模式改为画布与 YAML 并排实时渲染后，非法 YAML 时画布展示上一次
   * 有效版本并锁定编辑；横幅在编辑画布顶部常驻（可手动关闭，yamlError 变化时自动恢复）。
   */
  const yamlErrorAlert = yamlError && !yamlErrorDismissed ? (
    <Alert
      variant="destructive"
      className="shrink-0 rounded-none border-x-0 border-t-0 px-5 py-2.5"
    >
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>当前 YAML 非法，画布展示的是上一次有效版本</AlertTitle>
      <AlertDescription className="font-mono text-xs">
        {yamlError.path ? `${yamlError.path}: ` : ''}
        {yamlError.line != null ? `行 ${yamlError.line}` : ''}
        {yamlError.column != null ? `:${yamlError.column} ` : ' '}
        — {yamlError.message}
        {yamlPanelOpen && yamlError.line != null && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-2"
            onClick={() => yamlEditorRef.current?.scrollToLine(yamlError.line!)}
          >
            定位到第 {yamlError.line} 行
          </Button>
        )}
      </AlertDescription>
      {/* v8 (2026-12): 旧 Alert closable 的关闭能力用 AlertAction 保留 */}
      <AlertAction>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="关闭 YAML 错误提示"
          onClick={() => setYamlErrorDismissed(true)}
        >
          <X aria-hidden="true" />
        </Button>
      </AlertAction>
    </Alert>
  ) : null;

  /**
   * v16 (2026-12-21，用户反馈「就不能一边看画布 一边编辑渲染吗？」):
   * 编辑模式画布区域在「仅画布」与「画布+YAML 并排」两种布局下复用；
   * 非法 YAML 时保留上一次有效渲染并锁定编辑（readOnly + 错误横幅），避免画布改动覆盖坏草稿。
   */
  const editCanvasRegion = (
    <div
      // v17: 导出/复制仍通过 graphWrapperRef 读取真实 .react-flow DOM（原只挂在查看模式画布上）
      ref={graphWrapperRef}
      role="region"
      aria-label="流水线画布"
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas"
    >
      {yamlErrorAlert}
      <div className="min-h-0 flex-1 overflow-hidden">
        <WorkflowEditor
          // v16: 画布重挂序号变更时（YAML 合法改动/面板开合）以新 pipeline 重新渲染并 fitView
          key={`edit-canvas-${canvasRevision}`}
          ref={workflowEditorRef}
          pipeline={displayPipeline}
          selectedNodeId={selectedTaskId}
          onNodeSelect={handleEditorNodeSelect}
          onNodeOpenDetails={handleEditorNodeOpenDetails}
          onGraphChange={handleGraphChange}
          onDirtyChange={setEditorDirty}
          onRun={handleTriggerRun}
          // v16: 非法 YAML 时画布保持上次有效渲染但禁止编辑，防止画布改动覆盖未修复的 YAML 草稿
          readOnly={!!yamlError}
          // 2026-12：运行中只读锁；与查看模式分离，不重建画布、不丢未保存草稿
          locked={isRunLocked}
          runStates={nodeRunStates}
          onOpenRunLog={openRunLog}
          suppressHoverCards={logDialogOpen}
        />
      </div>
    </div>
  );

  /**
   * v16: 编辑模式并排 YAML 面板内容 —— 与画布同高、可拖拽宽度（ResizablePanel 包裹），
   * 仍使用页头唯一保存按钮（showSaveButton=false），避免重复保存入口。
   * v23 (2026-12-22，用户反馈画布丑/节点连线都挤在一起): 面板改为画布下方停靠（可拖拽高度），
   * 画布拿到整页宽度（1440 下 832→约 1100px），仍同时可见 YAML；这是本轮把 n8n 式大画布
   * 真正还给用户的关键——不改节点规格也能把 fitView 从 61% 提到约 80%。
   */
  const editYamlCard = (
    <Card
      role="region"
      aria-label="YAML 编辑器面板"
      className="h-full min-h-0 min-w-0 gap-0 overflow-hidden py-0"
    >
      <Suspense fallback={<YamlEditorFallback />}>
        <YamlEditor
          ref={yamlEditorRef}
          value={yamlText}
          onChange={handleYamlChange}
          // v15 (2026-12-21): 输入即标脏，避免 debounce 窗口内页头保存按钮仍禁用
          onDirty={() => setYamlDirty(true)}
          error={yamlError}
          onCursorTaskChange={handleCursorTaskChange}
          onSave={handleSave}
          saving={saving}
          // v15/v16: 并排面板仍使用页头唯一保存按钮，编辑器工具栏不重复渲染保存
          showSaveButton={false}
          variableHover={variableHover}
          fileLabel={meta.filePath}
          readOnly={isRunLocked}
        />
      </Suspense>
    </Card>
  );
  return (
    <div className="flex h-full min-h-0 flex-col gap-6 overflow-hidden bg-background p-8 [&_svg.lucide]:stroke-[1.75]">
      <header className="flex shrink-0 flex-col gap-2">
        {/* v12 (2026-12-18): 页头分三层——面包屑 / 标题+动作 / 元信息整行。
            为什么把元信息移出左栏：1280×800 下动作组与标题同排后左栏只剩 ~520px，元信息会折成两行、
            把画布压到 fitView 最小缩放下仍裁切；整行后 1280 也能单行读完项目/路径/任务/校验信息。 */}
        <div className="flex min-w-0 items-center overflow-hidden text-[12.5px] text-muted-foreground [&_nav]:text-[12.5px] [&_nav_button]:no-underline!">
          <PipelineBreadcrumb
            projectId={projectId!}
            projectName={metaRow?.project_name ?? undefined}
            definitionId={definitionId}
            pipelineName={pipeline?.name}
            isFileMode={isFileMode}
            filePath={actualFilePath}
            folderPath={breadcrumbFolderPath}
          />
        </div>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 items-center gap-2">
            <h1
              className="min-w-0 truncate text-[30px] leading-[1.1] font-semibold tracking-[-0.03em] text-foreground"
              title={displayTitle}
            >
              {displayTitle}
            </h1>
          {/* v12 (2026-12-18): 未保存用红色小点 + 文本，不再用 warning 胶囊 */}
          {dirtyBadge && (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-destructive">
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-destructive" />
              未保存
            </span>
          )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5">

              {/* v17 (2026-12-21，用户反馈「N8N 不需要专门的编辑模式」):
                  移除「编辑模式 / 查看模式」切换，打开页面即可直接编辑；仅保留 YAML 折叠开关、
                  手动保存与导出/运行。YAML 面板默认并排，折叠后恢复节点面板与帮助面板。 */}
              {!isFileMode && (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        aria-pressed={yamlPanelOpen}
                        onClick={handleToggleYamlPanel}
                        onPointerEnter={preloadYamlEditor}
                        onFocus={preloadYamlEditor}
                      >
                        {yamlPanelOpen ? (
                          <X data-icon="inline-start" aria-hidden="true" />
                        ) : (
                          <Code data-icon="inline-start" aria-hidden="true" />
                        )}
                        {yamlPanelOpen ? '隐藏 YAML' : 'YAML 编辑器'}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {yamlPanelOpen ? '隐藏 YAML 编辑器' : '显示 YAML 编辑器'}
                    </TooltipContent>
                  </Tooltip>
                  {!yamlPanelOpen && !yamlError && !isRunLocked && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          aria-pressed={nodePaletteOpen}
                          onClick={handleToggleNodePalette}
                        >
                          <Boxes data-icon="inline-start" aria-hidden="true" />
                          节点面板
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">
                        {nodePaletteOpen ? '收起节点面板' : '显示节点面板'}
                      </TooltipContent>
                    </Tooltip>
                  )}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      {/* v8 (2026-12): 保存是唯一实心主按钮，只有 dirty 时才可点；
                          v15: 画布与 YAML 共用同一保存按钮与 dirty 状态；
                          v17: 不再依赖编辑模式，始终可手动保存 */}
                      <SubmitButton
                        type="button"
                        pending={saving}
                        disabled={!hasUnsavedChanges || isRunLocked}
                        onClick={() => handleSave()}
                      >
                        {!saving && <Save data-icon="inline-start" aria-hidden="true" />}
                        保存
                      </SubmitButton>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">保存 (Ctrl+S)</TooltipContent>
                  </Tooltip>
                </>
              )}
              {/* 文件模式（非法 YAML 草稿）保持原编辑器开合能力 */}
              {isFileMode && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      aria-pressed={yamlEditorOpen}
                      onClick={handleToggleEditor}
                    >
                      {yamlEditorOpen ? (
                        <X data-icon="inline-start" aria-hidden="true" />
                      ) : (
                        <Code data-icon="inline-start" aria-hidden="true" />
                      )}
                      {yamlEditorOpen ? '关闭编辑器' : 'YAML 编辑器'}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {yamlEditorOpen ? '关闭 YAML 编辑器' : '打开 YAML 编辑器'}
                  </TooltipContent>
                </Tooltip>
              )}
              {!isFileMode && (
                // v11: 导出三动作（PNG/SVG/复制）收敛为下拉 —— 降低顶栏按钮密度，
                // 低频动作不与高频动作（YAML/保存）抢占同等视觉权重
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="ghost">
                      <Download data-icon="inline-start" aria-hidden="true" />
                      导出
                      <ChevronDown
                        data-icon="inline-end"
                        aria-hidden="true"
                        className="opacity-60"
                      />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="[&_svg.lucide]:stroke-[1.75]" align="end">
                    <DropdownMenuGroup>
                      <DropdownMenuItem onSelect={handleExportPng}>
                        <FileImage aria-hidden="true" />
                        导出 PNG
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={handleExportSvg}>
                        <Download aria-hidden="true" />
                        导出 SVG
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={handleCopy}>
                        <Copy aria-hidden="true" />
                        复制图片
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {!isFileMode && (
                // 2026-12：整体运行日志入口（居中大弹窗）；节点小条的 log 也打开同一个弹窗，
                // 只是预筛选到对应 task。没有执行记录时不显示，避免出现一个空日志入口。
                execution.latestRunId ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => openRunLog()}
                      >
                        <Terminal data-icon="inline-start" aria-hidden="true" />
                        运行日志
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">查看最近一次执行的全部日志</TooltipContent>
                  </Tooltip>
                ) : null
              )}
              {!isFileMode && (
                <Button
                  type="button"
                  // v6 (2026-08): critique P2 — 高风险时机守卫：编辑模式有未保存修改时，
                  // 运行的将是服务器上已保存的旧版本，须让用户显式确认而非静默执行
                  onClick={handleTriggerRun}
                  disabled={isRunLocked}
                >
                  <Play data-icon="inline-start" aria-hidden="true" />
                  触发运行
                </Button>
              )}
          </div>
        </div>
          <div
            data-testid="pipeline-meta"
            className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-muted-foreground"
          >
            <span className="inline-flex shrink-0 items-center gap-1">
              项目
              <span className="font-medium text-foreground/85">{meta.projectName}</span>
            </span>
            {meta.filePath && (
              <>
                <span aria-hidden="true" className="text-border">·</span>
                <span className="inline-flex min-w-0 max-w-[320px] items-center">
                  <span
                    className="truncate font-mono text-[12px] text-muted-foreground"
                    title={meta.filePath}
                  >
                    {meta.filePath}
                  </span>
                </span>
              </>
            )}
            {meta.taskCount !== undefined && (
              <>
                <span aria-hidden="true" className="text-border">·</span>
                <span className="shrink-0 tabular-nums">
                  <span className="font-mono text-foreground/85">{meta.taskCount}</span> 个任务
                </span>
              </>
            )}
            {meta.subCount !== undefined && (
              <>
                <span aria-hidden="true" className="text-border">·</span>
                <span className="shrink-0 tabular-nums">
                  <span className="font-mono text-foreground/85">{meta.subCount}</span> 条子流水线
                </span>
              </>
            )}
            <span aria-hidden="true" className="text-border">·</span>
            <span
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5',
                meta.validationFailed ? 'text-destructive' : 'text-success',
              )}
            >
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
              {meta.validationFailed ? 'YAML 校验失败' : 'YAML 校验通过'}
            </span>
            {isRunLocked ? (
              <>
                <span aria-hidden="true" className="text-border">·</span>
                <span role="status" className="inline-flex shrink-0 items-center gap-1.5 text-info">
                  <Loader2
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  运行中，画布与 YAML 已锁定
                </span>
              </>
            ) : null}
          </div>
      </header>

      {/* v2 (2026-12-23): 后端保存失败在页面内持续显示，manifest 长文本不因 toast 自动消失而丢失 */}
      {saveError && (
        <Alert variant="destructive" className="shrink-0">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>保存失败</AlertTitle>
          <AlertDescription className="break-words font-mono text-xs">
            {saveError}
          </AlertDescription>
          <AlertAction>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="关闭保存失败提示"
              onClick={() => setSaveError(null)}
            >
              <X aria-hidden="true" />
            </Button>
          </AlertAction>
        </Alert>
      )}

      {/* v8 (2026-12): 主区用官方 Card 承载 YAML 编辑器 / 画布 / 帮助面板：
          rounded-xl + ring-1 ring-foreground/10 + bg-card，替代旧自创 rounded-lg border 平直卡片；
          画布 Card 自带 bg-canvas 且不加内边距，让 WorkflowEditor 的 fitView 用满可用面积
          （1440×900 下画布高约 700px，不产生页面溢出）。 */}
      <div className="flex min-h-0 flex-1 gap-4 overflow-hidden">
        {/* v15 (2026-12-21，用户反馈): YAML 编辑器不再作为查看模式的独立入口/并排侧栏，
            统一收进编辑模式的「YAML」工作区并占满主区；文件模式（非法 YAML 草稿）保持原全宽编辑器。
            v16 (2026-12-21): 编辑模式的 YAML 面板改为与画布并排在下方渲染，此处恢复为仅文件模式全宽编辑器。 */}
        {isFileMode && (
          <Card
            role="region"
            aria-label="YAML 编辑器面板"
            className="min-h-0 min-w-0 flex-1 gap-0 overflow-hidden py-0"
          >
            {/* v2 (2026-12-23): 只有真实解析错误才显示警告；合法文件 / 修复保存后不再误报 */}
            {yamlError && (
              <Alert className="shrink-0 rounded-none border-0 border-b border-warning/25 bg-warning/[0.06] px-5 py-2.5 text-warning">
                <TriangleAlert aria-hidden="true" />
                <AlertTitle>YAML 校验失败 — 画布无法渲染，请直接在编辑器中修改</AlertTitle>
              </Alert>
            )}
            {yamlEditorOpen ? (
              <div className="min-h-0 flex-1 overflow-hidden">
                <Suspense fallback={<YamlEditorFallback />}>
                  <YamlEditor
                    ref={yamlEditorRef}
                    value={yamlText}
                    onChange={handleYamlChange}
                    // v15 (2026-12-21): 输入即标脏，避免 debounce 窗口内页头保存按钮仍禁用
                    onDirty={() => setYamlDirty(true)}
                    error={yamlError}
                    onCursorTaskChange={handleCursorTaskChange}
                    onSave={handleSave}
                    saving={saving}
                    variableHover={variableHover}
                    fileLabel={meta.filePath}
                  />
                </Suspense>
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center p-6">
                <EmptyState
                  compact
                  title="YAML 编辑器已关闭"
                  description="从页头重新打开 YAML 编辑器以继续修改该文件。"
                />
              </div>
            )}
          </Card>
        )}

        {/* 直接编辑工作台（v17，用户反馈「N8N 不需要专门的编辑模式」）：
            页面打开即可编辑，画布 + YAML 默认并排实时联动；YAML 面板打开时隐藏节点面板，
            折叠后恢复节点面板；非法 YAML 时画布只读并展示上次有效版本 + 错误横幅。 */}
        {!isFileMode && (
          <>
            {/* v13 (2026-12-21，n8n 式编辑器): 节点选择面板移到左栏（n8n 左栏语义），画布居中，
                属性/NDV 改为居中三栏弹层，不再与左栏挤占右侧空间。 */}
            {/* v16: YAML 面板打开时隐藏节点面板，避免 1440/1280 下画布被挤窄；折叠后恢复
                v23: 折叠 YAML 后不自动恢复节点面板（会把 84% 画布重新挤到 61%）；
                改为页头「节点面板」按钮显式打开，默认仍是整宽画布。 */}
            {!yamlPanelOpen && !yamlError && nodePaletteOpen && !isRunLocked && <NodePalette />}
            {/* v10.2 (Impeccable nested-cards)：编辑画布同样是工作台表面（无卡片外框），节点/组框不再嵌套卡片。
                v16 (2026-12-21): 并排时用官方 Resizable 分栏（默认画布 68% / YAML 32%，可拖拽调整），
                而不是固定百分比 + 节点面板/帮助面板同时占位导致画布被压到不可用。
                v23 (2026-12-22，用户反馈丑 + 要求参考 n8n): 并排把画布压到 832px，7 个任务被 fitView 缩到 61%
                （卡片屏幕 58px、标签 8.5px），这正是「挤/丑」的根因。改为画布在上、YAML 在下：
                - 画布获得整页宽度（1440 下约 1100px），fitView 提到约 80%，卡片/标签/连线同时变大；
                - YAML 仍同时可见、可拖拽高度、可折叠；收起后画布工作区回到整页；
                - n8n 的画布优先于配置面板，这里用上下分栏而不是左右分栏来保留「边看边改」。
                为什么不是 overlay 抽屉：overlay 会盖住右侧 verify/END 节点，上下分栏两者都不遮挡。 */}
            {yamlPanelOpen ? (
              <ResizablePanelGroup
                orientation="vertical"
                className="min-h-0 min-w-0 flex-1"
                // v16/v23: 初始布局结算与拖拽松手后重挂画布（canvasRevision++），
                // 让 React Flow 在新宽高下重新 fitView，避免按旧尺寸居中导致节点被裁切
                onLayoutChanged={() => setCanvasRevision((v) => v + 1)}
              >
                {/* 注意(react-resizable-panels v4): 数字按像素解释，百分比必须用字符串 */}
                <ResizablePanel defaultSize="70" minSize="42" className="min-h-0 min-w-0">
                  {editCanvasRegion}
                </ResizablePanel>
                <ResizableHandle withHandle className="mx-0 my-0 bg-border" />
                <ResizablePanel
                  defaultSize="30"
                  minSize="18"
                  maxSize="55"
                  className="min-h-0 min-w-0"
                >
                  {editYamlCard}
                </ResizablePanel>
              </ResizablePanelGroup>
            ) : (
              editCanvasRegion
            )}
            <PropertyPanel
              selectedNode={editingNode}
              visible={propertyPanelVisible}
              nodes={editNodes}
              edges={editEdges}
              onClose={() => {
                setPropertyPanelVisible(false);
                setEditingNode(null);
              }}
              onSave={handlePropertySave}
              onSaveGraph={handlePropertySaveGraph}
              onDelete={handlePropertyDelete}
            />
          </>
        )}

        {/* 帮助面板：40px 竖条 tab（收起）/ 320px 官方 Card 侧栏（展开） */}
        {/* v16: 并排打开 YAML 时隐藏帮助面板（全局折叠状态保留，折叠 YAML 后恢复）；
            v17: 直接编辑后同样按 YAML 面板状态判断；文件模式保持显示 */}
        {(isFileMode || !yamlPanelOpen) && (
          <HelpPanel
            minimized={helpPanelMinimized}
            onToggleMinimized={toggleHelpPanel}
          />
        )}
      </div>

      {/* 触发运行弹窗 — 仅正常模式 */}
      {!isFileMode && (
        <TriggerRunModal
          open={triggerOpen}
          onClose={() => setTriggerOpen(false)}
          defaultDefinitionId={definitionId}
          defaultProjectId={apiProjectId}
          pipelineData={pipeline!}
        />
      )}

      {/* 2026-12：运行日志居中大弹窗（节点小条 / 顶部「运行日志」共用） */}
      {!isFileMode && (
        <ExecutionLogDialog
          open={logDialogOpen}
          onOpenChange={(open) => {
            setLogDialogOpen(open);
            if (!open) setLogTaskFilter(null);
          }}
          run={execution.run}
          logs={execution.logs}
          connected={execution.connected}
          streamState={execution.streamState}
          runActive={execution.runActive}
          selectedTaskId={logTaskFilter}
          onSelectedTaskIdChange={setLogTaskFilter}
          onClearLogs={execution.clearLogs}
        />
      )}

      {/* v8 (2026-12): 受控确认弹窗（替代 AntD Modal.confirm） */}
      <ConfirmDialog
        open={pendingConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setPendingConfirm(null);
        }}
        title={pendingConfirm ? CONFIRM_COPY[pendingConfirm].title : ''}
        description={pendingConfirm ? CONFIRM_COPY[pendingConfirm].description : ''}
        confirmLabel={pendingConfirm ? CONFIRM_COPY[pendingConfirm].confirmLabel : '确认'}
        cancelLabel={pendingConfirm ? CONFIRM_COPY[pendingConfirm].cancelLabel : '取消'}
        destructive
        onConfirm={handleConfirmAction}
      />
    </div>
  );
}
