import { useEffect, useRef } from 'react';
import { Compartment, EditorState } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  HighlightStyle,
  StreamLanguage,
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
  type StringStream,
} from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import { cn } from '@/lib/utils';

/**
 * 轻量代码编辑器（2026-12-23，用户要求 CMD/STEPS 用代码编辑器看语法问题）
 *
 * 为什么用 CodeMirror 而不是 Textarea：命令与步骤脚本需要行号、语法着色、括号匹配、
 * 多行缩进与搜索；这些能力在原生 textarea 中缺失，用户很难发现引号未闭合、
 * 多行拼接等问题。这里只实现 shell 需要的子集，不引入新的依赖。
 * 为什么用 StreamLanguage 自写 shell tokenizer：项目已有 @codemirror/language，
 * 未安装 shell 语言包；自写轻量 tokenizer 足以区分注释/字符串/变量/关键字/操作符。
 */

const SHELL_KEYWORDS = new Set([
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'for',
  'in',
  'do',
  'done',
  'while',
  'until',
  'case',
  'esac',
  'function',
  'return',
  'exit',
  'export',
  'local',
  'readonly',
  'unset',
  'set',
  'shift',
  'break',
  'continue',
  'source',
  'alias',
]);

const SHELL_BUILTINS = new Set([
  'echo',
  'printf',
  'cd',
  'pwd',
  'ls',
  'cat',
  'grep',
  'sed',
  'awk',
  'find',
  'mkdir',
  'rm',
  'cp',
  'mv',
  'chmod',
  'chown',
  'touch',
  'test',
  'true',
  'false',
  'command',
  'env',
  'exec',
  'eval',
  'read',
  'sleep',
  'tar',
  'curl',
  'wget',
]);

/** 最小 shell 词法着色：只做高亮，不承担执行期语法判断（避免误报阻塞保存） */
function tokenizeShell(stream: StringStream): string | null {
  if (stream.eatSpace()) return null;
  const ch = stream.peek();

  if (ch === '#') {
    // shell 中 # 仅在行首或空白后开始注释；foo#bar 是普通单词片段
    const prev = stream.string.charAt(stream.pos - 1);
    if (stream.sol() || /\s/.test(prev)) {
      stream.skipToEnd();
      return 'comment';
    }
  }

  if (ch === '"' || ch === "'" || ch === '`') {
    const quote = ch;
    stream.next();
    while (!stream.eol()) {
      const current = stream.next();
      if (current === '\\' && quote !== "'") {
        if (!stream.eol()) stream.next();
        continue;
      }
      if (current === quote) break;
    }
    return 'string';
  }

  if (ch === '$') {
    stream.next();
    if (stream.peek() === '{') {
      while (!stream.eol()) {
        if (stream.next() === '}') break;
      }
    } else if (stream.peek() === '(') {
      stream.next();
    } else {
      stream.eatWhile(/[A-Za-z0-9_]/);
    }
    return 'variable-2';
  }

  if (ch && /[0-9]/.test(ch)) {
    stream.eatWhile(/[0-9A-Za-z_.]/);
    return 'number';
  }

  if (ch && '&|<>;='.includes(ch)) {
    stream.next();
    if (stream.peek() === ch && (ch === '&' || ch === '|' || ch === '>' || ch === '<')) {
      stream.next();
    }
    return 'operator';
  }

  if (ch && '()[]{}'.includes(ch)) {
    stream.next();
    return 'bracket';
  }

  if (ch === '-') {
    stream.eatWhile(/\S/);
    return 'attribute';
  }

  stream.eatWhile(/[^\s&|<>;=()[\]{}'"]/);
  const word = stream.current();
  if (SHELL_KEYWORDS.has(word)) return 'keyword';
  if (SHELL_BUILTINS.has(word)) return 'builtin';
  return null;
}

const shellLanguage = StreamLanguage.define({ token: tokenizeShell });

const shellHighlightStyle = HighlightStyle.define([
  { tag: t.comment, color: 'var(--muted-foreground)', fontStyle: 'italic' },
  { tag: t.string, color: 'var(--success)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--warning)' },
  { tag: [t.keyword, t.operator], color: 'var(--info)' },
  { tag: t.special(t.variableName), color: 'var(--link)' },
  { tag: t.attributeName, color: 'var(--muted-foreground)' },
  { tag: [t.punctuation, t.bracket], color: 'var(--muted-foreground)' },
  { tag: t.variableName, color: 'var(--foreground)' },
]);

/** 与全站语义 token 对齐的编辑器主题；颜色随 <html>.dark 自动切换 */
function createEditorTheme(dark: boolean) {
  return EditorView.theme(
    {
      '&': {
        backgroundColor: 'var(--card)',
        color: 'var(--foreground)',
      },
      '.cm-scroller': {
        fontFamily: 'var(--font-mono)',
        lineHeight: '1.55',
      },
      '.cm-content': {
        fontFamily: 'var(--font-mono)',
        fontSize: '12px',
        caretColor: 'var(--primary)',
        padding: '6px 0',
      },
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
      '&.cm-focused': { outline: 'none' },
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
    },
    { dark },
  );
}

const lightTheme = createEditorTheme(false);
const darkTheme = createEditorTheme(true);

function isDarkDocumentTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
}

export interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  id?: string;
  readOnly?: boolean;
  invalid?: boolean;
  describedBy?: string;
  className?: string;
}

/**
 * 受控 CodeMirror 编辑器。
 * 为什么用 ref 保存 onChange：CodeMirror 的扩展只在挂载时创建一次，
 * 回调变化不应重建编辑器；外部 value 同步用 externalSyncRef 防止把重置当成用户输入。
 */
export default function CodeEditor({
  value,
  onChange,
  ariaLabel,
  id,
  readOnly = false,
  invalid = false,
  describedBy,
  className,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const externalSyncRef = useRef(false);
  const attrCompartmentRef = useRef<Compartment | null>(null);
  const readOnlyCompartmentRef = useRef<Compartment | null>(null);

  useEffect(() => {
    if (!hostRef.current) return;

    const readOnlyCompartment = new Compartment();
    const attrCompartment = new Compartment();
    const themeCompartment = new Compartment();
    readOnlyCompartmentRef.current = readOnlyCompartment;
    attrCompartmentRef.current = attrCompartment;

    const contentAttrs: Record<string, string> = {
      role: 'textbox',
      'aria-label': ariaLabel,
      'aria-multiline': 'true',
    };
    if (id) contentAttrs.id = id;
    if (invalid) contentAttrs['aria-invalid'] = 'true';
    if (describedBy) contentAttrs['aria-describedby'] = describedBy;

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        history(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        shellLanguage,
        themeCompartment.of(isDarkDocumentTheme() ? darkTheme : lightTheme),
        syntaxHighlighting(shellHighlightStyle),
        keymap.of([...defaultKeymap, ...historyKeymap, ...closeBracketsKeymap, indentWithTab]),
        readOnlyCompartment.of(EditorState.readOnly.of(readOnly)),
        attrCompartment.of(EditorView.contentAttributes.of(contentAttrs)),
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          if (externalSyncRef.current) {
            externalSyncRef.current = false;
            return;
          }
          onChangeRef.current(update.state.doc.toString());
        }),
      ],
    });

    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;

    const themeObserver = new MutationObserver(() => {
      view.dispatch({
        effects: themeCompartment.reconfigure(isDarkDocumentTheme() ? darkTheme : lightTheme),
      });
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    return () => {
      themeObserver.disconnect();
      view.destroy();
      viewRef.current = null;
    };
    // 仅挂载时创建一次编辑器，后续 prop 变化通过 Compartment/effect 同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    externalSyncRef.current = true;
    view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = readOnlyCompartmentRef.current;
    if (!view || !compartment) return;
    view.dispatch({
      effects: compartment.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = attrCompartmentRef.current;
    if (!view || !compartment) return;
    const attrs: Record<string, string> = {
      role: 'textbox',
      'aria-label': ariaLabel,
      'aria-multiline': 'true',
    };
    if (id) attrs.id = id;
    if (invalid) attrs['aria-invalid'] = 'true';
    if (describedBy) attrs['aria-describedby'] = describedBy;
    view.dispatch({
      effects: compartment.reconfigure(EditorView.contentAttributes.of(attrs)),
    });
  }, [ariaLabel, id, invalid, describedBy]);

  return (
    <div
      ref={hostRef}
      className={cn(
        'code-editor overflow-hidden rounded-lg border bg-card focus-within:ring-2 focus-within:ring-ring/30',
        invalid ? 'border-destructive' : 'border-input',
        className,
      )}
    />
  );
}
