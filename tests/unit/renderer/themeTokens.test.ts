/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'postcss';
import { describe, expect, it } from 'vitest';
import { isThemeTokenKey, THEME_TOKENS } from '@/common/theme/tokenContract';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const defaultSchemePath = path.resolve(
  currentDir,
  '../../../packages/desktop/src/renderer/styles/themes/default-color-scheme.css'
);

type ModeTokens = {
  light: Map<string, string>;
  dark: Map<string, string>;
};

const readDefaultColorSchemeTokens = (): ModeTokens => {
  const css = fs.readFileSync(defaultSchemePath, 'utf8');
  const root = parse(css);
  const light = new Map<string, string>();
  const dark = new Map<string, string>();

  root.walkRules((rule) => {
    const normalizedSelector = rule.selector.replace(/\s+/g, ' ').trim();
    if (normalizedSelector.includes("[data-theme='dark']")) {
      rule.walkDecls((decl) => {
        if (decl.prop.startsWith('--')) {
          dark.set(decl.prop, decl.value);
        }
      });
    } else if (normalizedSelector.includes(':root')) {
      rule.walkDecls((decl) => {
        if (decl.prop.startsWith('--')) {
          light.set(decl.prop, decl.value);
        }
      });
    }
  });

  return { light, dark };
};

describe('default-color-scheme theme tokens', () => {
  const { light, dark } = readDefaultColorSchemeTokens();
  const shadowTokens = ['--shadow-popup', '--shadow-modal'] as const;

  it('defines --shadow-popup and --shadow-modal in both light and dark mode blocks', () => {
    for (const token of shadowTokens) {
      expect(light.get(token)).toBeTruthy();
      expect(dark.get(token)).toBeTruthy();
    }
  });

  it('registers --shadow-popup and --shadow-modal in tokenContract as appearance-scoped special tokens', () => {
    for (const token of shadowTokens) {
      expect(isThemeTokenKey(token)).toBe(true);
      const entry = THEME_TOKENS.find((item) => item.key === token);
      expect(entry).toBeDefined();
      expect(entry?.group).toBe('special');
      expect(entry?.scope).toBe('appearance-scoped');
      expect(entry?.description.length).toBeGreaterThan(0);
    }
  });

  it('defines every tokenContract key in both light and dark mode blocks', () => {
    for (const { key } of THEME_TOKENS) {
      expect(light.has(key), `missing ${key} in light mode`).toBe(true);
      expect(dark.has(key), `missing ${key} in dark mode`).toBe(true);
    }
  });
});
