/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const arcoOverridePath = path.resolve(currentDir, '../../../packages/desktop/src/renderer/styles/arco-override.css');
const memberAvatarCssPath = path.resolve(
  currentDir,
  '../../../packages/desktop/src/renderer/pages/team/identity/MemberAvatar.module.css'
);

type ParsedRule = {
  selector: string;
  decls: Map<string, string>;
};

const normalizeSelector = (selector: string): string => selector.replace(/\s+/g, ' ').trim();

const resolveFullSelector = (rule: Rule): string => {
  let current = normalizeSelector(rule.selector);
  let parent = rule.parent;
  while (parent && parent.type === 'rule') {
    const parentSelector = normalizeSelector(parent.selector);
    current = current.includes('&') ? current.replaceAll('&', parentSelector) : `${parentSelector} ${current}`;
    parent = parent.parent;
  }
  return current;
};

const parseRules = (filePath: string): ParsedRule[] => {
  const css = fs.readFileSync(filePath, 'utf8');
  const root = parse(css);
  const rules: ParsedRule[] = [];

  root.walkRules((rule) => {
    const decls = new Map<string, string>();
    for (const node of rule.nodes) {
      if (node.type === 'decl') {
        decls.set(node.prop, node.value);
      }
    }
    if (decls.size > 0) {
      rules.push({ selector: resolveFullSelector(rule), decls });
    }
  });

  return rules;
};

describe('Arco button override CSS', () => {
  const rules = parseRules(arcoOverridePath);

  it('sets font-weight 500 globally on .arco-btn', () => {
    const buttonRule = rules.find((rule) => rule.selector === '.arco-btn');
    expect(buttonRule).toBeDefined();
    expect(buttonRule?.decls.get('font-weight')).toBe('500');
  });

  it('styles neutral .arco-btn-outline with --border-base, --text-primary, and transparent background', () => {
    const outlineRule = rules.find(
      (rule) =>
        rule.selector.includes('.arco-btn-outline') &&
        rule.selector.includes(':not(.arco-btn-disabled)') &&
        !rule.selector.includes(':hover') &&
        !rule.selector.includes(':active')
    );

    expect(outlineRule).toBeDefined();
    expect(outlineRule?.selector).toContain(':not(.arco-btn-status-danger)');
    expect(outlineRule?.selector).toContain(':not(.arco-btn-status-warning)');
    expect(outlineRule?.selector).toContain(':not(.arco-btn-status-success)');
    expect(outlineRule?.decls.get('border-color')).toBe('var(--border-base)');
    expect(outlineRule?.decls.get('color')).toBe('var(--text-primary)');
    expect(outlineRule?.decls.get('background-color')).toBe('transparent');
  });

  it('gives .arco-btn-outline a fill-token hover background while keeping --border-base', () => {
    const hoverRule = rules.find(
      (rule) => rule.selector.includes('.arco-btn-outline') && rule.selector.endsWith(':hover')
    );

    expect(hoverRule).toBeDefined();
    expect(hoverRule?.decls.get('border-color')).toBe('var(--border-base)');
    expect(hoverRule?.decls.get('color')).toBe('var(--text-primary)');
    expect(hoverRule?.decls.get('background-color')).toBe('var(--color-fill-2)');
  });

  it('keeps disabled .arco-btn-outline muted and removes the old --bg-6 grey override', () => {
    const disabledRule = rules.find(
      (rule) =>
        rule.selector.includes('.arco-btn-outline') &&
        rule.selector.endsWith('.arco-btn-disabled') &&
        !rule.selector.includes(':not(.arco-btn-disabled)')
    );

    expect(disabledRule).toBeDefined();
    expect(disabledRule?.decls.get('border-color')).toBe('var(--border-base)');
    expect(disabledRule?.decls.get('color')).toBe('var(--text-disabled)');
    expect(disabledRule?.decls.get('background-color')).toBe('transparent');

    const outlineRules = rules.filter((rule) => rule.selector.includes('.arco-btn-outline'));
    for (const rule of outlineRules) {
      for (const value of rule.decls.values()) {
        expect(value).not.toContain('--bg-6');
      }
    }
  });
});

describe('MemberAvatar tint CSS', () => {
  const rules = parseRules(memberAvatarCssPath);

  it('uses 14% member-color mix in light mode and 22% in dark mode', () => {
    const lightTint = rules.find((rule) => rule.selector === '.tinted');
    const darkTint = rules.find(
      (rule) =>
        rule.selector.includes("[data-theme='dark']") &&
        rule.selector.includes("body[arco-theme='dark']") &&
        rule.selector.includes('.tinted')
    );

    expect(lightTint).toBeDefined();
    expect(lightTint?.decls.get('color')).toBe('var(--member-avatar-color)');
    expect(lightTint?.decls.get('background-color')).toBe(
      'color-mix(in srgb, var(--member-avatar-color) 14%, transparent)'
    );

    expect(darkTint).toBeDefined();
    expect(darkTint?.decls.get('background-color')).toBe(
      'color-mix(in srgb, var(--member-avatar-color) 22%, transparent)'
    );
  });
});
