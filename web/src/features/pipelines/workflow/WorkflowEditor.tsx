import { useCallback, useMemo, useRef, DragEvent, useState, useEffect, forwardRef, useImperativeHandle, type RefObject } from 'react';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Panel,
  useStore,
  useNodesState,
  useEdgesState,
  addEdge,
  type Connection,
  type Node,
  type Edge,
  type OnNodesChange,
  type OnEdgesChange,
  type OnConnect,
  type NodeTypes,
  type NodeMouseHandler,
  type ReactFlowInstance,
  applyNodeChanges,
  applyEdgeChanges,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './workflow.css';
import { toast } from 'sonner';
import { ImageDown, LayoutTemplate, Maximize2Icon, Play } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import EditorTaskNode from './nodes/EditorTaskNode';
import EditorSubPipelineNode from './nodes/EditorSubPipelineNode';
import EditorPostParentNode from './nodes/EditorPostParentNode';
import EditorPostChildNode from './nodes/EditorPostChildNode';
import EditorStartEndNode from './nodes/EditorStartEndNode';
import EditorPipelineNode from './nodes/EditorPipelineNode';
import { ReadOnlyCtx } from './nodes/ReadOnlyContext';
import { yamlToNodes } from './yamlToNodes';
import { layoutGraph } from './layoutGraph';
import { applyCollapse } from './collapse';
import type { EditorNodeData, EditorEdgeData } from './yamlToNodes';
import type { PipelineDetail, TaskYAML } from '@/types';
import { exportAsPng } from '@/utils/exportImage';
import { validateDrop, findDropParentContext, getAbsolutePosition, type DropContext } from './validateDrop';
import { WORKFLOW_LAYOUT, WORKFLOW_NODE_SIZES, WORKFLOW_EDGE, taskNodeHeight, workflowArrow } from './nodeMetrics';
import { pickReadOnlyNodeChanges } from './workflowNodeChanges';
import { fitSubPipelineContainers } from './containerAutoFit';
import { WorkflowActionsCtx, type WorkflowActions } from './WorkflowActionsContext';
import AddNextNodeDialog from './AddNextNodeDialog';
import { createTaskDefaults } from './taskDefaults';
import { RunStatusCtx, type NodeRunState } from './RunStatusContext';
import { NodeHoverCardSuppressCtx } from './nodes/NodeHoverCardContext';

/**
 * v2 (2026-12-23，swarm B8/B9 修复): 从节点面板/右键菜单连续新增同名节点时，
 * 旧实现直接使用模板标签，产生同名任务/子流水线，保存时被后端 400 或子流水线被静默合并。
 * 这里为新节点生成唯一的显示名/任务名（后缀 2、3…），从源头避免非法 YAML。
 */
function makeUniqueName(base: string, existing: Set<string>): string {
  if (!existing.has(base)) return base;
  let suffix = 2;
  while (existing.has(`${base} ${suffix}`)) suffix += 1;
  return `${base} ${suffix}`;
}

/** 为新增的 Task/SubPipeline/Post 子节点生成不冲突的名称（同容器内唯一，与后端校验一致） */
function ensureUniqueNodeName(
  newNode: Node<EditorNodeData>,
  nodes: Node<EditorNodeData>[],
): Node<EditorNodeData> {
  if (!newNode.data) return newNode;
  if (newNode.type === 'editorSubPipeline') {
    const names = new Set(
      nodes
        .filter((n) => n.type === 'editorSubPipeline')
        .map((n) => (n.data as EditorNodeData | undefined)?.label)
        .filter((v): v is string => typeof v === 'string'),
    );
    const label = typeof newNode.data.label === 'string' ? newNode.data.label : '新 SubPipeline';
    newNode.data = { ...newNode.data, label: makeUniqueName(label, names) };
  } else if (newNode.type === 'editorTask' || newNode.type === 'editorPostChild') {
    const task = newNode.data.task as TaskYAML | undefined;
    if (task && typeof task.name === 'string') {
      const names = new Set(
        nodes
          .filter(
            (n) =>
              n.parentId === newNode.parentId &&
              (n.type === 'editorTask' || n.type === 'editorPostChild'),
          )
          .map((n) => (n.data as EditorNodeData | undefined)?.task?.name)
          .filter((v): v is string => typeof v === 'string'),
      );
      const unique = makeUniqueName(task.name, names);
      if (unique !== task.name) {
        newNode.data = { ...newNode.data, task: { ...task, name: unique } };
      }
    }
  }
  return newNode;
}

/**
 * 可编辑工作流画布组件
 * 将只读 PipelineGraph 升级为 n8n 式可编辑画布
 *
 * 支持:
 *   - 节点拖拽/缩放/平移
 *   - 端口连线（in/out/post）
 *   - 来自 NodePalette 的拖拽新增节点（含容器嵌套校验）
 *   - 选中节点触发 PropertyPanel
 *   - 右键菜单（节点上下文 + 画布上下文）
 *   - 容器折叠/展开
 *   - 工具栏（自动布局/适应窗口/导出图片）
 * v3 (2026-07): 移除内部"保存"按钮（假保存不写后端），
 *   保存由父组件 PipelineDetailPage 的 handleSaveFromEditor 统一负责。
 *   新增 isDirty ref 暴露，供父组件做 beforeunload 和模式切换守卫。
 *   - YAML 双向同步
 *
 * v2 (2026-07): 补充 5 项功能—handleDrop校验 + 右键菜单 + 折叠展开 + 工具栏 + SVG图标
 */

const NODE_TYPES: NodeTypes = {
  editorTask: EditorTaskNode,
  editorSubPipeline: EditorSubPipelineNode,
  editorPostParent: EditorPostParentNode,
  editorPostChild: EditorPostChildNode,
  editorStartEnd: EditorStartEndNode,
  editorPipeline: EditorPipelineNode,
};

export interface WorkflowEditorRef {
  deleteNode: (nodeId: string) => void;
  /** 更新单个节点（属性面板编辑后同步到画布，避免受控数据与画布脱节） */
  updateNode: (node: Node<EditorNodeData>) => void;
  /**
   * 2026-12-23：属性弹窗内编辑上下游依赖后会同时产生节点（depends_on）与连线变化，
   * 必须一次性写回画布内部状态并回传父组件，否则画布/YAML 与弹窗保存结果不一致。
   */
  updateGraph: (
    updatedNodes: Node<EditorNodeData>[],
    updatedEdges: Edge<EditorEdgeData>[],
  ) => void;
  /** 保存成功后清除 dirty 状态（由父组件在保存成功回调中调用） */
  markClean: () => void;
  /** 画布是否有未保存修改（供父组件做 beforeunload/模式切换守卫） */
  readonly isDirty: boolean;
}

interface WorkflowEditorProps {
  pipeline?: PipelineDetail;
  taskStatuses?: Record<string, unknown>;
  selectedNodeId: string | null;
  onNodeSelect: (nodeId: string | null) => void;
  onGraphChange?: (nodes: Node<EditorNodeData>[], edges: Edge<EditorEdgeData>[]) => void;
  /** dirty 状态变化回调，供父组件驱动"保存"按钮的 disabled 状态 */
  onDirtyChange?: (dirty: boolean) => void;
  readOnly?: boolean;
  /**
   * 2026-12：运行中只读锁。
   * 与 readOnly（查看模式）区分：查看模式会随 pipeline prop 重建画布，
   * 运行锁只禁用编辑交互，不重建画布，避免运行开始时冲掉用户尚未保存的草稿。
   */
  locked?: boolean;
  /** 画布节点运行态（按节点 id），由流水线详情页从最新一次 run 映射而来；不写入 node.data */
  runStates?: Record<string, NodeRunState>;
  /** 点击节点状态小条的日志入口 */
  onOpenRunLog?: (taskName: string) => void;
  /** 日志弹窗等覆盖层打开时抑制节点悬浮卡，避免其 portal 盖在弹窗上 */
  suppressHoverCards?: boolean;
  /**
   * v13 (2026-12-21，n8n 式画布)：双击节点 / 点击悬浮工具条「节点属性」时请求打开三栏详情。
   * 不直接复用 onNodeSelect：单击只负责选中（显示工具条），详情打开由父页面决定，
   * 避免编辑模式单选就弹出覆盖整块画布的 NDV。
   */
  onNodeOpenDetails?: (nodeId: string) => void;
  /** v13: 画布底部居中 n8n 式「执行」主操作胶囊；由父页面提供统一触发入口（含 dirty 守卫） */
  onRun?: () => void;
}

/** 右键菜单状态 */
interface ContextMenuState {
  open: boolean;
  x: number;
  y: number;
  type: 'pane' | 'node';
  nodeId?: string;
  nodeType?: string;
}

/**
 * 右键菜单项（v8 2026-12）
 * 为什么不再用旧版 MenuProps：迁移后右键菜单基于 shadcn DropdownMenu，
 * 用最小结构描述项并由 DropdownMenuGroup/DropdownMenuItem 渲染，保持顺序与 disabled/danger 语义。
 */
interface ContextMenuItem {
  key: string;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

/**
 * fitView 参数（v9 2026-12）
 *
 * 为什么不再固定 padding: 0.3：旧参数让视口每边留 30%，只有 40% 面积可用，
 * 1440×900 下整个 DAG 被缩到 ~0.56（节点标题实际 ≈7px）。
 * 现在普通流水线 padding 0.06、maxZoom 1、minZoom 0.55，保证首屏至少可读；
 * 超过 24 个节点的大图才放宽 minZoom / padding，优先「看得全」，用户仍可手动缩放。
 */
export function getCanvasFitOptions(nodeCount: number) {
  const crowded = nodeCount > 24;
  const medium = nodeCount > 14;
  return {
    padding: crowded ? 0.04 : 0.05,
    includeHiddenNodes: false,
    maxZoom: 1.15,
    // v10 (2026-12): 节点收敛为 280×50 + 紧凑布局后总高约 666，1440×900 下 fit 可达 1.0 倍；
    // 典型 2–3 组流程（≤14 节点）minZoom 提到 0.9，确保标题 13px / 命令 12px 渲染可读（W1）；
    // 中等图 0.55、>24 节点大图 0.12（优先概览，可平移/手动缩放）。
    // v13 (2026-12-21，LTR + 图标瓦片): 6 列节点 + 3 分组在 1440×900 下 fit 约 0.9；
    // 编辑模式左侧节点面板占 252px 后，画布约需 0.73 缩放才能完整看到 START→END，
    // 因此典型流程下限放到 0.7（仍保证 14px 标题/12px 摘要可读）；超宽图允许平移。
    // v19 (2026-12-22，用户反馈 node display 太拥挤后加宽节点): 节点盒 80→104、标签 116→140，
    // build-and-test 在 1440×900 + YAML 并排下 fitView 需要约 0.66，若仍 clamp 在 0.7 会把
    // START/END 各裁掉约 5px；1280×800 并排时需要约 0.58。因此典型流程下限 0.7→0.58：
    // 1440 下实际按 fit 计算约 0.66（节点屏幕宽 68.6px，仍比旧 80×0.75=60px 宽 14%），
    // 1280 下约 0.58 完整显示整图（不裁切 START/END），仍高于 medium 图的 0.5 与 0.12。
    // v21 (2026-12-22，按 n8n 重做节点): 卡片 96×96（原 104×80）、标签 140、START/END 也改为
    // 96 卡片后，1440 下 fit≈0.61；1280 并排需要约 0.54（0.58 会裁切 START/END 各约 21px）。
    // 典型流程下限 0.58→0.52，保持 1440 实际 fit≈0.61 不变、1280 完整显示；仍高于 medium 0.5。
    minZoom: crowded ? 0.12 : medium ? 0.5 : 0.52,
  };
}

/**
 * 当前缩放百分比读数（v9 2026-12）
 *
 * 为什么单独拆成组件：缩放值放在 React Flow store 里，用 useStore 精确订阅 transform[2]，
 * 仅该读数重渲染，不会把 WorkflowEditor 整棵树拖进每次 pan/zoom 的重渲染。
 * 位置放 bottom-center：左下 MiniMap、右下 Controls 互不遮挡（W2/W3）。
 */
function CanvasZoomReadout({ canvasRef }: { canvasRef: RefObject<HTMLDivElement | null> }) {
  const zoom = useStore((state) => state.transform[2]);
  // v22 (2026-12-22，用户反馈「连线也不好看」): n8n 在画布容器上维护 zoom compensation，
  // 连线/箭头/端口随 zoom 反向缩放，保证 fitView 缩小后连线仍是 2px 屏幕线宽、箭头仍清晰。
  // 这里用 React Flow store 的实时 zoom 把 1/zoom 写到 .workflow-canvas CSS 变量；
  // clamp 最小 0.2（现有 minZoom 0.12 的大图下限）避免极端图放大端口到离谱尺寸。
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    el.style.setProperty('--workflow-zoom-compensation', String(1 / Math.max(zoom, 0.2)));
  }, [zoom, canvasRef]);
  // v9 (2026-12): 放在左下 MiniMap 右侧（bottom-left + CSS margin-left），避免与画布底部 END 节点重叠
  return (
    <Panel position="bottom-left" className="workflow-zoom-readout pointer-events-none">
      {/* v11 (2026-12): 缩放读数统一用官方 Badge 表面（中性 secondary），不再手写独立胶囊 */}
      <Badge
        variant="secondary"
        className="inline-flex h-7 items-center rounded-full border border-border/70 bg-background/75 px-2.5 font-mono text-[11px] font-medium tabular-nums text-muted-foreground shadow-[var(--shadow-soft)] backdrop-blur-xl"
        aria-label={`当前缩放 ${Math.round(zoom * 100)}%`}
      >
        {Math.round(zoom * 100)}%
      </Badge>
    </Panel>
  );
}

const WorkflowEditor = forwardRef<WorkflowEditorRef, WorkflowEditorProps>(function WorkflowEditor({
  pipeline,
  selectedNodeId,
  onNodeSelect,
  onGraphChange,
  onDirtyChange,
  readOnly = false,
  locked = false,
  runStates,
  onOpenRunLog,
  suppressHoverCards = false,
  onNodeOpenDetails,
  onRun,
}, ref) {
  // 交互是否锁死：查看模式与运行中只读锁都禁止编辑；查看模式另有「跟随 pipeline 重建」语义。
  const interactionsLocked = readOnly || locked;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const reactFlowInstanceRef = useRef<ReactFlowInstance | null>(null);

  // 追踪画布是否有未保存修改
  const [isDirty, setIsDirty] = useState(false);
  // v5 (2026-07): 统一 dirty 设置入口 —— 同步 state、ref 与父组件回调，
  // 供"保存"按钮 disabled 状态使用
  const setDirty = useCallback((dirty: boolean) => {
    setIsDirty(dirty);
    onDirtyChange?.(dirty);
  }, [onDirtyChange]);
  // v3 (2026-07): ref 同步 isDirty，供 useImperativeHandle 暴露给父组件
  // 不用状态值的原因是 useImperativeHandle 的 getter 需要稳定引用
  const isDirtyRef = useRef(false);
  useEffect(() => { isDirtyRef.current = isDirty; }, [isDirty]);

  // 右键菜单状态
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  // v13 (2026-12-21): Add next 节点选择弹层的来源节点（n8n 节点右侧 + / 悬浮条「添加下一步」）
  const [addNextSourceId, setAddNextSourceId] = useState<string | null>(null);

  // v2 (2026-07): 原实现用 useMemo 在渲染期 setState 重置画布（React 反模式），
  // 且重置条件只看 name / pipelines.length，任务结构变化不会同步，是"布局跳动/状态
  // 被覆盖"的根因之一。现在改为：
  //   - 挂载时用 lazy state 计算初始图（编辑模式进入时由父组件保证 pipeline 最新）
  //   - 查看模式（readOnly）用 useEffect 响应 pipeline 变化，实时跟随 YAML 预览
  const [initialGraph] = useState(() =>
    pipeline
      ? yamlToNodes(pipeline)
      : { nodes: [] as Node<EditorNodeData>[], edges: [] as Edge<EditorEdgeData>[] },
  );

  const [nodes, setNodes, onNodesChangeRaw] = useNodesState<Node<EditorNodeData>>(initialGraph.nodes as Node<EditorNodeData>[]);
  const [edges, setEdges, onEdgesChangeRaw] = useEdgesState<Edge<EditorEdgeData>>(initialGraph.edges as Edge<EditorEdgeData>[]);

  // 查看模式：pipeline 变化（YAML 实时预览）即重建画布；编辑模式保持非受控，
  // 避免外部数据刷新覆盖用户正在进行的编辑。
  useEffect(() => {
    if (!readOnly || !pipeline) return;
    const g = yamlToNodes(pipeline);
    setNodes(g.nodes as Node<EditorNodeData>[]);
    setEdges(g.edges as Edge<EditorEdgeData>[]);
    setDirty(false);
    // v2 (2026-07): 数据重建后等 React Flow 完成节点测量再适配视图。
    // 否则大图重建后视口停在旧位置，用户只能看到局部（截图验证的 UX 问题）。
    // v9 (2026-12): 使用新的 fitView 参数（不再 0.3 padding 把 DAG 缩成小图）；
    // 延迟从 50→70ms，给只读 dimensions 回写留出测量时机。
    const timer = setTimeout(() => {
      reactFlowInstanceRef.current?.fitView(getCanvasFitOptions(g.nodes.length));
    }, 70);
    return () => clearTimeout(timer);
  }, [readOnly, pipeline, setNodes, setEdges, setDirty]);

  // 连线处理
  const onConnect: OnConnect = useCallback(
    (connection: Connection) => {
      if (interactionsLocked) return;
      if (connection.source === connection.target) return;

      // bug #35 关联：连线改变 edges，需同步回传父组件 editEdges，
      // 否则新增连线在保存时丢失。
      const newEdge: Edge<EditorEdgeData> = {
        ...connection,
        type: 'default',
        // v8 (2026-12): 连线颜色改用语义 token，跟随 light/dark 主题
        // v9 (2026-12): 用户手动建立的连接用唯一强调色（墨蓝）即时反馈，区别于只读推导出的中性边
        // v22 (2026-12-22，用户反馈连线也不好看): 对齐 n8n —— 连线统一中性灰，不再用墨蓝强调色；
        // 拖拽过程中的反馈由 React Flow connection line 提供，落盘后的边与自动推导边同款。
        markerEnd: workflowArrow('var(--edge)'),
        style: { stroke: 'var(--edge)', strokeWidth: WORKFLOW_EDGE.strokeWidth },
        data: {
          edgeType: 'explicit',
          explicit: true,
          implicit: false,
        },
      } as Edge<EditorEdgeData>;
      const newEdges = addEdge(newEdge, edges);
      setEdges(newEdges);
      onGraphChange?.(nodes, newEdges);
      // v5 (2026-07): 连线属于内容变更，必须标记 dirty（否则保存按钮保持 disabled）
      setDirty(true);
    },
    [interactionsLocked, setEdges, edges, nodes, onGraphChange, setDirty],
  );

  // 节点变化处理 — 标记 dirty
  // 节点变化处理 — 标记 dirty
  const handleNodesChange: OnNodesChange = useCallback(
    (changes) => {
      if (interactionsLocked) {
        // v9 (2026-12): 只读模式仍需回写 dimensions/select 等被动变化，
        // 否则节点 measured 缺失 → MiniMap 过滤掉全部节点（查看模式白块根因），
        // 且这些变化不算内容修改，不应触发 dirty。
        const passive = pickReadOnlyNodeChanges(changes);
        if (passive.length > 0) onNodesChangeRaw(passive);
        return;
      }
      // v25 (2026-12-23，用户反馈拖动 task 时 SubPipeline 边框应跟着变动大小):
      // 不能把位置变化直接交给 onNodesChangeRaw —— React Flow 只移动子节点、不会撑开父容器。
      // 这里在同一批 setNodes 里先应用本次变化，再按子节点包围盒重算相关 SubPipeline 的
      // position/style；必须同步完成，否则拖拽下一帧的 relative 坐标会基于旧容器尺寸抖动。
      const refitIds = changes.flatMap((c) => {
        if (c.type === 'position' && c.position) return [c.id];
        // 子 task 被 NodeResizer 缩放时 measured 尺寸变化，同样需要撑开/收回分组边框
        if (c.type === 'dimensions' && c.resizing === true && c.dimensions) return [c.id];
        return [];
      });
      if (refitIds.length > 0) {
        setNodes((nds) => {
          const applied = applyNodeChanges<Node<EditorNodeData>>(
            changes as Parameters<typeof applyNodeChanges<Node<EditorNodeData>>>[0],
            nds,
          );
          return fitSubPipelineContainers(applied, refitIds);
        });
      } else {
        onNodesChangeRaw(changes);
      }
      // v6 (2026-07): 仅内容变化（拖拽/增删）算 dirty；React Flow 初始化的尺寸测量
      // （dimensions）与选中（select）不应把"未编辑"画布标记为已修改，
      // 否则"未编辑 → 保存按钮 disabled"契约无法成立
      // v2 (2026-12-23，swarm B1/B2 修复): 节点坐标不写入 YAML，拖拽（position）与
      // 容器自适应尺寸（dimensions）都不应标脏，否则用户只是挪了下节点就出现「未保存」，
      // 但点保存写回的 YAML 与之前完全相同。
      const hasContentChange = changes.some(
        (c) => c.type !== 'select' && c.type !== 'dimensions' && c.type !== 'position',
      );
      if (hasContentChange) setDirty(true);
    },
    [interactionsLocked, onNodesChangeRaw, setNodes, setDirty],
  );

  // 边变化处理 — 标记 dirty
  const handleEdgesChange = useCallback(
    (changes: Parameters<OnEdgesChange>[0]) => {
      if (interactionsLocked) return;
      // v2 (2026-12-23，swarm B5 修复): 旧实现只把边变化交给 React Flow 内部状态，
      // 删除连线时从未 onGraphChange，导致画布已删的依赖仍留在 YAML 并被保存成"幽灵依赖"。
      // 删除类变化必须基于当前 edges 计算新边集合并回写父组件（与节点删除同一契约）。
      const hasRemoval = changes.some((c) => c.type === 'remove');
      if (hasRemoval) {
        const nextEdges = applyEdgeChanges(changes as never, edges) as Edge<EditorEdgeData>[];
        setEdges(nextEdges);
        onGraphChange?.(nodes, nextEdges);
      } else {
        onEdgesChangeRaw(changes as never);
      }
      // v6 (2026-07): 仅选中变化不算内容修改
      const hasContentChange = changes.some((c) => c.type !== 'select');
      if (hasContentChange) setDirty(true);
    },
    [interactionsLocked, onEdgesChangeRaw, edges, nodes, setEdges, onGraphChange, setDirty],
  );

  // 节点点击 → 选中
  // v14 (2026-12-21，用户反馈): n8n 的节点点击应有属性框反馈；单点任务/容器节点即打开三栏 NDV，
  // 不再要求双击（双击仍然保留，作为兼容快捷方式）。只读模式不打开可编辑面板，
  // 由查看模式页面通过 onNodeSelect 打开只读 NDV。
  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      onNodeSelect(node.id);
      if (!interactionsLocked) onNodeOpenDetails?.(node.id);
    },
    [onNodeSelect, onNodeOpenDetails, interactionsLocked],
  );

  // 画布空白点击 → 取消选中 + 关闭右键菜单
  const handlePaneClick = useCallback(() => {
    onNodeSelect(null);
    setContextMenu(null);
  }, [onNodeSelect]);

  // 拖拽新增节点（来自 NodePalette）
  const handleDragOver = useCallback((event: DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      if (interactionsLocked) return;

      const typeData = event.dataTransfer.getData('application/reactflow-type');
      const nodeTypeName = event.dataTransfer.getData('application/reactflow-node-type');
      const label = event.dataTransfer.getData('application/reactflow-label');

      if (!typeData) return;

      const wrapperEl = wrapperRef.current;
      if (!wrapperEl) return;

      // v2 (2026-07): 用 screenToFlowPosition 将屏幕坐标转为画布坐标（考虑缩放/平移）
      const flowPosition = reactFlowInstanceRef.current?.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });

      if (!flowPosition) return;

      // v3 (2026-07): 动态计算 drop 位置下的实际父容器上下文
      // 原实现硬编码 'canvas-root'，导致拖入 SubPipeline 内部时校验规则不生效
      const { context: parentContext, parentId: containerParentId } = findDropParentContext(flowPosition, nodes);

      const validationError = validateDrop(nodeTypeName, parentContext, nodes);
      if (validationError) {
        toast.error(validationError);
        return;
      }

      // v2 (2026-07): screenToFlowPosition 替代手动 clientX/Y 偏移计算（更准确，考虑 zoom/pan）
      // v9 (2026-12): 落点居中对齐到新的 320×60 节点（旧值 90/28 对应 180×56）
      const position = {
        x: flowPosition.x - WORKFLOW_NODE_SIZES.task.width / 2,
        y: flowPosition.y - WORKFLOW_NODE_SIZES.task.height / 2,
      };

      const nodeId = `__new__${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      // v3 (2026-07): 若 drop 在容器内部，设置 parentId 并调整坐标为相对容器坐标
      // ReactFlow parentId 机制要求子节点 position 相对于父容器节点
      let nodePosition = { x: position.x, y: position.y };
      let nodeParentId: string | undefined;
      if (containerParentId) {
        const container = nodes.find((n) => n.id === containerParentId);
        if (container) {
          // 注意(2026-07): 新节点的 position 需相对其直接父容器，而容器自身可能是嵌套节点
          // （position 是相对它自己的父级的）。必须先换算容器的绝对坐标，再用落点绝对坐标相减，
          // 才能得到正确的相对坐标，避免拖入嵌套容器时位置错位。
          const absContainer = getAbsolutePosition(container, nodes);
          nodePosition = {
            x: position.x - absContainer.x,
            y: position.y - absContainer.y,
          };
          nodeParentId = containerParentId;
        }
      }

      // bug #35 关联修复：各分支只负责构造 newNode，最后统一 setNodes + onGraphChange，
      // 避免每处重复回传，也保证新增节点实时同步到父组件 editNodes（否则保存时丢失）。
      let newNode: Node<EditorNodeData> | null = null;

      if (nodeTypeName === 'subpipeline') {
        newNode = {
          id: nodeId,
          type: 'editorSubPipeline',
          position: nodePosition,
          parentId: nodeParentId,
          style: { ...WORKFLOW_NODE_SIZES.subPipeline },
          data: {
            label: label || '新 SubPipeline',
            executionStrategy: 'sequential',
          },
        };
      } else if (nodeTypeName === 'task') {
        newNode = {
          id: nodeId,
          type: 'editorTask',
          position: nodePosition,
          parentId: nodeParentId,
          style: { width: WORKFLOW_NODE_SIZES.task.width, height: taskNodeHeight(false) },
          data: {
            task: createTaskDefaults('command', label || '新 Task'),
            taskType: 'command',
            subpipelineName: '',
          },
        };
      } else if (nodeTypeName === 'post_parent') {
        newNode = {
          id: nodeId,
          type: 'editorPostParent',
          position: nodePosition,
          parentId: nodeParentId,
          style: { ...WORKFLOW_NODE_SIZES.postParent },
          data: { label: label || 'Post 处理容器' },
        };
      } else if (nodeTypeName.startsWith('post_child_')) {
        const variantMap: Record<string, 'on_fail' | 'on_success' | 'always'> = {
          post_child_on_fail: 'on_fail',
          post_child_on_success: 'on_success',
          post_child_always: 'always',
        };
        const postVariant = variantMap[nodeTypeName] || 'on_fail';
        newNode = {
          id: nodeId,
          type: 'editorPostChild',
          position: nodePosition,
          parentId: nodeParentId,
          style: { ...WORKFLOW_NODE_SIZES.postChild },
          data: {
            task: createTaskDefaults('command', label || '新 Post Task'),
            taskType: 'command',
            postVariant,
          },
        };
      } else if (nodeTypeName === 'startend') {
        newNode = {
          id: nodeId,
          type: 'editorStartEnd',
          position: nodePosition,
          parentId: nodeParentId,
          style: { ...WORKFLOW_NODE_SIZES.startEnd },
          data: { variant: 'start' },
        };
      } else if (nodeTypeName.startsWith('task_atomic_')) {
        const typeMap: Record<string, 'command' | 'steps' | 'plugin' | 'invoke'> = {
          task_atomic_cmd: 'command',
          task_atomic_step: 'steps',
          task_atomic_plugin: 'plugin',
          task_atomic_invoke: 'invoke',
        };
        const taskType = typeMap[nodeTypeName] || 'command';
        const taskData = createTaskDefaults(taskType, label || '新任务');
        // bug #50 (2026-07): 原子行为拖入 Post 容器时，创建 editorPostChild 节点而非 editorTask
        if (parentContext === 'post_parent') {
          newNode = {
            id: nodeId,
            type: 'editorPostChild',
            position: nodePosition,
            parentId: nodeParentId,
            style: { ...WORKFLOW_NODE_SIZES.postChild },
            data: {
              task: taskData,
              taskType,
              postVariant: 'on_fail',
            },
          };
        } else {
          newNode = {
            id: nodeId,
            type: 'editorTask',
            position: nodePosition,
            parentId: nodeParentId,
            style: { width: WORKFLOW_NODE_SIZES.task.width, height: taskNodeHeight(false) },
            data: {
              task: taskData,
              taskType,
              subpipelineName: '',
            },
          };
        }
      }

      if (newNode) {
        // v2 (2026-12-23): 连续从面板拖入同名节点时自动去重，避免产生后端拒绝的重复任务名
        ensureUniqueNodeName(newNode, nodes);
        const newNodes = [...nodes, newNode];
        setNodes(newNodes);
        onGraphChange?.(newNodes, edges);
        setDirty(true);
      }

      toast.success(`已添加节点: ${label || nodeTypeName}`);
    },
    [interactionsLocked, setNodes, nodes, edges, onGraphChange, setDirty],
  );

  // === 右键菜单处理 ===
  // v2 (2026-07): 三种右键上下文 — 画布空白/SubPipeline内部/Post父容器内部

  const handleNodeContextMenu: NodeMouseHandler = useCallback(
    (event, node) => {
      event.preventDefault();
      if (interactionsLocked) return;

      setContextMenu({
        open: true,
        x: event.clientX,
        y: event.clientY,
        type: 'node',
        nodeId: node.id,
        nodeType: node.type ?? undefined,
      });
    },
    [interactionsLocked],
  );

  const handlePaneContextMenu = useCallback(
    (event: React.MouseEvent | MouseEvent) => {
      event.preventDefault();
      if (interactionsLocked) return;

      setContextMenu({
        open: true,
        x: (event as MouseEvent).clientX,
        y: (event as MouseEvent).clientY,
        type: 'pane',
      });
    },
    [interactionsLocked],
  );

  const handleCloseContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  // 删除节点
  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      // 关键修复（bug #35）：直接基于当前 nodes/edges 计算删除后的新图并回传父组件。
      // 原实现只更新内部 state 而未调用 onGraphChange，导致父组件的 editNodes
      // 未同步删除，PropertyPanel 删除节点后保存时该节点"复活"。
      // 这里用闭包里的 nodes/edges 显式计算新数组，避免 setState 回调异步导致回传旧值。
      // v2 (2026-12-23): 删除容器节点必须级联删除所有后代（子任务、Post 子节点），
      // 否则它们会成为无父容器的孤儿，nodesToYaml 会把它们重挂成隐式子流水线并写回，
      // 造成分组消失但任务"复活"的静默数据错乱。
      const toDelete = new Set<string>([nodeId]);
      let expanded = true;
      while (expanded) {
        expanded = false;
        for (const n of nodes) {
          if (n.parentId && toDelete.has(n.parentId) && !toDelete.has(n.id)) {
            toDelete.add(n.id);
            expanded = true;
          }
        }
      }
      const newNodes = nodes.filter((n) => !toDelete.has(n.id));
      const newEdges = edges.filter((e) => !toDelete.has(e.source) && !toDelete.has(e.target));
      setNodes(newNodes);
      setEdges(newEdges);
      onGraphChange?.(newNodes, newEdges);
      if (selectedNodeId === nodeId) {
        onNodeSelect(null);
      }
      setDirty(true);
      toast.success('节点已删除');
      setContextMenu(null);
    },
    [setNodes, setEdges, selectedNodeId, onNodeSelect, onGraphChange, nodes, edges, setDirty],
  );

  // v4 (2026-07): 键盘 Delete/Backspace 删除选中节点
  // v2 (2026-07): 增加 readOnly 守卫 —— 查看模式复用同一组件后，
  // 原实现只在画布交互层禁用拖拽/连线，键盘删除仍可触发，属于只读漏洞。
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (interactionsLocked) return;
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedNodeId) {
        const node = nodes.find(n => n.id === selectedNodeId);
        // 不允许删除哨兵节点（Start/End/Pipeline）
        if (node && !['__start__', '__end__', '__pipeline__'].includes(node.id)) {
          event.preventDefault();
          handleDeleteNode(selectedNodeId);
        }
      }
    },
    [interactionsLocked, selectedNodeId, nodes, handleDeleteNode],
  );

  // 折叠/展开节点
  // v2 (2026-07): 统一走 applyCollapse —— 折叠时隐藏后代节点、保存原尺寸供展开恢复，
  // 修复"展开后容器保持小尺寸导致子节点溢出"与"后代节点仍渲染"两个问题。
  const handleToggleCollapse = useCallback(
    (nodeId: string) => {
      // bug #35 关联：折叠虽不影响 YAML（不标 dirty），但仍应回传新图，
      // 保证父组件 editNodes 与画布一致，避免后续保存基于过期数据。
      const nextCollapsed = nodes.find((n) => n.id === nodeId)?.data?.collapsed !== true;
      const newNodes = applyCollapse(nodes, nodeId, nextCollapsed);
      setNodes(newNodes);
      onGraphChange?.(newNodes, edges);
      setDirty(false); // 折叠不影响 YAML，不标 dirty
      setContextMenu(null);
    },
    [setNodes, nodes, edges, onGraphChange, setDirty],
  );

  // 查看节点属性（选中节点）
  // v13 (2026-12-21): 右键「属性」与双击/悬浮条一致，选中并请求父页面打开三栏 NDV
  const handleNodeProperties = useCallback(
    (nodeId: string) => {
      onNodeSelect(nodeId);
      onNodeOpenDetails?.(nodeId);
      setContextMenu(null);
    },
    [onNodeSelect, onNodeOpenDetails],
  );

  // 从画布右键菜单添加节点
  // v6 (2026-07 / bug #41): 改为从 contextMenu 状态读取右键目标节点信息，
  // 替代原 postParentId 参数方式。原因是原设计只考虑了 PostParent 一种容器，
  // postParentId 参数仅能传递"是否 PostParent"的区分，SubPipeline 右键时该参数
  // 为 undefined 导致新增节点始终落入画布根级（parentId=undefined, position=(200,200)）。
  // 现在通过 contextMenu.nodeType 区分三种上下文（subpipeline / post_parent / canvas-root），
  // 再根据上下文设置 parentId 与相对坐标，与 handleDrop 和 findDropParentContext 的
  // 策略对齐。
  const handleAddNodeFromContext = useCallback(
    (nodeTypeName: string) => {
      // 从当前右键上下文确定父容器类型和 parentId
      let parentContext: DropContext = 'canvas-root';
      let containerParentId: string | undefined;

      if (contextMenu?.nodeId && contextMenu?.nodeType) {
        if (contextMenu.nodeType === 'editorSubPipeline') {
          parentContext = 'subpipeline';
          containerParentId = contextMenu.nodeId;
        } else if (contextMenu.nodeType === 'editorPostParent') {
          parentContext = 'post_parent';
          containerParentId = contextMenu.nodeId;
        } else if (contextMenu.nodeType === 'editorPipeline') {
          // v7 (2026-07): Pipeline 根容器上右键添加 SubPipeline → 归入根容器内
          // parentContext='canvas-root' 让 validateDrop 放行（R1 只拦截 subpipeline-in-subpipeline），
          // containerParentId='__pipeline__' 使新 SubPipeline 正确嵌入根容器。
          parentContext = 'canvas-root';
          containerParentId = '__pipeline__';
        }
      }

      const validationError = validateDrop(nodeTypeName, parentContext, nodes);
      if (validationError) {
        toast.error(validationError);
        setContextMenu(null);
        return;
      }

      const nodeId = `__new__${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      // v6 (2026-07 / bug #41): 容器内用相对坐标（使节点落在父容器可视区域内），
      // 画布根级沿用原有默认位置，保证不破坏 canvas-root 分支。
      // 注意(2026-07): 不引入 screenToFlowPosition（右键菜单无拖拽落点，坐标不可靠），
      // 直接用简单偏移确保节点出现在父容器内合理位置。
      let position = { x: 200, y: 200 };
      if (containerParentId) {
        position = { x: 20, y: 40 };
      }

      // bug #35 关联：统一构造 newNode 后 setNodes + onGraphChange，
      // 保证右键新增节点实时同步父组件 editNodes，避免保存时丢失。
      let newNode: Node<EditorNodeData> | null = null;
      if (nodeTypeName === 'subpipeline') {
        newNode = {
          id: nodeId, type: 'editorSubPipeline', position,
          style: { ...WORKFLOW_NODE_SIZES.subPipeline },
          parentId: containerParentId,
          data: { label: '新 SubPipeline', executionStrategy: 'sequential' },
        };
      } else if (nodeTypeName === 'task') {
        newNode = {
          id: nodeId, type: 'editorTask', position,
          parentId: containerParentId,
          style: { width: WORKFLOW_NODE_SIZES.task.width, height: taskNodeHeight(false) },
          data: { task: createTaskDefaults('command', '新 Task'), taskType: 'command', subpipelineName: '' },
        };
      } else if (nodeTypeName === 'post_parent') {
        newNode = {
          id: nodeId, type: 'editorPostParent', position,
          style: { ...WORKFLOW_NODE_SIZES.postParent },
          parentId: containerParentId,
          data: { label: 'Post 处理容器' },
        };
      } else if (nodeTypeName === 'startend') {
        newNode = {
          id: nodeId, type: 'editorStartEnd', position,
          parentId: containerParentId,
          data: { variant: 'start' },
        };
      } else if (nodeTypeName.startsWith('post_child_')) {
        // bug #37: 新增对 post_child_* 类型的处理（原实现无此分支，newNode 恒为 null，点击无效）。
        // 构造 editorPostChild 节点，postVariant 由类型前缀映射，parentId 指向右键的 Post 父容器，
        // 使节点真正落入该父容器内部（nodesToYaml 按 parentId 分组，能正确序列化回 YAML）。
        const variantMap: Record<string, 'on_fail' | 'on_success' | 'always'> = {
          post_child_on_fail: 'on_fail',
          post_child_on_success: 'on_success',
          post_child_always: 'always',
        };
        const postVariant = variantMap[nodeTypeName] || 'on_fail';
        // 复用 yamlToNodes 的命名约定：`__postchild__<parentId>_<variant>_<idx>`，
        // 既保证 id 稳定可定位，也保证与初始反序列化生成的子节点 id 完全同构，便于后续双向同步。
        const siblingCount = nodes.filter(
          (n) => n.type === 'editorPostChild' && n.parentId === containerParentId && n.data?.postVariant === postVariant,
        ).length;
        const childId = `__postchild__${containerParentId}_${postVariant}_${siblingCount}`;
        // Post 父容器内相对坐标：沿用 yamlToNodes 的容器内边距与纵向排列，确保子节点落在父容器内。
        // v9 (2026-12): 坐标改为与 layoutGraph 一致的 header+padding 起点，行距按新节点高度+堆叠间距。
        newNode = {
          id: childId,
          type: 'editorPostChild',
          position: {
            x: WORKFLOW_LAYOUT.padding,
            y:
              WORKFLOW_LAYOUT.headerHeight +
              WORKFLOW_LAYOUT.padding +
              siblingCount * (WORKFLOW_NODE_SIZES.postChild.height + WORKFLOW_LAYOUT.isolatedGap),
          },
          parentId: containerParentId,
          style: { ...WORKFLOW_NODE_SIZES.postChild },
          data: {
            task: createTaskDefaults('command', '新 Post Task'),
            taskType: 'command',
            postVariant,
          },
        };
      }

      if (newNode) {
        // v2 (2026-12-23): 右键连续添加同名节点同样去重
        ensureUniqueNodeName(newNode, nodes);
        const newNodes = [...nodes, newNode];
        setNodes(newNodes);
        onGraphChange?.(newNodes, edges);
        setDirty(true);
      }
      toast.success(`已添加节点: ${nodeTypeName}`);
      setContextMenu(null);
    },
    [setNodes, nodes, edges, onGraphChange, contextMenu, setDirty],
  );

  // === 工具栏操作 ===

  const handleAutoLayout = useCallback(() => {
    try {
      // v2 (2026-07): 改用容器感知分层布局 layoutGraph，替代原「dagre 全节点布局 +
      // 绝对坐标转相对坐标」方案。根因：dagre 不认识 parentId 嵌套容器，会把子节点
      // 和容器一起平铺，再做坐标转换必然错位（bug #46）。新布局自底向上分层计算，
      // 子节点坐标天然相对父容器，且容器尺寸由内容撑开。
      const layouted = layoutGraph(nodes, edges);
      setNodes(layouted);
      onGraphChange?.(layouted, edges);
      // v2 (2026-12-23，swarm B1 修复): 自动布局只改坐标，不写 YAML；是否脏由父组件
      // 依据序列化结果判断，不再无条件标脏（否则未改任何内容也会出现「未保存」）。
      toast.success('自动布局完成');
    } catch {
      toast.error('自动布局失败');
    }
  }, [nodes, edges, setNodes, onGraphChange]);

  const handleFitView = useCallback(() => {
    // v9 (2026-12): 与初始 fitView 同一套可读缩放参数（旧 padding 0.3 会把 DAG 缩成小图）
    reactFlowInstanceRef.current?.fitView({ ...getCanvasFitOptions(nodes.length), duration: 260 });
  }, [nodes.length]);

  const handleExportImage = useCallback(async () => {
    // v3 (2026-07): 实现导出 PNG（之前为 stub toast），复用 exportAsPng 工具
    const el = wrapperRef.current?.querySelector('.react-flow') as HTMLElement | null;
    if (!el) {
      toast.error('画布未就绪');
      return;
    }
    try {
      await exportAsPng(el, 'pipeline.png');
      toast.success('PNG 已导出');
    } catch {
      toast.error('导出失败');
    }
  }, []);

  // 构建右键菜单项
  // v8 (2026-12): 旧 MenuProps → 内部 ContextMenuItem[]，由 DropdownMenu 渲染
  const contextMenuItems: ContextMenuItem[] = useMemo(() => {
    if (!contextMenu) return [];

    if (contextMenu.type === 'pane') {
      // 画布空白处右键 — 添加节点
      const hasBoth = nodes.some(n => n.id === '__start__') && nodes.some(n => n.id === '__end__');
      return [
        { key: 'add-subpipeline', label: '添加 SubPipeline', onSelect: () => handleAddNodeFromContext('subpipeline') },
        { key: 'add-task', label: '添加 Task', onSelect: () => handleAddNodeFromContext('task') },
        { key: 'add-post-parent', label: '添加 Post 父容器', onSelect: () => handleAddNodeFromContext('post_parent') },
        {
          key: 'add-start',
          label: hasBoth ? '添加 Start/End（已存在）' : '添加 Start/End',
          disabled: hasBoth,
          onSelect: () => handleAddNodeFromContext('startend'),
        },
      ];
    }

    if (contextMenu.type === 'node') {
      const node = nodes.find(n => n.id === contextMenu.nodeId);
      const isContainer = node?.type === 'editorSubPipeline' || node?.type === 'editorTask' || node?.type === 'editorPostParent';
      const isCollapsed = node?.data?.collapsed === true;
      const items: ContextMenuItem[] = [];

      // SubPipeline 内部右键 — 添加 Task
      // v6 (2026-07 / bug #41): 不传 parentId，由 handleAddNodeFromContext 从 contextMenu 自行读取。
      if (node?.type === 'editorSubPipeline') {
        items.push({ key: 'add-task-inside', label: '添加 Task', onSelect: () => handleAddNodeFromContext('task') });
      }

      // v7 (2026-07): Pipeline 根容器右键 — 添加 SubPipeline（自动归入 __pipeline__ 内）
      if (node?.type === 'editorPipeline') {
        items.push({ key: 'add-subpipeline-inside', label: '添加 SubPipeline', onSelect: () => handleAddNodeFromContext('subpipeline') });
      }

      // Post 父容器内部右键 — 添加 Post 子容器
      if (node?.type === 'editorPostParent') {
        const hasOnFail = nodes.some(n => n.type === 'editorPostChild' && n.data?.postVariant === 'on_fail');
        const hasOnSuccess = nodes.some(n => n.type === 'editorPostChild' && n.data?.postVariant === 'on_success');
        const hasAlways = nodes.some(n => n.type === 'editorPostChild' && n.data?.postVariant === 'always');
        // v6 (2026-07 / bug #41): 不再传 contextMenu.nodeId!，父容器 id 由 handleAddNodeFromContext 从 contextMenu 状态自动读取。
        items.push(
          { key: 'add-post-on-fail', label: '添加 on_fail 子容器', disabled: hasOnFail, onSelect: () => handleAddNodeFromContext('post_child_on_fail') },
          { key: 'add-post-on-success', label: '添加 on_success 子容器', disabled: hasOnSuccess, onSelect: () => handleAddNodeFromContext('post_child_on_success') },
          { key: 'add-post-always', label: '添加 always 子容器', disabled: hasAlways, onSelect: () => handleAddNodeFromContext('post_child_always') },
        );
      }

      // 容器折叠/展开
      if (isContainer) {
        items.push({
          key: 'toggle-collapse',
          label: isCollapsed ? '展开' : '折叠',
          onSelect: () => handleToggleCollapse(contextMenu.nodeId!),
        });
      }

      // 通用操作
      items.push(
        { key: 'properties', label: '属性', onSelect: () => handleNodeProperties(contextMenu.nodeId!) },
        { key: 'delete', label: '删除', danger: true, onSelect: () => handleDeleteNode(contextMenu.nodeId!) },
      );

      return items;
    }

    return [];
  }, [contextMenu, nodes, handleAddNodeFromContext, handleToggleCollapse, handleNodeProperties, handleDeleteNode]);

  // v5 (2026-07): 属性面板保存后同步画布节点（否则画布停留旧值，直到重新进入编辑模式）
  const handleUpdateNode = useCallback((updatedNode: Node<EditorNodeData>) => {
    const newNodes = nodes.map((n) => (n.id === updatedNode.id ? updatedNode : n));
    setNodes(newNodes);
    onGraphChange?.(newNodes, edges);
    setDirty(true);
  }, [nodes, edges, setNodes, onGraphChange, setDirty]);

  // 2026-12-23：属性弹窗的整图保存入口（节点属性 + 上下游依赖边一起落回画布）。
  // 为什么不能用 updateNode：只改节点会丢掉新增/移除的依赖边，父组件 YAML 与画布不同步。
  const handleUpdateGraph = useCallback(
    (updatedNodes: Node<EditorNodeData>[], updatedEdges: Edge<EditorEdgeData>[]) => {
      setNodes(updatedNodes);
      setEdges(updatedEdges);
      onGraphChange?.(updatedNodes, updatedEdges);
      setDirty(true);
    },
    [setNodes, setEdges, onGraphChange, setDirty],
  );

  // 保存成功后由父组件调用，清除 dirty 状态（保存按钮回到 disabled）
  const markClean = useCallback(() => setDirty(false), [setDirty]);

  // v4 (2026-07): 暴露 deleteNode + isDirty 给父组件
  // isDirty 通过 ref getter 暴露，在 beforeunload/模式切换时读取最新值
  useImperativeHandle(ref, () => ({
    deleteNode: (nodeId: string) => handleDeleteNode(nodeId),
    updateNode: (node) => handleUpdateNode(node),
    updateGraph: (updatedNodes, updatedEdges) => handleUpdateGraph(updatedNodes, updatedEdges),
    markClean: () => markClean(),
    get isDirty() { return isDirtyRef.current; },
  }), [handleDeleteNode, handleUpdateNode, handleUpdateGraph, markClean]);

  /**
   * v13 (2026-12-21): 在当前子流水线内、指定任务之后添加一个任务（n8n Add next 语义）
   *
   * 为什么用 layoutGraph 重新布局：Taskpps 的节点坐标不写入 YAML，加载时始终由布局算法生成；
   * 新节点若只放在固定偏移位置会与已有分支重叠，因此添加后统一重排，保证与 n8n 一样「自动落到
   * 源节点右侧」。连线写入 explicit 语义，nodesToYaml 会把它映射为同容器 depends_on。
   */
  const handleAddNextSelect = useCallback(
    (taskType: 'command' | 'steps' | 'plugin' | 'invoke') => {
      const source = nodes.find((n) => n.id === addNextSourceId);
      setAddNextSourceId(null);
      if (!source || source.type !== 'editorTask') return;
      const parentId = source.parentId;
      const parentNode = parentId ? nodes.find((n) => n.id === parentId) : undefined;
      if (!parentNode || parentNode.type !== 'editorSubPipeline') {
        toast.error('只能在子流水线内的任务后添加下一步');
        return;
      }
      const siblings = nodes.filter((n) => n.parentId === parentId && n.type === 'editorTask');
      const existingNames = new Set(
        siblings.map((n) => (n.data as EditorNodeData | undefined)?.task?.name).filter(Boolean) as string[],
      );
      const baseNameMap: Record<typeof taskType, string> = {
        command: '新任务',
        steps: '新步骤任务',
        plugin: '新插件任务',
        invoke: '新调用任务',
      };
      const baseName = baseNameMap[taskType];
      let newName = baseName;
      let suffix = 2;
      while (existingNames.has(newName)) {
        newName = `${baseName} ${suffix}`;
        suffix += 1;
      }
      const nodeId = `__new__${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const subName = (parentNode.data as EditorNodeData | undefined)?.label ?? '';
      const newNode: Node<EditorNodeData> = {
        id: nodeId,
        type: 'editorTask',
        parentId,
        position: { x: 0, y: 0 },
        style: { width: WORKFLOW_NODE_SIZES.task.width, height: taskNodeHeight(false) },
        data: {
          task: createTaskDefaults(taskType, newName),
          taskType,
          subpipelineName: subName,
        },
      };
      const newEdge: Edge<EditorEdgeData> = {
        id: `__edge__${source.id}_to_${nodeId}`,
        source: source.id,
        target: nodeId,
        type: 'default',
        markerEnd: workflowArrow('var(--edge)'),
        style: { stroke: 'var(--edge)', strokeWidth: WORKFLOW_EDGE.strokeWidth },
        data: {
          edgeType: 'explicit',
          subpipelineName: subName,
          sourceTask: (source.data as EditorNodeData | undefined)?.task?.name,
          targetTask: newName,
          explicit: true,
          implicit: false,
        },
      };
      const nextEdges = [...edges, newEdge];
      const laidOut = layoutGraph([...nodes, newNode], nextEdges);
      setNodes(laidOut);
      setEdges(nextEdges);
      onGraphChange?.(laidOut, nextEdges);
      setDirty(true);
      onNodeSelect(nodeId);
      toast.success(`已添加节点: ${newName}`);
    },
    [addNextSourceId, nodes, edges, setNodes, setEdges, onGraphChange, setDirty, onNodeSelect],
  );

  /**
   * v13 (2026-12-21): 双击节点打开 n8n 式三栏详情（NDV）。
   * START/END 是纯哨兵，没有可编辑属性，双击不打开；只读模式不做写操作。
   */
  const handleNodeDoubleClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      if (interactionsLocked) return;
      if (node.type === 'editorStartEnd') return;
      onNodeSelect(node.id);
      onNodeOpenDetails?.(node.id);
    },
    [interactionsLocked, onNodeSelect, onNodeOpenDetails],
  );

  // v13: 节点悬浮工具条动作统一走 context，避免往 node.data 塞函数
  const actions = useMemo<WorkflowActions>(
    () => ({
      readOnly: interactionsLocked,
      deleteNode: handleDeleteNode,
      openProperties: (nodeId: string) => {
        onNodeSelect(nodeId);
        onNodeOpenDetails?.(nodeId);
      },
      openAddNext: (nodeId: string) => setAddNextSourceId(nodeId),
      openRunLog: (taskName: string) => onOpenRunLog?.(taskName),
    }),
    [interactionsLocked, handleDeleteNode, onNodeSelect, onNodeOpenDetails, onOpenRunLog],
  );

  const addNextSource = useMemo(
    () => (addNextSourceId ? nodes.find((n) => n.id === addNextSourceId) : undefined),
    [addNextSourceId, nodes],
  );

  // 同步选中状态到节点
  const syncedNodes = useMemo(
    () =>
      nodes.map((n) => ({
        ...n,
        selected: n.id === selectedNodeId,
      })),
    [nodes, selectedNodeId],
  );

  return (
    <div
      ref={wrapperRef}
      tabIndex={0}
      data-testid="workflow-editor-root"
      // v3 (2026-07): 移除 outline:'none'，恢复浏览器默认键盘焦点指示器，改善 a11y
      // v8 (2026-12): 内联样式迁移为语义 token class（bg-canvas / bg-card / border-border）
      // v9 (2026-12): 挂载 workflow-canvas 主题作用域（MiniMap/Controls/Resizer 局部覆盖）；
      //   工具栏改为画布内浮层，把原先 38px 的通栏高度还给 DAG。
      className="workflow-canvas relative flex h-full w-full flex-col bg-canvas [&_svg.lucide]:stroke-[1.75]"
      onKeyDown={handleKeyDown}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* 画布区域（v9 2026-12: 工具栏浮层 + 画布整体作为相对定位容器，占满剩余高度） */}
      <div className="relative min-h-0 flex-1">
        <ReadOnlyCtx.Provider value={interactionsLocked}>
        <WorkflowActionsCtx.Provider value={actions}>
        <RunStatusCtx.Provider value={runStates}>
        <NodeHoverCardSuppressCtx.Provider value={suppressHoverCards}>
        <ReactFlow
          nodes={syncedNodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onInit={(instance) => { reactFlowInstanceRef.current = instance; }}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onConnect={onConnect}
          onNodeClick={handleNodeClick}
          onNodeDoubleClick={handleNodeDoubleClick}
          onNodeContextMenu={handleNodeContextMenu}
          onPaneClick={handlePaneClick}
          onPaneContextMenu={handlePaneContextMenu}
          fitView
          fitViewOptions={getCanvasFitOptions(syncedNodes.length)}
          minZoom={0.12}
          maxZoom={1.75}
          proOptions={{ hideAttribution: true }}
          defaultEdgeOptions={{
            type: 'default',
            // v22: n8n 连线交互热区为 40px，细线更容易 hover/点选（视觉宽度仍 2px 补偿）
            interactionWidth: 40,
          }}
          nodesDraggable={!interactionsLocked}
          nodesConnectable={!interactionsLocked}
          // 运行锁只禁止编辑，仍允许选中节点查看定位；查看模式保持原有不可选语义
          elementsSelectable={!readOnly}
          isValidConnection={isValidConnection}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={16}
            size={1.2}
            color="var(--canvas-dot)"
          />
          {/* v13 (2026-12-21，n8n 式画布): 左下横向缩放工具条 + 右下迷你地图（玻璃卡），
              与 n8n 参考的角落工具条布局对齐；样式见 workflow.css */}
          <Controls position="bottom-left" orientation="horizontal" showInteractive={false} />
          {/* v9 (2026-12): 空图不渲染空框（W3）；显式传入主题色修正默认 #fff 白块，
              mask 半透明 + 墨蓝视口描边，节点按层级墨色，避免绿/蓝/红玩具色块 */}
          {nodes.length > 0 && (
            <MiniMap
              className="workflow-minimap"
              style={{ width: 160, height: 100 }}
              position="bottom-right"
              bgColor="var(--wf-minimap-bg)"
              maskColor="var(--wf-minimap-mask)"
              maskStrokeColor="var(--wf-minimap-mask-stroke)"
              maskStrokeWidth={1}
              nodeStrokeWidth={1}
              nodeColor={miniMapColor}
              nodeStrokeColor="var(--wf-minimap-node-stroke)"
              nodeBorderRadius={3}
              nodeClassName="workflow-minimap-node"
              ariaLabel="流水线缩略图"
              zoomable
              pannable
            />
          )}
          <CanvasZoomReadout canvasRef={wrapperRef} />
        </ReactFlow>
        </NodeHoverCardSuppressCtx.Provider>
        </RunStatusCtx.Provider>
        </WorkflowActionsCtx.Provider>

        </ReadOnlyCtx.Provider>

        {/* v13 (2026-12-21，n8n 式画布): 右上竖排玻璃工具条（icon-only + Tooltip）。
            n8n 参考的右侧竖排工具栏是画布唯一常驻工具组；保留「有未保存的修改」状态文本。 */}
        <div
          data-testid="workflow-toolbar"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-end gap-3 p-4"
        >
          <div className="pointer-events-auto flex flex-col items-center gap-0.5 rounded-full border border-border/70 bg-background/80 p-1 shadow-[var(--shadow-soft)] backdrop-blur-xl">
            {!interactionsLocked && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="自动布局"
                    className="rounded-full text-muted-foreground hover:text-foreground"
                    onClick={handleAutoLayout}
                  >
                    <LayoutTemplate aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>自动布局</TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="适应窗口"
                  className="rounded-full text-muted-foreground hover:text-foreground"
                  onClick={handleFitView}
                >
                  <Maximize2Icon aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>适应窗口</TooltipContent>
            </Tooltip>
            {!interactionsLocked && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="导出为图片"
                    className="rounded-full text-muted-foreground hover:text-foreground"
                    onClick={handleExportImage}
                  >
                    <ImageDown aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>导出为图片</TooltipContent>
              </Tooltip>
            )}
          </div>
          {!interactionsLocked && isDirty && (
            <span
              role="status"
              className="pointer-events-auto inline-flex h-8 items-center gap-1.5 self-start rounded-full border border-border/70 bg-background/80 px-3 text-xs font-medium text-foreground shadow-[var(--shadow-soft)] backdrop-blur-xl"
            >
              <span className="size-1.5 rounded-full bg-warning" aria-hidden="true" />
              有未保存的修改
            </span>
          )}
        </div>

        {/* v13: 底部居中 n8n 式 Execute 胶囊；由父页面的触发运行处理器统一守卫 dirty */}
        {onRun && !locked && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center">
            <Button
              type="button"
              onClick={onRun}
              className="pointer-events-auto h-10 gap-2 rounded-full px-5 shadow-[var(--shadow-float)]"
            >
              <Play data-icon="inline-start" aria-hidden="true" />
              执行
            </Button>
          </div>
        )}

        {/* 注意(2026-07): 右键菜单仅保留自定义绝对定位 div 一份，移除冗余的旧版 Dropdown 块。
            原因：原先同时存在旧版 Dropdown（zIndex 1000）与自定义 div（zIndex 1001）两套菜单，
            右键时内容重复渲染（同一菜单项出现两次）并引发 zIndex 冲突/闪烁。自定义 div 已通过
            contextMenuItems 完整渲染"添加 SubPipeline"/属性/删除等项且 onClick 处理完善，
            因此直接删除旧版 Dropdown，避免双重渲染。
            v8 (2026-12): 自定义绝对定位 div 迁移为 shadcn DropdownMenu（受控 open + 固定坐标隐形锚点），
            统一走 Radix 菜单的键盘导航/外部点击关闭/语义 role=menu，避免手写菜单可访问性缺失；
            同时保持"同一菜单项只渲染一份"（bug #40）语义。 */}
        {contextMenu && contextMenu.open && (
          <DropdownMenu
            open
            modal={false}
            onOpenChange={(open) => {
              if (!open) handleCloseContextMenu();
            }}
          >
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-hidden="true"
                tabIndex={-1}
                data-testid="workflow-context-menu-anchor"
                className="pointer-events-none fixed size-px opacity-0"
                style={{ left: contextMenu.x, top: contextMenu.y }}
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              side="bottom"
              sideOffset={0}
              className="w-auto min-w-[180px]"
              onCloseAutoFocus={(event) => event.preventDefault()}
            >
              <DropdownMenuGroup>
                {contextMenuItems.map((item) => (
                  <DropdownMenuItem
                    key={item.key}
                    disabled={item.disabled}
                    variant={item.danger ? 'destructive' : 'default'}
                    onSelect={() => {
                      if (!item.disabled) item.onSelect();
                    }}
                  >
                    {item.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {/* v13: Add next 节点选择弹层（n8n 节点选择器） */}
      <AddNextNodeDialog
        open={addNextSourceId !== null}
        onOpenChange={(open) => {
          if (!open) setAddNextSourceId(null);
        }}
        sourceLabel={
          (addNextSource?.data as EditorNodeData | undefined)?.task?.name
          ?? (addNextSource?.data as EditorNodeData | undefined)?.label
        }
        onSelect={handleAddNextSelect}
      />
    </div>
  );
});

// v4 (2026-07 / Bug#45): 连接校验函数
// 只要 source 端是 out/post 类 handle 且 target 端是 in 类 handle 即允许，
// 确保不会出现 target→target 或 source→source 等无效连接
// v5 (2026-07): 禁止 START→END 直连 —— 该连线无法映射到任何 YAML 结构，
// 保存时会被序列化层拒绝，不如在连接时就阻止
export function isValidConnection(
  connection: { source: string; target: string; sourceHandle: string | null; targetHandle: string | null },
): boolean {
  const { source, target, sourceHandle, targetHandle } = connection;
  if (!sourceHandle || !targetHandle) return false;
  if (source === '__start__' && target === '__end__') return false;

  const sourceIsOutput = sourceHandle === 'out' || sourceHandle === 'post';
  const targetIsInput = targetHandle === 'in';

  return sourceIsOutput && targetIsInput;
}

/**
 * MiniMap 节点着色（v8 2026-12: 改用语义 token，避免硬编码浅色十六进制）
 * v9 (2026-12): 由「绿/蓝/红高饱和大色块」改为按层级深浅的墨色，Post 与成功/失败保留克制的语义色；
 * 选中节点用唯一强调色（墨蓝）标识；所有色值来自 workflow.css 的 --wf-minimap-* 变量（随主题切换）。
 */
export function miniMapColor(node: Node): string {
  if (node.selected) return 'var(--wf-minimap-accent)';
  switch (node.type) {
    case 'editorStartEnd':
      return node.data?.variant === 'start' ? 'var(--wf-minimap-accent)' : 'var(--wf-minimap-muted)';
    case 'editorSubPipeline':
      return 'var(--wf-minimap-container)';
    case 'editorPostParent':
      return 'var(--wf-minimap-post-container)';
    case 'editorPostChild': {
      // v9 (2026-12): Post 子任务与普通任务同属任务层，只用墨色层级；不再用红/绿点色块
      const variant = (node.data as EditorNodeData | undefined)?.postVariant;
      return variant === 'always' ? 'var(--wf-minimap-muted)' : 'var(--wf-minimap-task)';
    }
    case 'editorTask':
      return 'var(--wf-minimap-task)';
    case 'editorPipeline':
      return 'var(--wf-minimap-pipeline)';
    default:
      return 'var(--wf-minimap-muted)';
  }
}

export default WorkflowEditor;
