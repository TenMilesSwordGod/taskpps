import { useState, useRef, useEffect, useCallback } from 'react';
import { Terminal, Trash2, Square, Clock, Plus, X, FolderClosed, FileText } from 'lucide-react';
import type { AgentWithConfig } from '@/types';
import { execCommandStream, type ExecLine, type ExecStatus } from './execStream';
import { fetchCompletions } from './complete';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

interface Props {
  open: boolean;
  agent: AgentWithConfig | null;
  onClose: () => void;
}

const DEFAULT_TIMEOUT = 60;

/** 输入提示（tip）的防抖间隔：太短会高频打接口，太长提示不跟手 */
const TIP_DEBOUNCE_MS = 150;

/** 补全候选下拉的交互状态（与后端返回的 prefix/candidates 同源） */
interface CompletionState {
  prefix: string;
  candidates: string[];
  selected: number;
  start: number;    // input 中被补全 token 的起点
  cursor: number;   // 请求时的光标位置
  // 用户是否已通过 Tab/方向键主动选择过候选。
  // 为 true 时 Enter 上屏候选；false（tip 自动弹出）时 Enter 直接执行命令，
  // 避免提示列表阻塞最高频的"输入完直接回车执行"操作
  navigated: boolean;
}

/** 给 session 自增 ID */
let sessionIdCounter = 0;

// session 数据结构
interface SessionState {
  id: string;
  name: string;
  cwd: string;           // 当前工作目录，'' 表示由后端决定（agent work dir）
  lines: ExecLine[];
  status: ExecStatus;
  history: string[];
  historyIdx: number;    // -1 表示不在浏览历史
  abortController: AbortController | null;
}

function createSession(name: string, cwd: string): SessionState {
  return {
    id: `sess-${++sessionIdCounter}`,
    name,
    cwd,
    lines: [],
    status: 'idle',
    history: [],
    historyIdx: -1,
    abortController: null,
  };
}

/** 从当前 cwd 执行 cd 命令后推断新目录 */
function resolveCwdAfterCd(currentCwd: string, command: string): string {
  const trimmed = command.trim();
  const match = trimmed.match(/^cd\s+(.+)$/);
  if (!match) return ''; // `cd` 无参数 → 回家目录，交给后端

  const raw = match[1].trim();
  // 去掉引号
  const target = raw.replace(/^["']|["']$/g, '');
  if (target.startsWith('/')) return target;           // 绝对路径
  if (target.startsWith('~')) return '';               // home
  if (target === '-') return currentCwd;               // cd - 保持当前
  // CWD 未知时无法计算相对路径，保持空（后端用 agent work dir）
  if (!currentCwd) return '';

  // 相对路径拼接
  const parts = currentCwd.split('/').filter(Boolean);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return '/' + parts.join('/');
}

/** 按命令分组：每个 command 及其后续 output/error/info 构成一个 block */
interface CommandBlock {
  command: ExecLine;
  outputs: ExecLine[];   // output + error
  result: string | null; // exit_code + duration 摘要
}

function groupBlocks(lines: ExecLine[]): CommandBlock[] {
  const blocks: CommandBlock[] = [];
  let current: CommandBlock | null = null;
  for (const line of lines) {
    if (line.type === 'command') {
      current = { command: line, outputs: [], result: null };
      blocks.push(current);
    } else if (current) {
      if (line.type === 'info') {
        // 合并多条 info 为一条 result 摘要（通常会有一条 "exit_code: 0 · 123ms"）
        current.result = current.result
          ? `${current.result} · ${line.content}`
          : line.content;
      } else {
        current.outputs.push(line);
      }
    }
  }
  return blocks;
}

/** session 状态点颜色：全部走语义 token（运行=info 呼吸、失败=destructive、完成=success、空闲=muted） */
function sessionDotClass(status: ExecStatus): string {
  if (status === 'running') return 'bg-info animate-pulse';
  if (status === 'error') return 'bg-destructive';
  if (status === 'done') return 'bg-success';
  return 'bg-muted-foreground/40';
}

export default function ReplModal({ open, agent, onClose }: Props) {
  const [sessions, setSessions] = useState<SessionState[]>(() => [
    createSession(agent?.name || agent?.hostname || 'Session 1', ''),
  ]);
  const [activeId, setActiveId] = useState(sessions[0]?.id ?? '');

  // 当前 session 快捷引用
  const activeSession = sessions.find((s) => s.id === activeId) ?? sessions[0];

  const [input, setInput] = useState('');
  const [timeout, setTimeoutVal] = useState(DEFAULT_TIMEOUT);
  // 补全候选下拉：null 表示关闭；selected 为高亮索引
  const [completion, setCompletion] = useState<CompletionState | null>(null);
  const completionAbortRef = useRef<AbortController | null>(null);
  // 请求序号：响应回来时与最新序号比对，过期结果直接丢弃（竞态保护）
  const completionSeqRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const outputRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // 用 ref 持有最新的 sessions，避免闭包过期
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  const scrollToBottom = useCallback(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [open]);

  useEffect(() => {
    scrollToBottom();
  }, [activeSession?.lines, scrollToBottom]);

  // 用 setSessions 直接更新，避免闭包中 ref 过期
  const updateSession = useCallback((
    sessionId: string,
    updater: (s: SessionState) => SessionState,
  ) => {
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? updater(s) : s)));
  }, []);

  /** 应用候选：替换 start..cursor 区间，光标移到补全结果末尾 */
  const applyCompletion = useCallback((candidate: string, start: number, cursor: number) => {
    setCompletion(null);
    setInput((prev) => {
      const next = prev.slice(0, start) + candidate + prev.slice(cursor);
      // 渲染后移动光标（React 受控输入默认把光标丢到末尾，这里显式对齐）
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        const pos = start + candidate.length;
        el.setSelectionRange(pos, pos);
      });
      return next;
    });
  }, []);

  /** 请求补全并处理结果。失败/超时/输入已变化 → 关闭提示，保持原输入（需求约定） */
  const requestCompletion = useCallback((line: string, cursor: number) => {
    if (!agent?.connected || !line) {
      setCompletion(null);
      return;
    }
    completionAbortRef.current?.abort();
    const controller = new AbortController();
    completionAbortRef.current = controller;
    const seq = ++completionSeqRef.current;
    const activeS = sessionsRef.current.find((s) => s.id === activeId);
    fetchCompletions(agent.agent_id, line, cursor, activeS?.cwd ?? '', controller.signal).then((result) => {
      if (seq !== completionSeqRef.current) return; // 已有更新的请求，丢弃过期结果
      const el = inputRef.current;
      if (!el || el.value !== line) return; // 用户已修改输入，丢弃
      if (!result || result.candidates.length === 0) {
        setCompletion(null);
        return;
      }
      // prefix 必须与当前输入吻合（lastIndexOf + 末尾对齐），否则输入已变
      const start = line.lastIndexOf(result.prefix, cursor);
      if (start < 0 || start + result.prefix.length !== cursor) {
        setCompletion(null);
        return;
      }
      if (result.candidates.length === 1) {
        applyCompletion(result.candidates[0], start, cursor);
      } else {
        setCompletion({ prefix: result.prefix, candidates: result.candidates, selected: 0, start, cursor, navigated: false });
      }
    });
  }, [agent, activeId, applyCompletion]);

  // 输入提示（tip）：输入变化后防抖请求补全；仅光标在末尾且有内容时触发，
  // 避免用户回改历史输入时被提示打扰。
  // 注意(2026-07): effect 必须定义在 requestCompletion 之后（const 提升问题），
  // 否则渲染期访问 requestCompletion 会抛 ReferenceError
  // v2 (2026-07): 光标位置检查必须在防抖回调内执行——输入 change 事件同步 flush
  // effect 时 selectionStart 仍是旧值（jsdom 与浏览器时序均如此），
  // 防抖窗口结束时的光标位置才是用户操作的最终状态
  useEffect(() => {
    if (!open) return;
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    const el = inputRef.current;
    if (!el || !el.value) return;
    debounceTimerRef.current = setTimeout(() => {
      const cursor = el.selectionStart ?? el.value.length;
      if (cursor !== el.value.length) return; // 用户已移动光标，不弹提示
      requestCompletion(el.value, cursor);
    }, TIP_DEBOUNCE_MS);
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [input, open, requestCompletion]);

  // 切换 session
  const switchSession = useCallback((id: string) => {
    setActiveId(id);
    setInput('');
    setCompletion(null); // 会话切换后旧候选不再适用
  }, []);

  // 添加 session
  const addSession = useCallback(() => {
    setSessions((prev) => {
      const s = createSession(`Session ${prev.length + 1}`, '');
      setActiveId(s.id);
      return [...prev, s];
    });
    setInput('');
    setCompletion(null); // 新增会话并切换为活动会话，旧候选不再适用
  }, []);

  // 删除 session（至少保留一个）
  const removeSession = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSessions((prev) => {
      if (prev.length <= 1) return prev;
      const target = prev.find((s) => s.id === id);
      target?.abortController?.abort();
      const next = prev.filter((s) => s.id !== id);
      if (activeId === id) {
        const idx = prev.findIndex((s) => s.id === id);
        const nextIdx = idx > 0 ? idx - 1 : 0;
        setActiveId(next[Math.min(nextIdx, next.length - 1)]?.id ?? '');
      }
      return next;
    });
    setInput('');
  }, [activeId]);

  // 执行命令
  const handleSubmit = useCallback(() => {
    const cmd = input.trim();
    if (!cmd || !agent) return;

    const activeSid = activeId;
    const controller = new AbortController();
    const isCd = /^cd(\s|$)/.test(cmd);

    // 从 ref 读取当前 session 的 cwd（保证最新）
    const session = sessionsRef.current.find((s) => s.id === activeSid);
    if (!session) return;
    const curCwd = session.cwd;

    setCompletion(null); // 执行开始后提示列表不再适用
    updateSession(activeSid, (s) => {
      s.abortController?.abort();
      return {
        ...s,
        status: 'running',
        abortController: controller,
        historyIdx: -1,
        history: [...s.history, cmd],
      };
    });
    setInput('');

    const pwdOutputs: string[] = [];
    execCommandStream(agent.agent_id, cmd, timeout, curCwd, controller.signal, {
      onAppend: (line) => {
        if (line.type === 'output' && cmd.trim() === 'pwd') {
          pwdOutputs.push(line.content.trim());
        }
        updateSession(activeSid, (s) => ({ ...s, lines: [...s.lines, line] }));
      },
      onStatus: (status) => {
        updateSession(activeSid, (s) => {
          const patch: Partial<SessionState> = { status };
          if (status === 'done') {
            if (isCd) {
              patch.cwd = resolveCwdAfterCd(s.cwd, cmd);
            } else if (cmd.trim() === 'pwd' && pwdOutputs.length === 1 && pwdOutputs[0].startsWith('/')) {
              // 从 pwd 输出提取实际路径
              patch.cwd = pwdOutputs[0];
            }
          }
          return { ...s, ...patch };
        });
      },
    });
  }, [input, agent, activeId, timeout, updateSession]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      // Esc 关闭候选列表，不影响已输入内容。
      // v2 (2026-12): 仅在候选打开时阻止冒泡，否则 Esc 应继续交给 Radix Dialog 关闭弹窗。
      if (completion) {
        e.preventDefault();
        e.stopPropagation();
        setCompletion(null);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (completion && completion.navigated) {
        // 用户已用 Tab/方向键选择过候选：回车 = 上屏当前高亮，不执行命令
        applyCompletion(completion.candidates[completion.selected], completion.start, completion.cursor);
        return;
      }
      handleSubmit();
    } else if (e.key === 'Tab') {
      // Tab 补全：列表已打开则循环切换高亮，否则请求补全
      e.preventDefault();
      const el = inputRef.current;
      const cursor = el?.selectionStart ?? el?.value.length ?? 0;
      if (completion && completion.candidates.length > 0) {
        setCompletion({
          ...completion,
          selected: (completion.selected + 1) % completion.candidates.length,
          navigated: true, // 用户按 Tab 即视为主动选择，之后 Enter 上屏
        });
      } else {
        requestCompletion(el?.value ?? '', cursor);
      }
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && completion) {
      // 列表打开时方向键选择候选（不翻历史）
      e.preventDefault();
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      setCompletion({
        ...completion,
        selected: (completion.selected + delta + completion.candidates.length) % completion.candidates.length,
        navigated: true, // 方向键同样视为主动选择
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const s = sessionsRef.current.find((x) => x.id === activeId);
      if (!s || s.history.length === 0) return;
      const newIdx = s.historyIdx === -1 ? s.history.length - 1 : Math.max(0, s.historyIdx - 1);
      updateSession(activeId, (x) => ({ ...x, historyIdx: newIdx }));
      setInput(s.history[newIdx]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const s = sessionsRef.current.find((x) => x.id === activeId);
      if (!s || s.historyIdx === -1) return;
      const newIdx = s.historyIdx + 1;
      if (newIdx >= s.history.length) {
        updateSession(activeId, (x) => ({ ...x, historyIdx: -1 }));
        setInput('');
      } else {
        updateSession(activeId, (x) => ({ ...x, historyIdx: newIdx }));
        setInput(s.history[newIdx]);
      }
    }
  }, [handleSubmit, activeId, updateSession, completion, applyCompletion, requestCompletion]);

  const cancel = useCallback(() => {
    setCompletion(null);
    const id = activeId;
    updateSession(id, (s) => {
      s.abortController?.abort();
      return { ...s, abortController: null, status: 'idle' };
    });
  }, [activeId, updateSession]);

  const clear = useCallback(() => {
    setCompletion(null);
    updateSession(activeId, (s) => ({ ...s, lines: [], status: 'idle' }));
  }, [activeId, updateSession]);

  const isRunning = activeSession?.status === 'running';

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <DialogHeader className="flex-row flex-wrap items-center gap-2 border-b border-border p-4 pr-10">
          <DialogTitle className="flex items-center gap-2 text-[17px] leading-6 font-semibold tracking-[-0.015em]">
            <Terminal className="size-4 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
            <span>Web REPL</span>
            {agent && (
              <span className="inline-flex items-center gap-1.5 text-[12px] leading-4 font-normal text-muted-foreground">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 rounded-full',
                    agent.connected ? 'bg-success' : 'bg-muted-foreground/40',
                  )}
                />
                {agent.connected ? '在线' : '离线'}
              </span>
            )}
          </DialogTitle>
          {agent && (
            <span className="font-mono text-xs text-muted-foreground">
              {agent.name || agent.hostname || agent.agent_id}
            </span>
          )}
          <DialogDescription className="sr-only">
            在服务器上执行命令并实时查看输出，支持多会话与命令补全。
          </DialogDescription>
        </DialogHeader>

        <div className="flex h-[440px] min-h-0">
          {/* ===== 左侧 session 栏 ===== */}
          <div className="flex w-36 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-card p-1.5">
            {sessions.map((s) => (
              <div
                key={s.id}
                className={cn(
                  'group flex items-center gap-1 rounded-md border px-1.5 py-1 text-xs transition-colors',
                  s.id === activeId
                    ? 'border-border bg-accent text-accent-foreground'
                    : 'border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )}
              >
                {/* session 状态点 */}
                <button
                  type="button"
                  onClick={() => switchSession(s.id)}
                  aria-current={s.id === activeId ? 'true' : undefined}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    aria-hidden="true"
                    className={cn('size-1.5 shrink-0 rounded-full', sessionDotClass(s.status))}
                  />
                  <span className="truncate">{s.name}</span>
                </button>
                {sessions.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`删除会话 ${s.name}`}
                    className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={(e) => removeSession(s.id, e)}
                  >
                    <X />
                  </Button>
                )}
              </div>
            ))}
            {/* + 按钮 */}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-1 w-full justify-center border-dashed text-muted-foreground hover:text-foreground"
              onClick={addSession}
            >
              <Plus data-icon="inline-start" />
              添加 Session
            </Button>
          </div>

          {/* ===== 右侧终端区 ===== */}
          <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
            {/* 提示条 */}
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3" aria-hidden="true" />
                超时
              </span>
              <Input
                type="number"
                min={5}
                max={600}
                value={timeout}
                onChange={(e) => setTimeoutVal(Math.max(5, Math.min(600, Number(e.target.value) || DEFAULT_TIMEOUT)))}
                aria-label="超时秒数"
                className="h-6 w-14 px-1.5 text-center font-mono text-xs"
              />
              <span>秒</span>
              {activeSession?.cwd && (
                <>
                  <span aria-hidden="true">|</span>
                  <span className="font-mono">{activeSession.cwd}</span>
                </>
              )}
              <div className="ml-auto flex items-center gap-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={isRunning ? '取消执行' : '清屏'}
                      onClick={() => {
                        if (isRunning) cancel();
                        else clear();
                      }}
                    >
                      {isRunning ? <Square /> : <Trash2 />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{isRunning ? '取消执行' : '清屏'}</TooltipContent>
                </Tooltip>
              </div>
            </div>

            {/* 终端输出区 — 保持深色终端作为视觉锚点，配色与 --terminal token 同步，按命令分组 */}
            <div
              ref={outputRef}
              className="log-viewer min-h-0 flex-1 overflow-auto rounded-lg border border-terminal-border bg-terminal p-3 font-mono text-xs leading-relaxed text-terminal-foreground"
            >
              {(!activeSession || activeSession.lines.length === 0) ? (
                <span className="text-terminal-muted">
                  输入命令并回车执行。上下箭头浏览历史命令。
                </span>
              ) : (() => {
                const blocks = groupBlocks(activeSession.lines);
                const lastBlock = blocks.at(-1);
                return blocks.map((block, bi) => (
                  <div key={bi} className={block === lastBlock && isRunning ? 'mb-0' : 'mb-2'}>
                    {/* 命令行 + 结果信息同行 */}
                    <div className="flex items-baseline gap-2">
                      <span className="shrink-0 font-semibold text-terminal-foreground select-none">$</span>
                      <span className="break-words whitespace-pre-wrap text-terminal-foreground">
                        {block.command.content}
                      </span>
                      {block.result && (
                        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-terminal-muted">
                          {/exit_code:\s*0/.test(block.result) ? (
                            <span className="text-terminal-foreground">✔</span>
                          ) : /exit_code:\s*[1-9]/.test(block.result) ? (
                            <span className="text-terminal-foreground">✘</span>
                          ) : null}
                          <span>{block.result}</span>
                        </span>
                      )}
                    </div>
                    {/* 输出行 */}
                    {block.outputs.map((line) => (
                      <div
                        key={line.seq}
                        className={cn(
                          'break-words whitespace-pre-wrap pl-5',
                          line.type === 'error' ? 'text-terminal-foreground' : 'text-terminal-muted',
                        )}
                      >
                        {line.content}
                      </div>
                    ))}
                  </div>
                ));
              })()}
              {isRunning && (
                <span className="ml-1 inline-block animate-pulse text-terminal-foreground">▎</span>
              )}
            </div>

            {/* 补全候选下拉（输入框上方弹出，仅多候选时显示） */}
            <div className="relative">
              {completion && completion.candidates.length > 0 && (
                <div
                  role="listbox"
                  data-testid="completion-list"
                  className="absolute inset-x-0 bottom-full mb-2 max-h-44 overflow-y-auto rounded-lg border border-terminal-border bg-terminal p-1 shadow-lg"
                >
                  {completion.candidates.map((c, idx) => {
                    const isDir = c.endsWith('/');
                    const isFile = c.includes('/');
                    const Icon = isDir ? FolderClosed : isFile ? FileText : Terminal;
                    return (
                      <div
                        key={c + idx}
                        role="option"
                        aria-selected={idx === completion.selected}
                        onMouseEnter={() => setCompletion({ ...completion, selected: idx })}
                        onClick={() => applyCompletion(c, completion.start, completion.cursor)}
                        className={cn(
                          'flex cursor-pointer items-center gap-2 rounded px-2 py-1 font-mono text-xs',
                          idx === completion.selected
                            ? 'bg-terminal-border text-terminal-foreground'
                            : 'text-terminal-foreground',
                        )}
                      >
                        <Icon className="size-3.5 shrink-0 text-terminal-muted" aria-hidden="true" />
                        <span className="truncate">{c}</span>
                      </div>
                    );
                  })}
                </div>
              )}
              {/* 命令输入行 */}
              <div className="flex items-center gap-2 rounded-lg border border-terminal-border bg-terminal px-3 py-2">
                <span
                  className={cn(
                    'shrink-0 font-mono text-sm font-medium',
                    agent?.connected ? 'text-terminal-foreground' : 'text-terminal-muted',
                  )}
                >
                  $
                </span>
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  disabled={!agent?.connected}
                  placeholder={agent?.connected ? '输入命令…' : 'Agent 离线，无法执行'}
                  aria-label="命令输入"
                  autoComplete="off"
                  spellCheck={false}
                  className="min-w-0 flex-1 border-0 bg-transparent font-mono text-sm text-terminal-foreground caret-terminal-foreground outline-none placeholder:text-terminal-muted disabled:cursor-not-allowed"
                />
                {isRunning && (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-terminal-foreground">
                    <span className="animate-pulse">●</span> 执行中
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
