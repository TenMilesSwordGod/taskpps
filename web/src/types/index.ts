/** 插件类型 */
export type PluginType = 'TriggerPlugin' | 'NotifierPlugin' | 'ExecutorPlugin';

/** 插件信息 */
export interface PluginResponse {
  id: string;
  name: string;
  type: PluginType;
  version: string;
  enabled: boolean;
  status?: string;
  help_msg: string;
  config: string;
  created_at: string;
  updated_at: string;
}

/** 运行状态 */
export type RunStatus = 'pending' | 'running' | 'success' | 'failed' | 'cancelled' | 'partial';

/** 任务状态 */
export type TaskStatus = 'pending' | 'running' | 'success' | 'failed' | 'skipped' | 'cancelled';

/** 任务类型 */
export type TaskType = 'command' | 'invoke' | 'steps' | 'plugin' | 'git' | 'nexus' | 'ssh';

/** 重试执行策略 */
export type RetryExecutionStrategy = 'parallel' | 'sequential';

/** 运行响应 */
export interface RunResponse {
  id: string;
  pipeline_name: string;
  pipeline_file: string;
  pipeline_id: string;
  pipeline_version: string;
  project_id: string | null;
  project_name: string | null;
  definition_id?: string | null;
  display_name: string;
  version_changed: boolean;
  status: RunStatus;
  error: string | null;
  /** 触发运行的登录用户 username；null 表示历史/系统触发 */
  operator: string | null;
  /** 触发人展示名（nickname）；operator 为 null 时也为 null */
  operator_nickname: string | null;
  params: Record<string, unknown>;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  /** 服务端计算的耗时（毫秒），避免客户端时钟偏差 */
  duration_ms: number | null;
  tasks: TaskRunResponse[];
  /** 任务状态计数摘要，列表 API 使用（避免加载完整 tasks） */
  task_summary: Record<string, number>;
}

/** 任务运行响应 */
export interface TaskRunResponse {
  id: string;
  run_id: string;
  task_name: string;
  subpipeline_name: string;
  task_type: TaskType;
  status: TaskStatus;
  exit_code: number | null;
  error: string | null;
  log_path: string;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  /** 服务端计算的耗时（毫秒），避免客户端时钟偏差 */
  duration_ms: number | null;
}

/** 运行列表响应 */
export interface RunListResponse {
  items: RunResponse[];
  total: number;
}

/** 运行历史筛选下拉中的项目节点 */
export interface RunFilterProject {
  project_id: string | null;
  project_name: string | null;
  pipelines: string[];
}

/** 运行历史筛选选项响应 */
export interface RunFilterOptionsResponse {
  projects: RunFilterProject[];
}

/** 运行状态统计响应 */
export interface RunStatsResponse {
  total: number;
  pending: number;
  running: number;
  success: number;
  failed: number;
  cancelled: number;
  partial: number;
}

/** 校验错误信息结构，编辑器和列表页共用 */
export interface ValidationError {
  message: string;
  line?: number;
  column?: number;
  path?: string;
}

/** 流水线最近一次运行的摘要（成功率折线图点位跳转运行详情所需的最小数据） */
export interface RecentRunSummary {
  id: string;
  created_at: string | null;
  task_summary: Record<string, number>;
}

/** 流水线摘要 */
export interface PipelineSummary {
  id: string;
  name: string;
  file: string;
  /** 父文件夹（如 "debug"），根目录文件为 "" */
  folder: string;
  /** 所属项目 ID */
  project_id: string | null;
  /** 所属项目名称 */
  project_name: string | null;
  task_count: number;
  subpipeline_count: number;
  last_run: {
    id: string;
    status: string;
    created_at: string | null;
  } | null;
  success_rate: number;
  /** 最近一次运行的触发人 username（来自 runs.operator）；无运行历史为 null */
  last_operator: string | null;
  /** 最后操作人展示名（nickname）；last_operator 为 null 时也为 null */
  last_operator_nickname: string | null;
  /** 最近 N 次运行摘要（按时间倒序，最近在前；用于折线图与运行详情跳转） */
  recent_runs: RecentRunSummary[];
  /** YAML 校验是否通过（v1 2026-07: issue #195） */
  valid: boolean;
  /** 校验错误详情，合法时为 null（v1 2026-07: issue #195） */
  validation_error: ValidationError | null;
  /** 原始 YAML 文本内容，仅非法 pipeline 有值（v2 2026-07: issue #195 补充） */
  raw_content?: string;
}

/** 流水线文件夹（v3 2026-09: 支持展示暂无 YAML 的空文件夹） */
export interface PipelineFolder {
  project_id: string | null;
  folder: string;
  /** 所属项目名称（空文件夹所在项目可能没有流水线，需靠它渲染分组标题） */
  project_name?: string | null;
}

/** 流水线列表响应 */
export interface PipelineListResponse {
  items: PipelineSummary[];
  /** 真实存在的文件夹列表（含空文件夹），由后端目录扫描返回 */
  folders?: PipelineFolder[];
}

/** Invoke 规格 */
export interface InvokeSpec {
  task: string;
  args: unknown[];
  kwargs: Record<string, unknown>;
}

/** 任务步骤 */
export interface TaskStep {
  run: string;
  cd?: string | null;
  env: Record<string, string>;
}

/** Git 规格 */
export interface GitSpec {
  repo: string;
  ref?: string | null;
  credential?: string | null;
  dest: string;
  depth: number;
  submodules: boolean;
}

/** Nexus 规格 */
export interface NexusSpec {
  action: string;
  url: string;
  repository: string;
  credential?: string | null;
  group_id?: string | null;
  artifact_id?: string | null;
  version?: string | null;
  packaging: string;
  classifier?: string | null;
  files?: string[] | null;
  dest?: string | null;
  query?: string | null;
  source_repo?: string | null;
  target_repo?: string | null;
}

/** 流水线配置 */
export interface PipelineConfig {
  host?: string | null;
  credential?: string | null;
  env: Record<string, string>;
  timeout?: number | null;
  retry: number;
  on_failure: string;
  execution_strategy: string;
  // 注意(2026-09): 删除旧字段 max_parallel —— 后端 Issue #106 已更名 max_concurrent_runs，
  // 接口 model_dump 不会再返回旧名，保留只会让读取方永远取到空值
  max_concurrent_runs?: number | null;
  max_concurrent_tasks?: number | null;
  cwd?: string | null;
}

/** Post 阶段配置 */
export interface PostConfig {
  on_fail?: TaskYAML[] | null;
  on_success?: TaskYAML[] | null;
  always?: TaskYAML[] | null;
}

/** 制品声明 */
export interface ArtifactDeclaration {
  path: string;
  type?: string;
}

/** 任务 YAML 定义 */
export interface TaskYAML {
  name: string;
  /** v2 (2026-12-24): 任务说明（属性面板「描述」字段，持久化到 YAML/DB） */
  description?: string | null;
  command?: string | null;
  commands?: string[] | null;
  invoke?: InvokeSpec | null;
  steps?: TaskStep[] | null;
  plugin?: string | null;
  params?: Record<string, unknown> | null;
  git?: GitSpec | null;
  nexus?: NexusSpec | null;
  cwd?: string | null;
  host?: string | null;
  credential?: string | null;
  env: Record<string, string>;
  timeout?: number | null;
  retry: number;
  on_failure?: string | null;
  depends_on: string[];
  when?: string | null;
  artifacts?: ArtifactDeclaration[];
  post?: PostConfig | null;
}

/** 子流水线 */
export interface SubPipeline {
  name: string;
  config?: PipelineConfig | null;
  depends_on: string[];
  tasks: TaskYAML[];
  post?: PostConfig | null;
  /** v7 (2026-08): 后端 SubPipeline.artifacts 支持子流水线级产物声明，补类型避免序列化丢失 */
  artifacts?: ArtifactDeclaration[];
}

/** 流水线详情 */
export interface PipelineDetail {
  name: string;
  options?: PipelineConfig | null;
  config?: PipelineConfig | null;
  post?: PostConfig | null;
  tasks?: TaskYAML[] | null;
  pipelines?: SubPipeline[] | null;
  artifacts?: ArtifactDeclaration[];
  /**
   * v3 (2026-09): 文件原文，仅 /by-id 接口返回（旧数据可能为空）。
   * YAML 编辑器优先展示它——已解析模型会丢失 schema 未声明字段（如裸 task:），
   * 直接用模型反序列化会让编辑器内容 ≠ 真实文件。
   */
  raw_content?: string | null;
}

/** 健康检查响应 */
export interface HealthResponse {
  status: string;
  version: string;
  host: string;
  port: number;
}

/** Agent（Server）状态响应（仅已连接的） */
export interface AgentStatus {
  agent_id: string;
  connected: boolean;
  hostname: string;
  platform: string;
  system: string;
  arch: string;
  ip: string;
  agent_version: string;
  agent_pid: number;
  connected_at: number;
  last_heartbeat: number;
  running_commands: number;
  queued_commands: number;
  max_parallel: number;
}

/** Agent yaml 配置 + 实时状态（用于"所有服务器"列表） */
export interface DiskInfo {
  filesystem: string;
  size: string;
  used: string;
  avail: string;
  percent: number;
  mount: string;
}

export interface CpuInfo {
  model: string;
  cores: number;
  threads: number;
}

export interface MemoryInfo {
  total: string;
  used: string;
  free: string;
  percent: number;
}

export interface AgentHostInfo {
  agent_id: string;
  hostname: string;
  kernel: string;
  os_release: string;
  uptime: string;
  cpu: CpuInfo;
  memory: MemoryInfo;
  disks: DiskInfo[];
  error?: string | null;
  source: 'ssh' | 'agent' | 'none' | '';
}

/** Agent yaml 配置 + 实时状态（用于"所有服务器"列表） */
export interface AgentWithConfig {
  agent_id: string;
  name: string;
  /** 配置描述（后端 yaml，用于展示/编辑回填） */
  description?: string;
  type: string;
  host: string;
  port: number;
  source_file: string;
  connected: boolean;
  /** 所属项目 ID */
  project_id: string;
  /** 所属项目名称 */
  project_name: string;
  /** 登录用户名（编辑回填用；密码永不回传） */
  username?: string;
  /** 绑定的凭据 ID（编辑回填用） */
  credential_id?: string;
  /** agent 回连服务端的地址（编辑回填用）；留空表示服务端自动探测 */
  server_ws_host?: string;
  /** 是否优先走 WebSocket execution-agent */
  execution_agent?: boolean;
  /** 是否允许自动部署 agent */
  agent_auto_bootstrap?: boolean;
  /** 执行 shell（agent yaml 配置；空表示使用默认解释器） */
  shell?: string;
  /** 服务器级默认环境变量（同名时流水线/任务 env 优先） */
  env?: Record<string, string>;
  /** v2 (2026-12): 客户端排队等待超时（秒）；返回当前生效值（未覆盖时即全局默认），0 表示不等待 */
  queue_timeout?: number;
  /** v2 (2026-12): Agent 断连等待重连超时（秒）；返回当前生效值（未覆盖时即全局默认） */
  offline_timeout?: number;
  /** v2 (2026-12): 任务未指定 timeout 时的默认超时（秒）；返回当前生效值（未覆盖时即全局默认） */
  default_timeout?: number;
  /** v2 (2026-12): 是否来自 agents yaml 显式覆盖；false 表示当前展示的是全局默认值 */
  queue_timeout_overridden?: boolean;
  offline_timeout_overridden?: boolean;
  default_timeout_overridden?: boolean;
  /** v2 (2026-12): 任务未指定 cwd 时使用的默认工作目录；空字符串表示未配置 */
  agent_work_dir?: string;
  hostname: string;
  platform: string;
  system: string;
  arch: string;
  ip: string;
  agent_version: string;
  agent_pid: number;
  connected_at: number;
  last_heartbeat: number;
  running_commands: number;
  queued_commands: number;
  max_parallel: number;
  /** 网络可达性：unknown / reachable / unreachable */
  net_status: 'unknown' | 'reachable' | 'unreachable';
  /** 最近一次命令执行完成时间（Unix 时间戳，秒） */
  last_execution_time: number;
}

/** 凭据元数据（后端永不回传密码/口令明文） */
export interface CredentialView {
  id: string;
  name: string;
  description: string;
  type: string;
  username: string;
  key_path: string;
  has_password: boolean;
  has_passphrase: boolean;
  source_file: string;
  project_id: string;
}

/** Agent 正在执行或等待执行的命令 */
export interface PendingCommandItem {
  command_id: string;
  command: string;
  cwd: string;
  timeout: number;
  run_id: string;
  task_name: string;
  started_at: number;
  duration_s: number;
  status: 'queued' | 'running';
}

/** Agent check 探测单项结果 */
export interface AgentCheckResult {
  agent_id: string;
  name: string;
  type: string;
  host: string;
  port: number;
  source_file: string;
  status: string;
  latency_ms: number;
  system: string;
  arch: string;
  platform: string;
  error?: string;
}

/** Agent check 探测汇总 */
export interface AgentCheckSummary {
  total: number;
  connected: number;
  failed: number;
}

/** Agent check 探测响应 */
export interface AgentCheckResponse {
  results: AgentCheckResult[];
  summary: AgentCheckSummary;
}

/** 参数字段定义 — 用于动态生成表单，与 CLI -p key=val 一一对应 */
export interface ParamFieldDef {
  key: string;
  path: string;
  /**
   * YAML 中的真实字段名，与展示用 label 解耦
   * 注意(2026-09): 之前读写都用 label，导致 strategy（真实 key execution_strategy）、
   * max_parallel（真实 key max_concurrent_runs）永远取不到值，故显式区分
   */
  dataKey: string;
  label: string;
  type: 'number' | 'string' | 'select' | 'json' | 'host' | 'env';
  options?: { label: string; value: string }[];
  placeholder?: string;
  hint?: string;
  /**
   * pipeline 级有效默认值，仅用于表单回填展示
   * 注意(2026-09): 与 server/taskpps/schemas/pipeline.py 的 PipelineConfig 默认值保持一致；
   * 未定义的字段（如 timeout/host）默认 None，表示未设置，表单保持空
   */
  default?: unknown;
}

/** 项目信息 */
export interface ProjectResponse {
  id: string;
  name: string;
  workdir: string;
  registered_at: string;
  last_used_at: string | null;
  active: boolean;
}

/** 重试记录响应 */
export interface RetryRecordResponse {
  id: string;
  run_id: string;
  task_run_id: string;
  task_name: string;
  subpipeline_name: string;
  retry_version: number;
  status: TaskStatus;
  command: string;
  original_command: string;
  /** 本次执行的工作目录；空串表示由执行器决定默认目录 */
  cwd: string;
  log_path: string;
  exit_code: number | null;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

/** 重试版本响应 */
export interface RetryVersionsResponse {
  task_retries: Record<string, RetryRecordResponse[]>;
  selected: Record<string, string | null>;
}

/** 重试命令响应 */
export interface RetryCommandResponse {
  retry_id: string;
  task_name: string;
  original_command: string;
  resolved_command: string;
  variables: Record<string, string>;
  editable: boolean;
  status: TaskStatus;
}

/** 依赖树节点 */
export interface DependencyNode {
  name: string;
  depends_on: string[];
  level: number;
  upstream_of_target: boolean;
  mandatory_if_upstream: boolean;
}

/** 依赖树响应 */
export interface DependencyTreeResponse {
  target: string;
  subpipeline: string;
  tree: DependencyNode[];
}

/** Artifact 文件项 */
export interface ArtifactItem {
  task_name: string
  path: string
  size: number
  mtime: string
  content_type: string
}

/** Artifact 列表响应 */
export interface ArtifactListResponse {
  run_id: string
  default: ArtifactItem[]
  artifacts: ArtifactItem[]
}

/** 结果页响应 */
export interface ResultPageResponse {
  run_id: string;
  pipeline_name: string;
  status: string;
  format: 'html' | 'md';
  stats: {
    status: string;
    status_display: string;
    pass_count: number;
    fail_count: number;
    blocked_count: number;
    total_count: number;
    started_at: string | null;
    finished_at: string | null;
    /** v2 (2026-09): 服务端预格式化的可读时间（兼容保留，前端优先本地格式化） */
    started_display?: string | null;
    finished_display?: string | null;
    duration: string;
  };
  html_content: string;
  md_content: string;
  collector_mode: string | null;
  has_collector: boolean;
  /** v2 (2026-09): 插件原始产物；老 result.json 无该字段（undefined） */
  collector_html?: string | null;
  collector_md?: string | null;
  generated_at: string | null;
}

/** 重试触发响应 */
export interface RetryRunResponse {
  run_id: string;
  retry_records: {
    id: string;
    task_name: string;
    retry_version: number;
    status: TaskStatus;
    command: string;
    cwd: string;
    log_path: string;
  }[];
}
