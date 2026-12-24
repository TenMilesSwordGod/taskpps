import { describe, it, expect } from 'vitest';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';
import {
  YAML_FIELD_DOCS,
  buildSchemaFieldTooltipDom,
  findSchemaFieldAt,
  yamlSchemaCompletion,
} from '../yamlSchema';

describe('yamlSchema 字段提示', () => {
  it('字段键悬浮命中并返回说明', () => {
    const found = findSchemaFieldAt('        depends_on:', 12);
    expect(found?.key).toBe('depends_on');
    expect(found?.doc.info).toContain('依赖');
  });

  it('普通值文本不误判为字段键', () => {
    expect(findSchemaFieldAt('        command: echo hello', 20)).toBeNull();
  });

  it('行首输入前缀时给出字段补全', () => {
    const state = EditorState.create({ doc: '        dep' });
    const context = new CompletionContext(state, state.doc.length, false);
    const result = yamlSchemaCompletion(context);
    expect(result).not.toBeNull();
    const labels = result!.options.map((o) => (typeof o === 'object' ? o.label : o));
    expect(labels).toContain('depends_on');
    expect(result!.from).toBe(8);
  });

  it('枚举字段值位置给出取值候选', () => {
    const state = EditorState.create({ doc: '    on_failure: ' });
    const context = new CompletionContext(state, state.doc.length, true);
    const result = yamlSchemaCompletion(context);
    expect(result).not.toBeNull();
    const labels = result!.options.map((o) => (typeof o === 'object' ? o.label : o));
    expect(labels).toEqual(['fail', 'continue']);
  });

  it('工具提示 DOM 使用语义变量并含字段说明', () => {
    const dom = buildSchemaFieldTooltipDom('timeout', YAML_FIELD_DOCS.timeout);
    expect(dom.getAttribute('data-testid')).toBe('yaml-schema-tooltip');
    expect(dom.textContent).toContain('timeout: integer');
    expect(dom.style.cssText).toContain('var(--popover)');
  });
});
