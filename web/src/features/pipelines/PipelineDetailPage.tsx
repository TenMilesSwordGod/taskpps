import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import {
  ChevronDown,
  Code,
  Copy,
  Download,
  Eye,
  FileImage,
  Pencil,
  Play,
  Save,
  TriangleAlert,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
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
import YamlEditor from './YamlEditor';
import type { YamlEditorRef, VariableHoverData } from './YamlEditor';
import { HelpPanel } from './HelpPanel';
import TriggerRunModal from '@/components/TriggerRunModal';
import PipelineBreadcrumb from '@/components/PipelineBreadcrumb';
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
type PendingConfirm = 'exit-edit' | 'discard-yaml' | 'trigger-with-dirty';

const CONFIRM_COPY: Record<
  PendingConfirm,
  { title: string; description: string; confirmLabel: string; cancelLabel: string }
> = {
  'exit-edit': {
    title: '未保存的修改',
    description: '退出编辑模式将丢失所有未保存的修改，确定继续？',
    confirmLabel: '确定退出',
    cancelLabel: '继续编辑',
  },
  'discard-yaml': {
    title: '放弃未保存的 YAML 修改？',
    description: '关闭编辑器将丢失未保存的内容。',
    confirmLabel: '放弃并关闭',
    cancelLabel: '继续编辑',
  },
  'trigger-with-dirty': {
    title: '画布存在未保存的修改',
    description: '本次运行将使用服务器上最近保存的版本，画布中的修改不会被包含。',
    confirmLabel: '仍要运行',
    cancelLabel: '返回保存',
  },
};

/** 流水线详情页 */
export default function PipelineDetailPage() {
  const { projectId, definitionId } = useParams<{ projectId: string; definitionId: string }>();
  // React Router v6 splat param：_file_/* 路由的剩余路径
  const splat = useParams<{ '*': string }>()['*'];

  // 判断是否为文件路径模式：当 URL 匹配 /pipelines/:projectId/_file_/* 时
  // 额外检测：如果 definitionId 看起来是文件路径（含 .yaml/.yml）且 route 无 splat 时，也用文件模式
  const isFileMode = !!(splat || (definitionId && !definitionId.match(/^[0-9a-fA-F]{8,}$/) && (definitionId.endsWith('.yaml') || definitionId.endsWith('.yml'))));
  const actualFilePath = splat ? decodeURIComponent(splat) : (isFileMode && definitionId ? definitionId : undefined);

  // 正常模式：通过 definition_id 加载
  const { data: pipeline, isLoading: pipelineLoading } = usePipelineById(
    !isFileMode ? definitionId : undefined, projectId
  );
  // 文件模式：通过文件路径加载原始 YAML
  const { data: fileData, isLoading: fileLoading } = usePipelineByFile(
    isFileMode ? projectId : undefined,
    isFileMode ? actualFilePath : undefined,
  );
  // v12 (2026-12): 第二轮视觉重设计 —— 标题区的元信息（项目名、文件路径、最近运行）
  // 从列表接口同一行读取：列表响应已含 project_name/file/last_run，且列表页通常已在
  // React Query 缓存中；匹配不到（直接打开文件路由等）时只回退已真实存在的字段，不编造数据。
  const { data: pipelineList } = usePipelines();

  const graphWrapperRef = useRef<HTMLDivElement>(null);
  const [triggerOpen, setTriggerOpen] = useState(false);
  // v8 (2026-12): 受控确认弹窗（替代 AntD Modal.confirm）
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  // v8 (2026-12): 画布 YAML 错误横幅可手动关闭（对应旧 Alert closable）
  const [yamlErrorDismissed, setYamlErrorDismissed] = useState(false);
  const helpPanelMinimized = useAppStore((s) => s.helpPanelMinimized);
  const toggleHelpPanel = useAppStore((s) => s.toggleHelpPanel);

  // YAML 编辑器状态
  const [yamlEditorOpen, setYamlEditorOpen] = useState(isFileMode);
  const [yamlText, setYamlText] = useState('');
  const [yamlError, setYamlError] = useState<ValidationError | null>(null);
  const [editedPipeline, setEditedPipeline] = useState<PipelineDetail | null>(null);
  const yamlEditorRef = useRef<YamlEditorRef>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  // v14 (2026-12-21，用户反馈): 查看模式点击任意节点也打开只读属性框（n8n 每个 node 都有属性面板）
  const [viewNodeDetailsId, setViewNodeDetailsId] = useState<string | null>(null);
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
    yamlSourceRef.current = null;
  }, [yamlSourceKey]);

  // v7 (2026-08): 换源后编辑器仍开着时，等新 pipeline 到达自动填充
  //（文件模式由下方 fileData 的 effect 负责）
  useEffect(() => {
    if (!isFileMode && yamlEditorOpen && pipeline && yamlSourceRef.current === null) {
      const yaml = pipelineEditorText(pipeline);
      setYamlText(yaml);
      yamlSourceRef.current = yamlSourceKey;
      setEditedPipeline(null);
      setYamlError(null);
    }
  }, [isFileMode, yamlEditorOpen, pipeline, yamlSourceKey, pipelineEditorText]);

  // v1 (2026-07): issue #206 — 可视化编辑器模式
  const [editMode, setEditMode] = useState(false);
  // v4 (2026-07): dirty 状态驱动"保存"按钮 disabled；保存成功后清除
  const [editorDirty, setEditorDirty] = useState(false);
  const [editNodes, setEditNodes] = useState<Node<EditorNodeData>[]>([]);
  const [editEdges, setEditEdges] = useState<Edge<EditorEdgeData>[]>([]);
  const [propertyPanelVisible, setPropertyPanelVisible] = useState(false);
  const [editingNode, setEditingNode] = useState<Node<EditorNodeData> | null>(null);
  const workflowEditorRef = useRef<WorkflowEditorRef>(null);
  // 进入编辑模式时是否已用 yamlToNodes(pipeline) 初始化过 editNodes/editEdges。
  // 用 ref 防重入：避免后续 render 因 pipeline 引用变化而覆盖用户在画布上的编辑结果。
  const editInitializedRef = useRef(false);

  // 保存：正常模式用 by-id，文件模式用 by-file
  const saveByIdMutation = useSavePipelineById(!isFileMode ? definitionId : undefined);
  const saveByFileMutation = useSavePipelineByFile(isFileMode ? projectId : undefined);

  const saving = isFileMode ? saveByFileMutation.isPending : saveByIdMutation.isPending;

  const handleSave = useCallback((contentOverride?: string) => {
    // v7 (2026-08): 优先使用编辑器冲刷出的最新内容，避免 debounce 窗口内保存丢输入
    const content = contentOverride ?? yamlText;
    if (!content.trim()) {
      // 旧实现直接 return，点击保存毫无反馈；空内容无法构成流水线，明确报错
      toast.error('YAML 内容为空，无法保存');
      return;
    }
    // v7 (2026-08): 请求进行中忽略重复触发（Ctrl+S 不受按钮 loading 限制）
    if (saving) return;
    // v5 (2026-09, issue #216): 保存成功后清除未保存标记
    const onSuccess = () => {
      toast.success('已保存');
      setYamlDirty(false);
    };
    if (isFileMode && actualFilePath) {
      saveByFileMutation.mutate({ file: actualFilePath, content }, {
        onSuccess,
        onError: (err: Error) => toast.error(`保存失败: ${err.message}`),
      });
    } else if (definitionId) {
      saveByIdMutation.mutate(content, {
        onSuccess,
        onError: (err: Error) => toast.error(`保存失败: ${err.message}`),
      });
    }
  }, [yamlText, saving, isFileMode, actualFilePath, definitionId, saveByFileMutation, saveByIdMutation]);

  // v1 (2026-07): issue #206 — 编辑器中保存：nodes/edges → YAML → 写回
  const handleSaveFromEditor = useCallback(() => {
    // v7 (2026-08): 与 YAML 保存一致，请求进行中忽略重复触发
    if (saving) return;
    const { pipeline: editedPipeline, errors } = nodesToYaml(editNodes, editEdges);
    if (!editedPipeline) {
      toast.error(`保存失败: ${errors.join(', ')}`);
      return;
    }
    const yaml = pipelineToYaml(editedPipeline);
    const onSuccess = () => {
      toast.success('已保存');
      // v4 (2026-07): 保存成功后清除 dirty（保存按钮回到 disabled，离开守卫同步重置）
      workflowEditorRef.current?.markClean();
      setEditorDirty(false);
    };
    if (isFileMode && actualFilePath) {
      saveByFileMutation.mutate({ file: actualFilePath, content: yaml }, {
        onSuccess,
        onError: (err: Error) => toast.error(`保存失败: ${err.message}`),
      });
    } else if (definitionId) {
      saveByIdMutation.mutate(yaml, {
        onSuccess,
        onError: (err: Error) => toast.error(`保存失败: ${err.message}`),
      });
    }
  }, [editNodes, editEdges, saving, isFileMode, actualFilePath, definitionId, saveByFileMutation, saveByIdMutation]);

  // v2 (2026-07): 未保存修改的离开守卫
  // v5 (2026-09, issue #216): 守卫范围从「仅编辑模式」扩展到「编辑模式或查看模式 YAML 编辑器」；
  // 查看模式没有 workflowEditorRef，用 yamlDirtyRef 读取最新值（避免闭包过期）。
  const yamlDirtyRef = useRef(false);
  useEffect(() => {
    yamlDirtyRef.current = yamlDirty;
  }, [yamlDirty]);

  useEffect(() => {
    if (!editMode && !yamlEditorOpen) return;
    const handler = (e: BeforeUnloadEvent) => {
      if (workflowEditorRef.current?.isDirty || yamlDirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [editMode, yamlEditorOpen]);

  // v5 (2026-09, issue #216): 补齐「保存 (Ctrl+S)」提示承诺的快捷键（旧实现仅画布支持 Delete/Backspace）
  useEffect(() => {
    if (!editMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveFromEditor();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editMode, handleSaveFromEditor]);

  // v4 (2026-07): 退出编辑模式时清除 dirty 指示，避免残留到下次进入
  useEffect(() => {
    if (!editMode) setEditorDirty(false);
  }, [editMode]);

  // v14: 进入编辑模式后关闭查看模式的只读属性框，避免切换模式时旧弹层重新出现
  useEffect(() => {
    if (editMode) setViewNodeDetailsId(null);
  }, [editMode]);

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
    setSelectedTaskId(nodeId);
    const node = editNodes.find((n) => n.id === nodeId);
    if (node) {
      setEditingNode(node);
      setPropertyPanelVisible(true);
    }
  }, [editNodes]);

  // 编辑器节点属性保存
  // v4 (2026-07): 同步画布内部状态，否则属性面板改名后画布节点文字不变
  const handlePropertySave = useCallback((updatedNode: Node<EditorNodeData>) => {
    workflowEditorRef.current?.updateNode(updatedNode);
    setEditNodes(prev => prev.map(n => n.id === updatedNode.id ? updatedNode : n));
  }, []);

  // 编辑器节点删除
  // v4 (2026-07): 委托给 WorkflowEditor 的 handleDeleteNode（单数据源）
  const handlePropertyDelete = useCallback((nodeId: string) => {
    workflowEditorRef.current?.deleteNode(nodeId);
  }, []);

  // graph 变化回调
  const handleGraphChange = useCallback((nodes: Node<EditorNodeData>[], edges: Edge<EditorEdgeData>[]) => {
    setEditNodes(nodes);
    setEditEdges(edges);
  }, []);

  // v2 (2026-07): issue #206 / bug #39 — 进入编辑模式时必须用 yamlToNodes(pipeline)
  // 初始化 editNodes/editEdges。否则 WorkflowEditor 仅在保存/连线时触发 onGraphChange，
  // 初始不回调，导致 editNodes 长期为空；保存时 nodesToYaml([],[]) 找不到 __pipeline__
  // 节点而得到 name='unnamed'、pipelines=[]。这里与 WorkflowEditor 内部节点 ID 对齐，
  // 保证保存序列化能还原真实流水线名与 SubPipeline/Task 结构。
  // 退出编辑模式时重置标记，使再次进入能重新从最新 pipeline 初始化。
  // v3 (2026-07): 数据源改为 displayPipeline —— 查看模式 YAML 编辑器里的未保存修改
  // 必须带入编辑模式，否则切换时画布回退到 API 旧数据（e2e 压力测试暴露的不一致）。
  useEffect(() => {
    if (editMode && !isFileMode && pipeline) {
      if (!editInitializedRef.current) {
        const source = yamlEditorOpen && editedPipeline ? editedPipeline : pipeline;
        const g = yamlToNodes(source);
        setEditNodes(g.nodes);
        setEditEdges(g.edges);
        editInitializedRef.current = true;
      }
    } else {
      editInitializedRef.current = false;
    }
  }, [editMode, pipeline, editedPipeline, yamlEditorOpen, isFileMode]);

  // v2 (2026-07): 文件模式下，数据加载后自动填充编辑器
  useEffect(() => {
    if (isFileMode && fileData && !yamlText) {
      setYamlText(fileData.raw_content);
      yamlSourceRef.current = yamlSourceKey;
      // 对原始 YAML 做一次解析，生成 yamlError（但不阻止编辑器显示）
      const result = parseYamlToPipeline(fileData.raw_content);
      if (!result.success) {
        setYamlError(result.error!);
      }
    }
  }, [isFileMode, fileData, yamlText, yamlSourceKey]);

  // v7 (2026-08): YAML 草稿的 beforeunload 守卫（与编辑模式对齐）。
  // 旧实现只在 editMode 注册，view 模式下有未保存 YAML 时刷新/关标签页静默丢稿。
  useEffect(() => {
    if (!yamlEditorOpen || !yamlDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [yamlEditorOpen, yamlDirty]);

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
    if (pendingConfirm === 'exit-edit') {
      setEditMode(false);
    } else if (pendingConfirm === 'trigger-with-dirty') {
      setTriggerOpen(true);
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
  }, [pendingConfirm, pipeline, pipelineEditorText, yamlSourceKey, isFileMode, fileData]);

  // YAML 内容变化时解析并更新流程图
  const handleYamlChange = useCallback((text: string) => {
    setYamlText(text);
    // v6 (2026-08): 用户输入即产生未保存草稿
    // v5 (2026-09, issue #216): 任何编辑都标记未保存，供工具栏与 beforeunload 使用
    setYamlDirty(true);
    const result = parseYamlToPipeline(text);
    if (result.success) {
      setEditedPipeline(result.pipeline!);
      setYamlError(null);
    } else {
      setYamlError(result.error!);
      // 保留上一次有效的 pipeline，不更新
    }
  }, []);

  // 查看模式点击画布节点 → 选中 + YAML 编辑器滚动到对应行
  // v3 (2026-07): 统一为 WorkflowEditor 后节点 ID 为 __task__<sub>.<task> 格式
  const handleViewNodeSelect = useCallback((nodeId: string | null) => {
    setSelectedTaskId(nodeId);
    // v14: 查看模式单击节点打开只读属性框；点空白关闭
    setViewNodeDetailsId(nodeId);
    if (!nodeId || !yamlEditorOpen) return;
    const taskName = nodeId.startsWith('__task__')
      ? nodeId.slice('__task__'.length).split('.').pop()!
      : nodeId;
    const escaped = taskName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lines = yamlText.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].match(new RegExp(`-\\s+name:\\s+${escaped}\\b`))) {
        yamlEditorRef.current?.scrollToLine(i + 1);
        return;
      }
    }
  }, [yamlEditorOpen, yamlText]);

  // 显示的 pipeline：编辑器打开时用编辑后的版本，否则用 API 版本
  const displayPipeline: PipelineDetail | undefined = useMemo(() => {
    if (yamlEditorOpen && editedPipeline) return editedPipeline;
    return pipeline;
  }, [yamlEditorOpen, editedPipeline, pipeline]);

  // v14 (2026-12-21): 查看模式只读属性框的数据源 —— 复用 YAML→节点→连线的统一反序列化，
  // 输入/输出栏与画布依赖一致；仅在查看模式详情打开时读取节点，不参与编辑模式状态。
  const viewGraph = useMemo(() => {
    if (!displayPipeline) return { nodes: [], edges: [] };
    return yamlToNodes(displayPipeline);
  }, [displayPipeline]);
  const viewDetailsNode = useMemo(
    () => viewGraph.nodes.find((n) => n.id === viewNodeDetailsId) ?? null,
    [viewGraph, viewNodeDetailsId],
  );

  // v12 (2026-12): 列表行匹配 + 详情元信息聚合。
  // 为什么放在 displayPipeline 之后：YAML 编辑时的未保存内容也应实时反映任务/子流水线计数。
  const metaRow = useMemo(() => {
    const items = pipelineList?.items ?? [];
    if (isFileMode) {
      return items.find((it) => it.project_id === projectId && it.file === actualFilePath);
    }
    return items.find((it) => it.id === definitionId);
  }, [pipelineList, isFileMode, projectId, actualFilePath, definitionId]);

  const meta = useMemo(() => {
    const subPipelines = displayPipeline?.pipelines ?? [];
    const hasStructure = !!displayPipeline;
    return {
      projectName: metaRow?.project_name || projectId || '—',
      filePath: isFileMode ? actualFilePath : metaRow?.file,
      subCount: hasStructure ? subPipelines.length : undefined,
      taskCount: hasStructure
        ? (displayPipeline?.tasks?.length ?? 0) +
          subPipelines.reduce((sum, sub) => sum + (sub.tasks?.length ?? 0), 0)
        : undefined,
      // v4 (2026-12): 校验态来自真实解析结果/列表摘要，不再用装饰性对勾方块
      validationFailed: isFileMode || !!yamlError || metaRow?.valid === false,
    };
  }, [displayPipeline, metaRow, isFileMode, yamlError, actualFilePath, projectId]);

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
  const { data: credentials } = useCredentials(projectId, hasCredentialRef && isAdmin);

  const variableHover = useMemo<VariableHoverData | undefined>(() => {
    if (!yamlText) return undefined;
    const agentMap = new Map<string, AgentVariableSource>();
    for (const agent of agentsWithConfig ?? []) {
      agentMap.set(agent.agent_id, agent);
      if (agent.name) agentMap.set(agent.name, agent);
    }
    const credentialMap = new Map<string, CredentialVariableSource>();
    for (const credential of credentials ?? []) {
      credentialMap.set(credential.id, credential);
      credentialMap.set(credential.name, credential);
    }
    return {
      index: buildVariableIndex(yamlText),
      agents: agentMap,
      credentials: credentialMap,
      credentialsUnavailable: hasCredentialRef && !isAdmin,
    };
  }, [yamlText, agentsWithConfig, credentials, hasCredentialRef, isAdmin]);

  // v13 (2026-12-21): 页面顶栏与画布底部 Execute 胶囊共用的触发入口，统一做 dirty 守卫
  const handleTriggerRun = useCallback(() => {
    if (editMode && workflowEditorRef.current?.isDirty) {
      setPendingConfirm('trigger-with-dirty');
      return;
    }
    setTriggerOpen(true);
  }, [editMode]);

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
  const dirtyBadge = !editMode && yamlEditorOpen && yamlDirty;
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

              {/* v1 (2026-07): issue #206 — 编辑/查看模式切换（outline 次级动作） */}
              {!isFileMode && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        // v2 (2026-07): 切换到查看模式前检查未保存修改
                        if (editMode && workflowEditorRef.current?.isDirty) {
                          // v8 (2026-12): Modal.confirm → 受控 ConfirmDialog
                          setPendingConfirm('exit-edit');
                        } else {
                          setEditMode((prev) => !prev);
                        }
                      }}
                    >
                      {editMode ? (
                        <Eye data-icon="inline-start" aria-hidden="true" />
                      ) : (
                        <Pencil data-icon="inline-start" aria-hidden="true" />
                      )}
                      {editMode ? '查看模式' : '编辑模式'}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {editMode ? '退出编辑模式' : '进入编辑模式'}
                  </TooltipContent>
                </Tooltip>
              )}
              {editMode && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    {/* v8 (2026-12): 保存是编辑模式的唯一实心主按钮，只有 dirty 时才可点 */}
                    <SubmitButton
                      type="button"
                      pending={saving}
                      disabled={!editorDirty}
                      onClick={handleSaveFromEditor}
                    >
                      {!saving && <Save data-icon="inline-start" aria-hidden="true" />}
                      保存
                    </SubmitButton>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">保存 (Ctrl+S)</TooltipContent>
                </Tooltip>
              )}
              {!editMode && (
                <>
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
                  {!isFileMode && (
                    // v11: 导出三动作（PNG/SVG/复制）收敛为下拉 —— 降低顶栏按钮密度，
                    // 低频动作不与高频动作（编辑模式/YAML）抢占同等视觉权重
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
                </>
              )}
              {!isFileMode && (
                <Button
                  type="button"
                  // v6 (2026-08): critique P2 — 高风险时机守卫：编辑模式有未保存修改时，
                  // 运行的将是服务器上已保存的旧版本，须让用户显式确认而非静默执行
                  onClick={handleTriggerRun}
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
          </div>
      </header>

      {/* v8 (2026-12): 主区用官方 Card 承载 YAML 编辑器 / 画布 / 帮助面板：
          rounded-xl + ring-1 ring-foreground/10 + bg-card，替代旧自创 rounded-lg border 平直卡片；
          画布 Card 自带 bg-canvas 且不加内边距，让 WorkflowEditor 的 fitView 用满可用面积
          （1440×900 下画布高约 700px，不产生页面溢出）。 */}
      <div className="flex min-h-0 flex-1 gap-4 overflow-hidden">
        {isFileMode && (
          <Card
            role="region"
            aria-label="YAML 编辑器面板"
            className="min-h-0 min-w-0 flex-1 gap-0 overflow-hidden py-0"
          >
            <Alert className="shrink-0 rounded-none border-0 border-b border-warning/25 bg-warning/[0.06] px-5 py-2.5 text-warning">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>YAML 校验失败 — 画布无法渲染，请直接在编辑器中修改</AlertTitle>
            </Alert>
            {yamlEditorOpen ? (
              <div className="min-h-0 flex-1 overflow-hidden">
                <YamlEditor
                  ref={yamlEditorRef}
                  value={yamlText}
                  onChange={handleYamlChange}
                  error={yamlError}
                  onCursorTaskChange={handleCursorTaskChange}
                  onSave={handleSave}
                  saving={saving}
                  variableHover={variableHover}
                  fileLabel={meta.filePath}
                />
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

        {/* YAML 编辑器面板 — 仅查看模式；与画布并排的官方 Card */}
        {!isFileMode && !editMode && yamlEditorOpen && (
          <Card
            role="region"
            aria-label="YAML 编辑器面板"
            className="min-h-0 min-w-0 shrink-0 gap-0 overflow-hidden py-0"
            style={{ width: '40%', minWidth: 320 }}
          >
            <YamlEditor
              ref={yamlEditorRef}
              value={yamlText}
              onChange={handleYamlChange}
              error={yamlError}
              onCursorTaskChange={handleCursorTaskChange}
              onSave={handleSave}
              saving={saving}
              variableHover={variableHover}
              fileLabel={meta.filePath}
            />
          </Card>
        )}

        {/* DAG 画布 — 文件模式下隐藏，仅查看模式；复用 WorkflowEditor（readOnly） */}
        {!isFileMode && !editMode && (
          <div
            ref={graphWrapperRef}
            role="region"
            aria-label="流水线画布"
            className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas"
          >
            {/* v10.2 (2026-12-18，Impeccable nested-cards + Linear “Structure should be felt not seen”)：
                画布是工作台表面而不是内容 Card；去外框圆角/描边/阴影，避免与节点卡形成 Card 套 Card。
                画布本身用整块 bg-canvas 与页面区分，节点卡保持轻浮层。 */}
            {/* v1 (2026-07): issue #195 — 画布错误态横幅 */}
            {yamlEditorOpen && yamlError && !yamlErrorDismissed && (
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
            )}
            <div className="min-h-0 flex-1 overflow-hidden">
              <WorkflowEditor
                pipeline={displayPipeline}
                selectedNodeId={selectedTaskId}
                onNodeSelect={handleViewNodeSelect}
                onRun={handleTriggerRun}
                readOnly
              />
            </div>
          </div>
        )}

        {/* 编辑模式 — 可编辑画布 + 右侧节点面板（NodePalette/PropertyPanel 由 workflow 域维护） */}
        {!isFileMode && editMode && (
          <>
            {/* v13 (2026-12-21，n8n 式编辑器): 节点选择面板移到左栏（n8n 左栏语义），画布居中，
                属性/NDV 改为居中三栏弹层，不再与左栏挤占右侧空间。 */}
            <NodePalette />
            {/* v10.2 (Impeccable nested-cards)：编辑画布同样是工作台表面（无卡片外框），节点/组框不再嵌套卡片。 */}
            <div
              role="region"
              aria-label="流水线画布"
              className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas"
            >
              <div className="min-h-0 flex-1 overflow-hidden">
                <WorkflowEditor
                  ref={workflowEditorRef}
                  pipeline={displayPipeline}
                  selectedNodeId={selectedTaskId}
                  onNodeSelect={handleEditorNodeSelect}
                  onNodeOpenDetails={handleEditorNodeOpenDetails}
                  onGraphChange={handleGraphChange}
                  onDirtyChange={setEditorDirty}
                  onRun={handleTriggerRun}
                  readOnly={!editMode}
                />
              </div>
            </div>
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
              onDelete={handlePropertyDelete}
            />
          </>
        )}

        {/* 帮助面板：40px 竖条 tab（收起）/ 320px 官方 Card 侧栏（展开） */}
        <HelpPanel
          minimized={helpPanelMinimized}
          onToggleMinimized={toggleHelpPanel}
        />
      </div>

      {/* v14 (2026-12-21): 查看模式节点属性框（只读三栏 NDV）。点击画布任意节点打开，关闭不影响选中态。 */}
      {!isFileMode && !editMode && viewDetailsNode && (
        <PropertyPanel
          selectedNode={viewDetailsNode}
          visible={viewNodeDetailsId !== null}
          readOnly
          nodes={viewGraph.nodes}
          edges={viewGraph.edges}
          onClose={() => setViewNodeDetailsId(null)}
          onSave={() => {}}
          onDelete={() => {}}
        />
      )}

      {/* 触发运行弹窗 — 仅正常模式 */}
      {!isFileMode && (
        <TriggerRunModal
          open={triggerOpen}
          onClose={() => setTriggerOpen(false)}
          defaultDefinitionId={definitionId}
          pipelineData={pipeline!}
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
