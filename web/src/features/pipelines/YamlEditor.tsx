import { useRef, useEffect, useCallback, forwardRef, useImperativeHandle } from 'react';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, hoverTooltip, Decoration, type DecorationSet } from '@codemirror/view';
import { EditorState, Compartment, StateEffect, StateField } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { yaml } from '@codemirror/lang-yaml';
import {
  foldGutter,
  indentOnInput,
  bracketMatching,
  foldKeymap,
  HighlightStyle,
  syntaxHighlighting,
} from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { linter, lintGutter } from '@codemirror/lint';
import { tags as t } from '@lezer/highlight';
import { Save, TriangleAlert } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SubmitButton } from '@/components/app/submit-button';
import type { ValidationError } from '@/types';
import {
  buildVariableTooltipDom,
  findVariableAt,
  resolveVariableInfo,
  type AgentVariableSource,
  type CredentialVariableSource,
  type YamlVariableIndex,
} from '@/utils/yamlVariables';
import {
  buildSchemaFieldTooltipDom,
  findSchemaFieldAt,
  yamlSchemaCompletion,
} from '@/utils/yamlSchema';
import { parseYamlToPipeline } from '@/utils/yamlParser';

/**
 * v5 (2026-08): 浅色主题 —— 与 DAG 画布的 n8n 风格统一。
 * 此前用 oneDark 深色主题，与浅色画布并排时割裂感强（用户反馈"样式保持统一"）。
 * 移除 oneDark 后 CodeMirror 回落到默认浅色语法高亮（defaultHighlightStyle fallback），
 * 这里仅补充与 nodeTokens.INK 对齐的界面色（gutter/activeLine/选区等）。
 *
 * v8 (2026-12): 迁移到 Tailwind v4 语义 token —— 主题色全部引用 CSS 变量。
 * 为什么用 CSS 变量 + Compartment 而不是按主题重建 EditorView：
 * - 旧实现写死 #FFFFFF/#334155/#BFDBFE 等 hex，暗色模式下编辑器仍是亮底，与全局主题割裂；
 * - EditorView.theme 里的颜色写成 var(--...)，<html> 切换 .dark 时浏览器在绘制阶段重算变量值，
 *   无需重建编辑器（不会丢光标、选区与滚动位置）；
 * - 同时用 Compartment 切换 CodeMirror 的 darkTheme facet，让搜索面板等基座组件也走 &dark 规则；
 * - 另外原注释声称的 defaultHighlightStyle 兜底实际未注册 syntaxHighlighting，
 *   YAML 并没有语法着色；这里补一份基于语义 token 的 HighlightStyle，
 *   key/string/number/comment 在浅深两种主题都保持足够对比度。
 */

export interface YamlEditorRef {
  /** 滚动到指定行（1-indexed），并临时高亮 2s */
  scrollToLine: (line: number) => void;
  /**
   * v15 (2026-12-21): 冲刷 debounce 并返回 CodeMirror 当前文档字符串。
   * 为什么需要：统一编辑模式后，顶栏保存/切回画布可能在 300ms debounce 窗口内触发，
   * 父组件必须同步拿到最新输入，不能再读可能滞后的 yamlText state；
   * 仅在确有待处理变更时才回调 onChange，避免“只看一眼 YAML 再切回”被误标为未保存。
   */
  flushValue: () => string;
}

/**
 * v8 (2026-12): 与全局主题联动的 CodeMirror 主题工厂（颜色全部来自 index.css 语义变量）。
 * 为什么保留 light/dark 两个实例：颜色由 CSS 变量自动切换，但 CodeMirror 基座的
 * 搜索面板/按钮等使用 &light / &dark 规则，需要同步 darkTheme facet 才能整体跟随主题；
 * 两实例均为模块级常量，切换只 reconfigure Compartment，不重建编辑器。
 */
function createYamlEditorTheme(dark: boolean) {
  return EditorView.theme(
    {
      '&': {
        height: '100%',
        backgroundColor: 'var(--card)',
        color: 'var(--foreground)',
      },
      '.cm-scroller': {
        fontFamily: 'var(--font-mono)',
        lineHeight: '1.55',
      },
      '.cm-content': {
        fontFamily: 'var(--font-mono)',
        fontSize: '13px',
        caretColor: 'var(--primary)',
      },
      // v9 (2026-12): 行号槽改成纸面同色 + 发丝分隔线，避免默认编辑器灰条把面板切成两块
      '.cm-gutters': {
        backgroundColor: 'var(--card)',
        color: 'var(--muted-foreground)',
        border: 'none',
        borderRight: '1px solid var(--border)',
      },
      '.cm-activeLine': {
        backgroundColor: 'color-mix(in oklch, var(--muted-foreground) 6%, transparent)',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'color-mix(in oklch, var(--muted-foreground) 14%, transparent)',
        color: 'var(--foreground)',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: 'color-mix(in oklch, var(--ring) 24%, transparent)',
      },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--foreground)' },
      '.cm-matchingBracket': {
        backgroundColor: 'color-mix(in oklch, var(--ring) 15%, transparent)',
        outline: '1px solid color-mix(in oklch, var(--ring) 45%, transparent)',
      },
      '.cm-selectionMatch': {
        backgroundColor: 'color-mix(in oklch, var(--warning) 22%, transparent)',
      },
      '.cm-foldGutter .cm-gutterElement': { color: 'var(--muted-foreground)' },
      '.cm-tooltip': {
        backgroundColor: 'var(--popover)',
        color: 'var(--popover-foreground)',
        border: '1px solid var(--border)',
        borderRadius: 'calc(var(--radius) * 0.8)',
        boxShadow: 'var(--shadow-float)',
      },
      '.cm-highlight-line': {
        backgroundColor: 'color-mix(in oklch, var(--warning) 24%, transparent)',
        display: 'inline',
      },
      // v9 (2026-12): 搜索面板也跟随语义 token（Ctrl+F 不再出现浏览器默认灰白条）
      '.cm-panels': {
        backgroundColor: 'var(--card)',
        color: 'var(--foreground)',
        borderColor: 'var(--border)',
      },
      '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
      '.cm-textfield': {
        backgroundColor: 'var(--background)',
        color: 'var(--foreground)',
        border: '1px solid var(--input)',
        borderRadius: '6px',
      },
      '.cm-button': {
        backgroundColor: 'var(--secondary)',
        backgroundImage: 'none',
        color: 'var(--foreground)',
        border: '1px solid var(--border)',
        borderRadius: '6px',
      },
    },
    { dark },
  );
}

const yamlEditorLightTheme = createYamlEditorTheme(false);
const yamlEditorDarkTheme = createYamlEditorTheme(true);

/**
 * v2 (2026-12-23，swarm D8 修复): 真正接入 linter，让 lintGutter 显示行内诊断。
 * 旧实现只注册了 lintGutter() 而没有 linter()，DOM 里永远没有 marker。
 * 这里复用与画布相同的 parseYamlToPipeline 校验，带行/列的错误会画红色波浪线；
 * 结构错误（无行号）仍由 Alert 呈现，不伪造位置。
 */
function yamlLintSource(view: EditorView) {
  const text = view.state.doc.toString();
  if (!text.trim()) return [];
  const parsed = parseYamlToPipeline(text);
  if (parsed.success || !parsed.error || parsed.error.line == null) return [];
  const { error } = parsed;
  const lineNumber = Math.min(Math.max(error.line, 1), view.state.doc.lines);
  const line = view.state.doc.line(lineNumber);
  if (line.length === 0) return [];
  const column = Math.max(0, Math.min((error.column ?? 1) - 1, line.length));
  const from = line.from + column;
  const to = Math.min(line.to, from + 1);
  return [
    {
      from,
      to,
      severity: 'error' as const,
      message: `${error.path ? `${error.path}: ` : ''}${error.message}`,
    },
  ];
}

/**
 * v3 (2026-12-23): 用 CodeMirror Decoration 高亮错误行，替代旧的 DOM classList 写法。
 * 为什么改：dispatch 选择/滚动会触发 CodeMirror 重绘并替换 .cm-line 元素，旧 DOM class
 * 瞬间丢失，用户看不到高亮；StateField 标记会随视图重绘稳定保留。
 */
const setErrorLineEffect = StateEffect.define<{ from: number; to: number } | null>();
const errorLineField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setErrorLineEffect)) continue;
      if (!effect.value) return Decoration.none;
      return Decoration.set([
        Decoration.mark({ class: 'cm-highlight-line' }).range(effect.value.from, effect.value.to),
      ]);
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** 滚动并临时高亮某行（供 ref.scrollToLine 与错误 Alert 的「定位」按钮共用） */
function revealEditorLine(view: EditorView, lineNumber: number) {
  const lineObj = view.state.doc.line(Math.min(Math.max(lineNumber, 1), view.state.doc.lines));
  const range =
    lineObj.to > lineObj.from ? { from: lineObj.from, to: lineObj.to } : null;
  view.dispatch({
    selection: { anchor: lineObj.from },
    effects: [
      EditorView.scrollIntoView(lineObj.from, { y: 'center' }),
      setErrorLineEffect.of(range),
    ],
  });
  if (range) {
    setTimeout(() => {
      // 编辑器可能在 2s 内被销毁（关闭面板/切换流水线），dispatch 前确认视图仍存活
      if (viewRefAlive(view)) {
        view.dispatch({ effects: setErrorLineEffect.of(null) });
      }
    }, 2000);
  }
}

/** 判断 EditorView 是否仍挂载（避免延时回调对被销毁的 view dispatch） */
function viewRefAlive(view: EditorView): boolean {
  return view.dom.isConnected;
}

/** 当前全局主题是否为暗色（next-themes 在 <html> 上维护 .dark 类） */
function isDarkDocumentTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
}

/** v8 (2026-12): YAML 语法着色 —— 只用语义 token，避免暗色模式出现深色语法色不可读 */
const yamlHighlightStyle = HighlightStyle.define([
  { tag: t.comment, color: 'var(--muted-foreground)', fontStyle: 'italic' },
  {
    tag: [t.propertyName, t.definition(t.variableName)],
    color: 'var(--link)',
    fontWeight: '500',
  },
  { tag: t.string, color: 'var(--success)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--warning)' },
  { tag: [t.keyword, t.operator], color: 'var(--info)' },
  { tag: [t.variableName, t.name], color: 'var(--foreground)' },
  { tag: [t.punctuation, t.separator, t.bracket], color: 'var(--muted-foreground)' },
]);

/** 变量悬浮所需的数据：YAML 上下文索引 + 调用方注入的项目配置 */
export interface VariableHoverData {
  index: YamlVariableIndex;
  agents?: Map<string, AgentVariableSource>;
  credentials?: Map<string, CredentialVariableSource>;
  /** 凭据不可见（非管理员）时不误报"未找到" */
  credentialsUnavailable?: boolean;
}

export interface YamlEditorProps {
  /** 初始 YAML 文本 */
  value: string;
  /** 内容变化回调（已 debounce） */
  onChange: (value: string) => void;
  /**
   * v15 (2026-12-21): 输入发生时的即时回调（未 debounce）。
   * 为什么需要：统一编辑模式的页头「保存」按钮按 dirty 禁用；若等 300ms debounce
   * 才把 dirty 传给页面，用户快速输入后立刻点保存会点到禁用按钮（丢失操作）。
   * 只用于 dirty/离开守卫，不承载文本解析（文本仍由 onChange 防抖后交给页面）。
   */
  onDirty?: () => void;
  /** YAML 校验错误（统一结构：message, line?, column?, path?） */
  error?: ValidationError | null;
  /** 编辑器高度 */
  height?: string | number;
  /** 是否只读 */
  readOnly?: boolean;
  /** 光标所在行包含 task name 时回调 */
  onCursorTaskChange?: (taskId: string | null) => void;
  /** 保存回调；参数为编辑器当前完整内容（避免父组件读取 debounce 未落定的旧值） */
  onSave?: (content?: string) => void;
  /** 是否正在保存 */
  saving?: boolean;
  /**
   * v15 (2026-12-21): 是否在编辑器工具栏渲染保存按钮（默认 true）。
   * 统一编辑模式的 YAML 工作区使用页头唯一「保存」按钮，避免同一工作区出现两个保存入口；
   * 文件模式没有页头保存按钮，仍由编辑器工具栏保存。
   */
  showSaveButton?: boolean;
  /** v3 (2026-09): ${...} 悬浮解析数据；不传则无悬浮提示 */
  variableHover?: VariableHoverData;
  /** v4 (2026-12): 当前编辑的文件相对路径，展示在工具栏标题旁（只读展示，不参与编辑） */
  fileLabel?: string;
}

/** CodeMirror YAML 编辑器组件 */
const YamlEditor = forwardRef<YamlEditorRef, YamlEditorProps>(function YamlEditor({ value, onChange, onDirty, error, height = '100%', readOnly = false, onCursorTaskChange, onSave, saving, showSaveButton = true, variableHover, fileLabel }, ref) {
  const editorRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  // 2026-12：运行中只读锁会在页面不卸载的情况下切换 readOnly，需要能动态重配 Compartment；
  // 旧实现只在创建 EditorState 时写一次，锁定/解锁不会生效。
  const readOnlyCompartmentRef = useRef<Compartment | null>(null);
  // v8 (2026-12): React 19 类型要求 useRef 必须给初值；未定时为 undefined
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // v15 (2026-12-21): 记录 debounce 窗口内尚未提交给父组件的最新值，供 flushValue 同步冲刷。
  const pendingValueRef = useRef<string | null>(null);

  onChangeRef.current = onChange;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onCursorTaskChangeRef = useRef(onCursorTaskChange);
  onCursorTaskChangeRef.current = onCursorTaskChange;
  // v15 (2026-12-21): 即时 dirty 回调走 ref，避免重建编辑器扩展
  const onDirtyRef = useRef(onDirty);
  onDirtyRef.current = onDirty;
  // v15 (2026-12-21): 外部 value 同步触发的 docChanged 不应被当成用户输入（否则重置文档会被标脏）
  const externalSyncRef = useRef(false);
  // v3 (2026-09): 悬浮扩展在挂载时创建一次，通过 ref 读取最新解析数据，
  // 避免每次 value/项目配置变化都重建 CodeMirror extension
  const variableHoverRef = useRef(variableHover);
  variableHoverRef.current = variableHover;

  /**
   * v15 (2026-12-21): 同步冲刷 debounce 并返回当前文档。
   * 为什么只在 pendingValueRef 非空时回调：编辑器值通常已通过 debounce 同步；
   * 切换工作区/点保存时若无待提交输入，不应制造一次假的 onChange 把干净草稿标脏。
   */
  const flushValue = useCallback(() => {
    const view = viewRef.current;
    if (!view) return '';
    const current = view.state.doc.toString();
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = undefined;
    }
    if (pendingValueRef.current !== null) {
      pendingValueRef.current = null;
      onChangeRef.current(current);
    }
    return current;
  }, []);

  // 暴露 scrollToLine 给父组件
  // v15 (2026-12-21): 同时暴露 flushValue，供统一编辑模式保存/切换前同步最新输入。
  useImperativeHandle(ref, () => ({
    scrollToLine(line: number) {
      const view = viewRef.current;
      if (!view) return;
      revealEditorLine(view, line);
    },
    flushValue,
  }), [flushValue]);

  // debounce 的 onChange
  const debouncedOnChange = useCallback((val: string) => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    // v15 (2026-12-21): 记录待提交值，配合 flushValue 保证保存/切换拿到最新内容。
    pendingValueRef.current = val;
    debounceTimerRef.current = setTimeout(() => {
      pendingValueRef.current = null;
      onChangeRef.current(val);
    }, 300);
  }, []);

  // v7 (2026-08): 保存前必须先冲刷 debounce。
  // 旧实现 onChange 有 300ms debounce，而 onSave 立即触发父组件的 handleSave，
  // 父组件读到的 yamlText 还是旧值 —— 「快速输入后马上 Ctrl+S/点保存」会静默
  // 丢掉最后一段输入。这里同步把当前文档交给父组件，并把内容作为参数传给 onSave。
  // v15 (2026-12-21): 仍保持“保存先同步 onChange 再回调 onSave”的 v7 契约；
  // 与 flushValue 的差别是保存不判断是否有待提交变更，总是把当前完整文档同步给父组件。
  const saveRef = useRef<() => void>(() => {});
  saveRef.current = () => {
    const view = viewRef.current;
    if (!view) return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = undefined;
    }
    pendingValueRef.current = null;
    const current = view.state.doc.toString();
    onChangeRef.current(current);
    onSaveRef.current?.(current);
  };

  useEffect(() => {
    if (!editorRef.current) return;

    const readOnlyCompartment = new Compartment();
    readOnlyCompartmentRef.current = readOnlyCompartment;
    // v8 (2026-12): darkTheme facet 切换 compartment（初始值按当前 <html> 主题）
    const themeCompartment = new Compartment();

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        if (externalSyncRef.current) {
          externalSyncRef.current = false;
        } else {
          onDirtyRef.current?.();
          debouncedOnChange(update.state.doc.toString());
        }
      }
      // 检测光标所在行是否包含 `- name: <taskId>`
      if (update.selectionSet || update.docChanged) {
        const pos = update.state.selection.main.head;
        const line = update.state.doc.lineAt(pos);
        const match = line.text.match(/-\s+name:\s+(\S+)/);
        onCursorTaskChangeRef.current?.(match ? match[1] : null);
      }
    });

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        history(),
        foldGutter(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        errorLineField,
        // v2 (2026-12-23，swarm D7): 字段名/枚举值 schema 补全（Ctrl+Space 或输入前缀触发）
        autocompletion({ override: [yamlSchemaCompletion] }),
        highlightSelectionMatches(),
        lintGutter(),
        // v2 (2026-12-23，swarm D8): 接入真实 linter，让 lintGutter 显示诊断 marker
        linter(yamlLintSource, { delay: 500 }),
        yaml(),
        // v8 (2026-12): 主题与语法着色改用语义 CSS 变量，随 light/dark 自动切换
        themeCompartment.of(
          isDarkDocumentTheme() ? yamlEditorDarkTheme : yamlEditorLightTheme,
        ),
        syntaxHighlighting(yamlHighlightStyle),
        // v3 (2026-09): ${...} 悬浮展示解析值；数据通过 ref 读取，
        // 扩展本身只创建一次，避免编辑器频繁重建
        // v2 (2026-12-23): 非变量位置悬浮 schema 字段名时展示字段说明（与补全共用文档表）
        hoverTooltip((view, pos) => {
          const line = view.state.doc.lineAt(pos);
          const data = variableHoverRef.current;
          if (data) {
            const found = findVariableAt(line.text, pos - line.from);
            if (found) {
              const info = resolveVariableInfo(found.expression, data.index, {
                lineNumber: line.number,
                agents: data.agents,
                credentials: data.credentials,
                credentialsUnavailable: data.credentialsUnavailable,
              });
              return {
                pos: line.from + found.from,
                end: line.from + found.to,
                create: () => ({ dom: buildVariableTooltipDom(info) }),
              };
            }
          }
          const field = findSchemaFieldAt(line.text, pos - line.from);
          if (field) {
            return {
              pos: line.from + field.from,
              end: line.from + field.to,
              create: () => ({ dom: buildSchemaFieldTooltipDom(field.key, field.doc) }),
            };
          }
          return null;
        }),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...closeBracketsKeymap,
          ...searchKeymap,
          indentWithTab,
          { key: 'Mod-s', run: () => { saveRef.current(); return true; } },
        ]),
        // 2026-12：除事务层 readOnly 外同时关闭 EditorView.editable，
        // 让 DOM 的 contenteditable 也变成 false，屏幕阅读器/自动化不会把它当成可输入区域。
        readOnlyCompartment.of([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
        ]),
        updateListener,
        EditorView.lineWrapping,
      ],
    });

    const view = new EditorView({
      state,
      parent: editorRef.current,
    });

    viewRef.current = view;

    // v8 (2026-12): 监听 <html> 的 class 变化，让 CodeMirror 基座组件同步浅/深主题规则
    const themeObserver = new MutationObserver(() => {
      view.dispatch({
        effects: themeCompartment.reconfigure(
          isDarkDocumentTheme() ? yamlEditorDarkTheme : yamlEditorLightTheme,
        ),
      });
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    return () => {
      // v7 (2026-08): 卸载时清掉未触发的 debounce，避免组件关闭后回调仍触发父组件 setState
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      themeObserver.disconnect();
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 运行开始/结束（或 YAML 从非法恢复合法）时动态切换编辑器只读，保留撤销历史与光标。
  useEffect(() => {
    const view = viewRef.current;
    const compartment = readOnlyCompartmentRef.current;
    if (!view || !compartment) return;
    view.dispatch({
      effects: compartment.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  // 外部 value 变化时同步到编辑器（仅当内容不同时）
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (currentDoc !== value) {
      // v15 (2026-12-21): 外部重置文档时清掉旧 debounce，避免把旧输入在重置后写回。
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = undefined;
      }
      pendingValueRef.current = null;
      externalSyncRef.current = true;
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
    }
  }, [value]);

  // 直接使用外部传入的 error，不再维护独立的 internalError（v2 移除内部无效状态）

  return (
    <div className="flex flex-col h-full">
      {/* 工具栏 —— v8 (2026-12): 改用语义 token（bg-card/border-border/text-muted-foreground）
          v4 (2026-12，第二轮视觉重设计): 去掉自创的 mono「YAML」眉题与 Ctrl+S 键帽装饰，
          只保留「YAML 编辑器」标题 + 文件名（mono，可省略）+ 保存按钮，和详情页标题区同一克制语气；
          仍保持 .flex.items-center.justify-between 结构与「不传 onSave 不渲染按钮」契约。 */}
      {/* v8 (2026-12): 工具栏回归官方 Card 内嵌工具条 —— 标准 44px 高、px-4、border-b；
          标题用 text-sm font-medium，文件路径用 mono text-xs；保存按钮保持 outline size=sm
          v12 (2026-12-18): 圆角面板内保留 48px 安静标题条（px-5 + hairline 边）；保存按钮为胶囊。 */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-transparent px-5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-[14px] font-semibold tracking-[-0.01em] text-foreground">YAML 编辑器</span>
          {fileLabel && (
            <span
              className="min-w-0 truncate font-mono text-xs text-muted-foreground"
              title={fileLabel}
            >
              {fileLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {/* v15 (2026-12-21): showSaveButton=false 时由页面统一顶栏保存，避免重复保存入口 */}
          {onSave && showSaveButton && (
            <Tooltip>
              <TooltipTrigger asChild>
                <SubmitButton
                  type="button"
                  variant="outline"
                  size="sm"
                  pending={saving}
                  onClick={() => saveRef.current()}
                >
                  {!saving && <Save data-icon="inline-start" aria-hidden="true" />}
                  保存
                </SubmitButton>
              </TooltipTrigger>
              <TooltipContent>保存 (Ctrl+S)</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      {/* 编辑器区域 */}
      <div ref={editorRef} className="flex-1 min-h-0 overflow-auto" style={{ height }} />

      {/* v1 (2026-07): issue #195 — 错误信息统一展示 message + 可选 line/column/path */}
      {error && (
        <Alert
          variant="destructive"
          className="shrink-0 rounded-none border-x-0 border-b-0 border-t-destructive/20 bg-destructive/[0.05] px-5 py-3"
        >
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>YAML 解析失败</AlertTitle>
          <AlertDescription className="font-mono text-xs leading-relaxed">
            {error.line != null && (
              <span className="mr-1.5 rounded-sm bg-destructive/10 px-1 py-px">
                {error.column != null
                  ? `行 ${error.line}:${error.column}`
                  : `行 ${error.line}`}
              </span>
            )}
            {error.path ? `${error.path}: ` : ''}
            {error.message}
            {error.line != null && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="ml-2"
                onClick={() => {
                  const view = viewRef.current;
                  if (view && error.line != null) revealEditorLine(view, error.line);
                }}
              >
                定位到第 {error.line} 行
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
});

export default YamlEditor;
