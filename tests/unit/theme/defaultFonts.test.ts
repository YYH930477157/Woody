/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'postcss';
import { describe, expect, it } from 'vitest';

const STYLES_DIR = new URL('../../../packages/desktop/src/renderer/styles/', import.meta.url);

const readStylesheet = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, STYLES_DIR)), 'utf-8');

/** Extract the comma-separated fallback items from `var(--custom-prop, fallback...)`. */
const extractVarFallbacks = (value: string, expectedVar: string): string[] => {
  const match = value.match(/^var\(\s*(--[\w-]+)\s*,([\s\S]+)\)$/);
  if (!match) {
    throw new Error(`Expected var(${expectedVar}, ...) declaration, got: ${value}`);
  }
  expect(match[1]).toBe(expectedVar);
  const fallbacks = match[2].split(',').map((item) => item.trim());
  return fallbacks.filter(Boolean);
};

/** Collect all declarations for a given normalized selector in a parsed stylesheet. */
const findRuleDecls = (css: string, normalizedSelector: string): Map<string, string> => {
  const decls = new Map<string, string>();
  parse(css).walkRules((rule) => {
    if (rule.selector.replace(/\s+/g, ' ').trim() === normalizedSelector) {
      rule.walkDecls((decl) => {
        decls.set(decl.prop, decl.value);
      });
    }
  });
  return decls;
};

describe('default bundled fonts', () => {
  const arcoOverrideCss = readStylesheet('arco-override.css');
  const themesIndexCss = readStylesheet('themes/index.css');
  const markdownCss = readStylesheet('markdown.css');

  it('imports both bundled Geist variable font stylesheets once before any CSS rule', () => {
    const root = parse(arcoOverrideCss);
    const firstRuleIndex = root.nodes.findIndex((node) => node.type === 'rule');
    expect(firstRuleIndex).toBeGreaterThan(-1);

    const imports: { index: number; target: string }[] = [];
    root.nodes.forEach((node, index) => {
      if (node.type === 'atrule' && node.name === 'import') {
        imports.push({ index, target: node.params.replace(/^['"]|['"]$/g, '') });
      }
    });

    const geistImport = imports.find((item) => item.target === '@fontsource-variable/geist');
    const geistMonoImport = imports.find((item) => item.target === '@fontsource-variable/geist-mono');
    expect(geistImport).toBeDefined();
    expect(geistMonoImport).toBeDefined();
    expect(geistImport?.index).toBeLessThan(firstRuleIndex);
    expect(geistMonoImport?.index).toBeLessThan(firstRuleIndex);

    // Other global stylesheets should not duplicate the fontsource imports.
    expect(themesIndexCss).not.toContain('@fontsource-variable/geist');
    expect(markdownCss).not.toContain('@fontsource-variable/geist');
  });

  it('sets Geist Variable first in the html/body fallback stack while preserving CJK fallbacks', () => {
    const decls = findRuleDecls(arcoOverrideCss, 'html, body');
    const fontFamily = decls.get('font-family');
    expect(fontFamily).toBeDefined();

    const fallbacks = extractVarFallbacks(fontFamily ?? '', '--app-font-family');
    expect(fallbacks[0]).toBe("'Geist Variable'");
    expect(fallbacks).toContain("'PingFang SC'");
    expect(fallbacks).toContain("'Microsoft YaHei UI'");
    expect(fallbacks).toContain("'Microsoft YaHei'");
    expect(fallbacks.indexOf("'Microsoft YaHei UI'")).toBe(fallbacks.indexOf("'Microsoft YaHei'") - 1);

    expect(decls.get('-webkit-font-smoothing')).toBe('antialiased');
    expect(decls.get('-moz-osx-font-smoothing')).toBe('grayscale');
  });

  it('sets Geist Mono Variable first in the --font-mono fallback stack', () => {
    const decls = findRuleDecls(arcoOverrideCss, ':root');
    const fontMono = decls.get('--font-mono');
    expect(fontMono).toBeDefined();

    const fallbacks = extractVarFallbacks(fontMono ?? '', '--code-font-family');
    expect(fallbacks[0]).toBe("'Geist Mono Variable'");
  });

  it('routes markdown code and kbd elements through --font-mono', () => {
    const monoDecls: string[] = [];
    parse(markdownCss).walkRules((rule) => {
      if (rule.selector === '.aionui-markdown') return;
      rule.walkDecls('font-family', (decl) => {
        monoDecls.push(decl.value);
      });
    });

    expect(monoDecls.length).toBeGreaterThanOrEqual(3);
    for (const value of monoDecls) {
      expect(value).toBe('var(--font-mono)');
    }
  });
});
