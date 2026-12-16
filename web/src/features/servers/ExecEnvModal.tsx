import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, App, Input, InputNumber, Modal } from 'antd';
import { SquareTerminal } from 'lucide-react';
import AppButton from '@/components/AppButton';
import EnvEditor from '@/components/EnvEditor';
import { useUpdateAgent } from '@/api/agents';
import type { AgentWithConfig } from '@/types';

/** 与后端 _ENV_KEY_RE 保持一致：合法环境变量名 */
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** 与后端 _SHELL_RE 保持一致：shell 只允许路径/命令名安全字符 */
const SHELL_RE = /^[A-Za-z0-9_./+-]+$/;
/** 工作目录会作为 cwd 直接传给子进程/YAML，禁止换行和空字符避免配置歧义 */
const WORKDIR_INVALID_RE = /[\r\n\0]/;

interface ExecEnvModalProps {
  open: boolean;
  agent: AgentWithConfig | null;
  /** 登录用户可保存；无权限时以只读方式展示（后端写接口同样校验） */
  canEdit?: boolean;
  onClose: () => void;
}

/**
 * 客户端设置弹窗：查看/编辑 shell、环境变量、执行超时与默认工作目录，
 * 保存写入 agents/<id>.yaml。
 *
 * 设计决策（为什么独立于 AgentFormModal）：
 * - 客户端执行设置是高频查看项（卡片信息区入口），与服务器连接配置的修改频率和
 *   关注点不同；拆开可以让用户快速编辑，不影响管理员连接配置弹窗的复杂度。
 * - 保存走"只提交本弹窗字段"的更新接口，未触碰的 YAML 高级字段由后端保留。
 * - v2 (2026-12): 既有登录用户均可保存（后端按字段隔离权限，连接配置仍仅 admin 可改）。
 */
export default function ExecEnvModal({ open, agent, canEdit, onClose }: ExecEnvModalProps) {
  const { message } = App.useApp();
  const updateAgent = useUpdateAgent();
  const [shell, setShell] = useState('');
  const [env, setEnv] = useState<Record<string, string>>({});
  const [queueTimeout, setQueueTimeout] = useState<number | null>(null);
  const [offlineTimeout, setOfflineTimeout] = useState<number | null>(null);
  const [defaultTimeout, setDefaultTimeout] = useState<number | null>(null);
  const [workDir, setWorkDir] = useState('');
  // v2 (2026-12): 记录打开弹窗时的生效值与是否已覆盖。
  // 输入框预填当前生效值（未覆盖时即全局默认），保存时若未覆盖且未修改则继续提交 null，
  // 保持"继承全局默认"的语义，避免每次保存都把默认值固化进 agents yaml。
  const initialTimeoutsRef = useRef<{ queue: number | null; offline: number | null; default: number | null }>({
    queue: null,
    offline: null,
    default: null,
  });
  const timeoutOverriddenRef = useRef({ queue: false, offline: false, default: false });

  // v2 (2026-09): 只在弹窗「关→开」时回填。
  // agent 现在由列表实时派生，5s 轮询会不断产生新的对象引用；若依赖 agent 变化
  // 就回填，会周期性覆盖用户正在编辑的 shell/env。
  // v2 (2026-12): 新增超时/工作目录字段同样遵循该回填策略，避免轮询冲掉未保存修改。
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current && agent) {
      setShell(agent.shell ?? '');
      setEnv(agent.env ?? {});
      const initialQueue = agent.queue_timeout ?? null;
      const initialOffline = agent.offline_timeout ?? null;
      const initialDefault = agent.default_timeout ?? null;
      setQueueTimeout(initialQueue);
      setOfflineTimeout(initialOffline);
      setDefaultTimeout(initialDefault);
      initialTimeoutsRef.current = {
        queue: initialQueue,
        offline: initialOffline,
        default: initialDefault,
      };
      timeoutOverriddenRef.current = {
        queue: !!agent.queue_timeout_overridden,
        offline: !!agent.offline_timeout_overridden,
        default: !!agent.default_timeout_overridden,
      };
      setWorkDir(agent.agent_work_dir ?? '');
    }
    wasOpenRef.current = open;
  }, [open, agent]);

  const invalidEnvKeys = useMemo(() => Object.keys(env).filter((k) => !ENV_KEY_RE.test(k)), [env]);
  const trimmedShell = shell.trim();
  const shellInvalid = !!trimmedShell && !SHELL_RE.test(trimmedShell);
  const queueTimeoutInvalid = queueTimeout !== null && (!Number.isInteger(queueTimeout) || queueTimeout < 0);
  const offlineTimeoutInvalid = offlineTimeout !== null && (!Number.isInteger(offlineTimeout) || offlineTimeout < 0);
  const defaultTimeoutInvalid = defaultTimeout !== null && (!Number.isInteger(defaultTimeout) || defaultTimeout < 1);
  const workDirInvalid = WORKDIR_INVALID_RE.test(workDir);
  const envCount = Object.keys(env).length;
  // 默认工作目录（未注册项目）下的 agent 没有 project_id，写接口无法定位工作目录；
  // 该约束与新增/编辑服务器一致，这里明确提示而不是让请求 404
  const missingProject = !!agent && !agent.project_id;

  const handleSave = async () => {
    if (!agent) return;
    if (missingProject) {
      message.error('该服务器不属于已注册项目，无法通过网页保存；请先注册项目目录');
      return;
    }
    if (invalidEnvKeys.length > 0) {
      message.error(`环境变量名非法：${invalidEnvKeys.join(', ')}`);
      return;
    }
    if (shellInvalid) {
      message.error('Shell 路径只能包含字母、数字、下划线、点、斜杠、加号和短横线');
      return;
    }
    if (queueTimeoutInvalid || offlineTimeoutInvalid) {
      message.error('排队/断连等待超时必须是不小于 0 的整数秒');
      return;
    }
    if (defaultTimeoutInvalid) {
      message.error('默认任务超时必须是大于等于 1 的整数秒');
      return;
    }
    if (workDirInvalid) {
      message.error('默认工作目录不能包含换行或空字符');
      return;
    }
    try {
      await updateAgent.mutateAsync({
        projectId: agent.project_id,
        agentId: agent.agent_id,
        // shell/env 均全量提交：空字符串/空对象表示清除，由后端决定是否从 YAML 移除。
        // v2 (2026-12): 超时 null 表示清除覆盖跟随全局；工作目录空串表示清除。
        // 未覆盖且保持默认值时同样提交 null，避免把全局默认值固化进 YAML。
        payload: {
          shell: trimmedShell,
          env,
          queue_timeout: timeoutPayload(
            queueTimeout,
            initialTimeoutsRef.current.queue,
            timeoutOverriddenRef.current.queue,
          ),
          offline_timeout: timeoutPayload(
            offlineTimeout,
            initialTimeoutsRef.current.offline,
            timeoutOverriddenRef.current.offline,
          ),
          default_timeout: timeoutPayload(
            defaultTimeout,
            initialTimeoutsRef.current.default,
            timeoutOverriddenRef.current.default,
          ),
          agent_work_dir: workDir.trim(),
        },
      });
      message.success(`客户端设置已保存：${agent.agent_id}`);
      onClose();
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : '保存客户端设置失败');
    }
  };

  const readOnly = !canEdit;
  const envEntries = Object.entries(env);

  return (
    <Modal
      title={
        <div className="flex items-center gap-2">
          <SquareTerminal size={16} color="#7C7F88" />
          <span>客户端设置{agent ? `：${agent.agent_id}` : ''}</span>
        </div>
      }
      open={open}
      onCancel={onClose}
      destroyOnHidden
      width={600}
      footer={
        readOnly
          ? [<AppButton key="close" onClick={onClose}>关闭</AppButton>]
          : [
              <AppButton key="cancel" onClick={onClose}>取消</AppButton>,
              <AppButton
                key="ok"
                variant="primary"
                onClick={handleSave}
                loading={updateAgent.isPending}
              >
                保存
              </AppButton>,
            ]
      }
    >
      <Alert
        type={missingProject ? 'warning' : 'info'}
        showIcon
        style={{ marginBottom: 16 }}
        message={
          <span className="text-xs">
            {missingProject
              ? '该服务器不属于已注册项目（默认 agents/ 目录），只能查看，无法通过网页保存；请先注册项目目录。'
              : <>保存到 <code>{agent?.source_file || `agents/${agent?.agent_id}.yaml`}</code>；流水线 / 任务中同名环境变量会覆盖此处配置；超时预填当前生效值，工作目录留空使用 Agent 进程工作目录。</>}
          </span>
        }
      />

      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 12, color: '#7C7F88', marginBottom: 6 }}>Shell 解释器</div>
        {readOnly ? (
          <code style={{ fontSize: 12, color: '#262626' }}>
            {trimmedShell || '默认（未配置，使用执行器内置 shell）'}
          </code>
        ) : (
          <>
            <Input
              value={shell}
              onChange={(e) => setShell(e.target.value)}
              placeholder="/bin/bash（留空使用默认）"
              style={{ fontFamily: 'JetBrains Mono, monospace' }}
              status={shellInvalid ? 'error' : undefined}
            />
            {shellInvalid ? (
              <div style={{ fontSize: 12, color: '#ef4444', marginTop: 4 }}>
                只能包含字母、数字、下划线、点、斜杠、加号和短横线（不能含空格）
              </div>
            ) : (
              <div style={{ fontSize: 12, color: '#8C8C8C', marginTop: 4 }}>
                远程 execution-agent 修改 shell 后需先「更新部署」升级 agent 才会生效
              </div>
            )}
          </>
        )}
      </div>

      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 12, color: '#7C7F88', marginBottom: 6 }}>客户端执行设置</div>
        <div style={{ fontSize: 12, color: '#8C8C8C', marginBottom: 8 }}>
          以下超时与默认工作目录仅对 WebSocket Agent / Web REPL 执行生效。
        </div>
        {readOnly ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <ReadOnlyRow
              label="任务排队等待超时"
              value={formatTimeout(queueTimeout, !!agent?.queue_timeout_overridden)}
            />
            <ReadOnlyRow
              label="断连等待重连超时"
              value={formatTimeout(offlineTimeout, !!agent?.offline_timeout_overridden)}
            />
            <ReadOnlyRow
              label="默认任务超时"
              value={formatTimeout(defaultTimeout, !!agent?.default_timeout_overridden)}
            />
            <ReadOnlyRow
              label="默认工作目录"
              value={workDir.trim() || '默认（Agent 进程工作目录）'}
            />
          </div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
              <TimeoutField
                id="client-queue-timeout"
                label="任务排队等待超时（秒）"
                value={queueTimeout}
                onChange={setQueueTimeout}
                min={0}
                help="预填当前生效值；修改后保存为客户端覆盖，清空保存恢复全局默认；0 表示不等待"
              />
              <TimeoutField
                id="client-offline-timeout"
                label="断连等待重连超时（秒）"
                value={offlineTimeout}
                onChange={setOfflineTimeout}
                min={0}
                help="预填当前生效值；修改后保存为客户端覆盖，清空保存恢复全局默认；0 表示不等待"
              />
              <TimeoutField
                id="client-default-timeout"
                label="默认任务超时（秒）"
                value={defaultTimeout}
                onChange={setDefaultTimeout}
                min={1}
                help="预填当前生效值；修改后保存为客户端覆盖，清空保存恢复全局默认"
              />
            </div>
            <div>
              <label
                htmlFor="client-work-dir"
                style={{ display: 'block', fontSize: 12, color: '#7C7F88', marginBottom: 4 }}
              >
                默认工作目录
              </label>
              <Input
                id="client-work-dir"
                aria-label="默认工作目录"
                value={workDir}
                onChange={(e) => setWorkDir(e.target.value)}
                placeholder="默认（Agent 进程工作目录）"
                style={{ fontFamily: 'JetBrains Mono, monospace' }}
                status={workDirInvalid ? 'error' : undefined}
              />
              {workDirInvalid ? (
                <div style={{ fontSize: 12, color: '#ef4444', marginTop: 4 }}>
                  不能包含换行或空字符
                </div>
              ) : (
                <div style={{ fontSize: 12, color: '#8C8C8C', marginTop: 4 }}>
                  任务未指定 cwd 时使用；留空使用 Agent 进程工作目录
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <div>
        <div style={{ fontSize: 12, color: '#7C7F88', marginBottom: 6 }}>
          环境变量（{envCount} 项）
        </div>
        {readOnly ? (
          envEntries.length === 0 ? (
            <span style={{ fontSize: 12, color: '#8C8C8C' }}>未配置环境变量</span>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {envEntries.map(([key, value]) => (
                <div key={key} style={{ display: 'flex', gap: 8, fontFamily: 'JetBrains Mono, monospace', fontSize: 12 }}>
                  <span style={{ color: '#262626', minWidth: 140, wordBreak: 'break-all' }}>{key}</span>
                  <span style={{ color: '#7C7F88', wordBreak: 'break-all' }}>{value}</span>
                </div>
              ))}
            </div>
          )
        ) : (
          <>
            <EnvEditor
              value={env}
              onChange={setEnv}
              tooltip={
                <div style={{ fontSize: 12, lineHeight: 1.6 }}>
                  执行时自动 export 到该服务器的所有命令；不支持流水线模板语法。
                </div>
              }
            />
            {/* 常驻内联错误：比只靠保存时 toast 更容易定位是哪一行的问题 */}
            {invalidEnvKeys.length > 0 && (
              <div style={{ fontSize: 12, color: '#ef4444', marginTop: 6 }}>
                环境变量名非法：{invalidEnvKeys.join(', ')}（只允许字母/数字/下划线，且不以数字开头）
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** 单个超时输入；默认预填当前生效值，清空（null）保存表示恢复全局默认。 */
function TimeoutField({
  id,
  label,
  value,
  onChange,
  min,
  help,
}: {
  id: string;
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  min: number;
  help: string;
}) {
  return (
    <div style={{ marginBottom: 12 }}>
      <label htmlFor={id} style={{ display: 'block', fontSize: 12, color: '#7C7F88', marginBottom: 4 }}>
        {label}
      </label>
      <InputNumber
        id={id}
        aria-label={label}
        min={min}
        precision={0}
        value={value}
        onChange={(v) => onChange(typeof v === 'number' ? v : null)}
        placeholder="留空保存恢复全局默认"
        style={{ width: '100%' }}
      />
      <div style={{ fontSize: 12, color: '#8C8C8C', marginTop: 4 }}>{help}</div>
    </div>
  );
}

/** 只读态的一行设置展示。 */
function ReadOnlyRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', gap: 8, fontSize: 12 }}>
      <span style={{ color: '#7C7F88', minWidth: 112 }}>{label}</span>
      <span style={{ color: '#262626', wordBreak: 'break-all' }}>{value}</span>
    </div>
  );
}

function formatTimeout(value: number | null, overridden: boolean): string {
  if (value === null) return '默认';
  return overridden ? `${value} 秒` : `${value} 秒（全局默认）`;
}

/** 未覆盖且保持生效值不变时提交 null，让后端继续保持"跟随全局默认"。 */
function timeoutPayload(
  value: number | null,
  initialValue: number | null,
  overridden: boolean,
): number | null {
  if (value === null) return null;
  if (!overridden && value === initialValue) return null;
  return value;
}
