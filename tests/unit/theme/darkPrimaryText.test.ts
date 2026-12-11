import fs from 'node:fs';
import path from 'node:path';
import type { Rule } from 'postcss';
import { parse } from 'postcss';
import { describe, expect, it } from 'vitest';

const arcoOverridePath = path.resolve(process.cwd(), 'packages/desktop/src/renderer/styles/arco-override.css');
const guidStylesPath = path.resolve(process.cwd(), 'packages/desktop/src/renderer/pages/guid/index.module.css');

type DeclInfo = {
  value: string;
  important: boolean;
};

type ResolvedRule = {
  selector: string;
  decls: Map<string, DeclInfo>;
};

function normalizeSelector(selector: string): string {
  return selector.replace(/\s+/g, ' ').trim();
}

function resolveFullSelector(rule: Rule): string {
  const parts: string[] = [];
  let current: Rule['parent'] | Rule = rule;
  while (current && current.type === 'rule') {
    parts.unshift(normalizeSelector(current.selector));
    current = current.parent;
  }
  return parts.reduce((acc, part) => {
    if (!acc) return part;
    return part.includes('&') ? part.replace(/&/g, acc) : `${acc} ${part}`;
  }, '');
}

function directDecls(rule: Rule): Map<string, DeclInfo> {
  const decls = new Map<string, DeclInfo>();
  for (const node of rule.nodes) {
    if (node.type === 'decl') {
      decls.set(node.prop, { value: node.value.trim(), important: Boolean(node.important) });
    }
  }
  return decls;
}

function collectScopeDecls(css: string, targetSelector: string): Map<string, DeclInfo> {
  const root = parse(css);
  const collected = new Map<string, DeclInfo>();
  root.walkRules((rule) => {
    if (rule.selectors.some((sel) => normalizeSelector(sel) === targetSelector)) {
      for (const [prop, info] of directDecls(rule)) {
        collected.set(prop, info);
      }
    }
  });
  return collected;
}

function collectResolvedRules(css: string): ResolvedRule[] {
  const root = parse(css);
  const rules: ResolvedRule[] = [];
  root.walkRules((rule) => {
    const decls = directDecls(rule);
    if (decls.size > 0) {
      rules.push({ selector: resolveFullSelector(rule), decls });
    }
  });
  return rules;
}

function findRule(rules: ResolvedRule[], selector: string): ResolvedRule | undefined {
  return rules.find((rule) => rule.selector === selector);
}

function bgAndBorder(rule: ResolvedRule | undefined): [string | undefined, string | undefined] {
  return [rule?.decls.get('background-color')?.value, rule?.decls.get('border-color')?.value];
}

const isPseudoState = (sel: string): boolean => sel.endsWith(':hover') || sel.endsWith(':active');

describe('dark mode Arco primary color overrides', () => {
  const arcoCss = fs.readFileSync(arcoOverridePath, 'utf8');
  const darkBodyDecls = collectScopeDecls(arcoCss, "body[arco-theme='dark']");
  const lightBodyDecls = collectScopeDecls(arcoCss, 'body');
  const resolvedRules = collectResolvedRules(arcoCss);
  const darkPrimaryPrefix = "body[arco-theme='dark'] .arco-btn-primary";
  const darkPrimaryRules = resolvedRules.filter((rule) => rule.selector.startsWith(darkPrimaryPrefix));

  it('overrides --arcoblue-5/6/7 with !important in dark mode for readable text contrast', () => {
    expect(darkBodyDecls.get('--arcoblue-5')).toEqual({ value: '160, 170, 186', important: true });
    expect(darkBodyDecls.get('--arcoblue-6')).toEqual({ value: '135, 146, 164', important: true });
    expect(darkBodyDecls.get('--arcoblue-7')).toEqual({ value: '110, 121, 140', important: true });
  });

  it('leaves --arcoblue-1 through -4 and light-mode body tokens untouched', () => {
    for (const step of [1, 2, 3, 4]) {
      expect(darkBodyDecls.has(`--arcoblue-${step}`)).toBe(false);
    }
    for (const step of [5, 6, 7]) {
      expect(lightBodyDecls.has(`--arcoblue-${step}`)).toBe(false);
    }
  });

  it('pins dark primary button default, hover, and active background and border to slate', () => {
    const defaultRule = darkPrimaryRules.find((rule) => !isPseudoState(rule.selector));
    const hoverRule = darkPrimaryRules.find((rule) => rule.selector.endsWith(':hover'));
    const activeRule = darkPrimaryRules.find((rule) => rule.selector.endsWith(':active'));

    expect(bgAndBorder(defaultRule)).toEqual(['rgb(78, 89, 105)', 'rgb(78, 89, 105)']);
    expect(bgAndBorder(hoverRule)).toEqual(['rgb(96, 108, 125)', 'rgb(96, 108, 125)']);
    expect(bgAndBorder(activeRule)).toEqual(['rgb(64, 73, 87)', 'rgb(64, 73, 87)']);
  });

  it('excludes disabled, loading hover/active, and status buttons while preserving the disabled rule', () => {
    expect(darkPrimaryRules).toHaveLength(3);

    for (const rule of darkPrimaryRules) {
      expect(rule.selector).toContain(':not(.arco-btn-disabled)');
      expect(rule.selector).toContain(':not(.arco-btn-status-danger)');
      expect(rule.selector).toContain(':not(.arco-btn-status-warning)');
      expect(rule.selector).toContain(':not(.arco-btn-status-success)');
      if (rule.selector.endsWith(':hover') || rule.selector.endsWith(':active')) {
        expect(rule.selector).toContain(':not(.arco-btn-loading)');
      }
    }

    const disabledRule = findRule(resolvedRules, '.arco-btn-primary.arco-btn-disabled');
    expect(disabledRule?.decls.get('background-color')).toEqual({ value: 'var(--aou-2)', important: true });
    expect(disabledRule?.decls.get('border-color')).toEqual({ value: 'var(--aou-2)', important: true });
  });
});

describe('guid dark-mode theme token usage', () => {
  const guidCss = fs.readFileSync(guidStylesPath, 'utf8');
  const guidRules = collectResolvedRules(guidCss);

  it('removes hardcoded dark literal colors #262626, #3a3a3a, and #b4b5bc', () => {
    expect(guidCss).not.toMatch(/#262626/i);
    expect(guidCss).not.toMatch(/#3a3a3a/i);
    expect(guidCss).not.toMatch(/#b4b5bc/i);
  });

  it('maps dark guid card backgrounds and borders to theme tokens', () => {
    const inputInnerDark = findRule(guidRules, ":global([data-theme='dark']) .guidInputInner");
    const assistantCardDark = findRule(guidRules, ":global([data-theme='dark']) .assistantCard");

    expect(inputInnerDark?.decls.get('background')?.value).toBe('var(--dialog-fill-0)');
    expect(inputInnerDark?.decls.get('border-color')?.value).toBe('var(--border-base)');
    expect(assistantCardDark?.decls.get('background')?.value).toBe('var(--bg-2)');
  });

  it('maps guid placeholder text to the placeholder grey --color-text-3 while preserving !important on textarea', () => {
    const placeholder = findRule(guidRules, '.lightPlaceholder::placeholder');
    const textareaPlaceholder = findRule(guidRules, '.lightPlaceholder :global(textarea::placeholder)');

    expect(placeholder?.decls.get('color')?.value).toBe('var(--color-text-3)');
    expect(textareaPlaceholder?.decls.get('color')).toEqual({ value: 'var(--color-text-3)', important: true });
  });
});

describe('selected tab and radio text', () => {
  it('uses the primary text color instead of the accent for active tabs and checked radio buttons', () => {
    const css = fs.readFileSync(
      path.resolve(process.cwd(), 'packages/desktop/src/renderer/styles/arco-override.css'),
      'utf8'
    );
    const rule = css.slice(css.indexOf('.arco-tabs-header-title-active:not(.arco-tabs-header-title-disabled),'));
    expect(rule).toContain('.arco-radio-button.arco-radio-checked:not(.arco-radio-disabled) {');
    expect(rule.slice(0, rule.indexOf('}'))).toContain('color: var(--text-primary);');
  });
});
