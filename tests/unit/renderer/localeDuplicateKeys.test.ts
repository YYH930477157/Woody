/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES = path.resolve(__dirname, '../../../packages/desktop/src/renderer/services/i18n/locales');

/**
 * Keys that appear twice in one JSON object. JSON.parse keeps only the last one, so a
 * merge that adds a key under an existing name silently replaces the other text.
 */
function duplicateKeys(text: string): string[] {
  const duplicates: string[] = [];
  const stack: Array<{ keys: Set<string>; expectKey: boolean } | null> = [];
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      let end = index + 1;
      while (text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      const value = text.slice(index + 1, end);
      const top = stack[stack.length - 1];
      if (top?.expectKey) {
        if (top.keys.has(value)) duplicates.push(value);
        top.keys.add(value);
        top.expectKey = false;
      }
      index = end;
    } else if (char === '{') {
      stack.push({ keys: new Set(), expectKey: true });
    } else if (char === '[') {
      stack.push(null);
    } else if (char === '}' || char === ']') {
      stack.pop();
    } else if (char === ',') {
      const top = stack[stack.length - 1];
      if (top) top.expectKey = true;
    }
  }
  return duplicates;
}

describe('locale files', () => {
  it('finds a duplicate key in the scanner itself', () => {
    expect(duplicateKeys('{"a": "1", "b": {"a": "2"}, "a": "3"}')).toEqual(['a']);
    expect(duplicateKeys('{"a": "x, \\"a\\"", "list": ["a", "a"]}')).toEqual([]);
  });

  for (const language of readdirSync(LOCALES)) {
    const dir = path.join(LOCALES, language);
    if (!readdirSync(dir).some((file) => file.endsWith('.json'))) continue;
    it(`has no duplicate keys in ${language}`, () => {
      const found = readdirSync(dir)
        .filter((file) => file.endsWith('.json'))
        .flatMap((file) => duplicateKeys(readFileSync(path.join(dir, file), 'utf8')).map((key) => `${file}: ${key}`));
      expect(found).toEqual([]);
    });
  }
});
