/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { buildHunkPatch, buildSplitDiffRows, parseUnifiedDiff } from '@/common/git/hunkPatch';

const SAMPLE_MULTI_HUNK = [
  'diff --git a/src/app.ts b/src/app.ts',
  'index 1111111..2222222 100644',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1,4 +1,5 @@ function init() {',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 20;',
  '+const c = 30;',
  ' const d = 4;',
  '@@ -20,3 +21,2 @@ function done() {',
  ' return a;',
  '-// obsolete',
  ' }',
  '',
].join('\n');

describe('hunkPatch', () => {
  it('parses multi-hunk unified diffs with accurate old/new line numbers', () => {
    const parsed = parseUnifiedDiff(SAMPLE_MULTI_HUNK);
    expect(parsed.oldPath).toBe('src/app.ts');
    expect(parsed.newPath).toBe('src/app.ts');
    expect(parsed.isNew).toBe(false);
    expect(parsed.isDeleted).toBe(false);
    expect(parsed.isBinary).toBe(false);
    expect(parsed.hunks).toHaveLength(2);

    const [h1, h2] = parsed.hunks;
    expect(h1.oldStart).toBe(1);
    expect(h1.oldCount).toBe(4);
    expect(h1.newStart).toBe(1);
    expect(h1.newCount).toBe(5);
    expect(h1.sectionHeading).toBe('function init() {');
    expect(h1.lines.map((l) => [l.kind, l.oldLine, l.newLine])).toEqual([
      ['context', 1, 1],
      ['delete', 2, null],
      ['add', null, 2],
      ['add', null, 3],
      ['context', 3, 4],
    ]);

    expect(h2.oldStart).toBe(20);
    expect(h2.newStart).toBe(21);
    expect(h2.lines).toHaveLength(3);
  });

  it('preserves CRLF and no-newline-at-EOF markers when building a single-hunk patch', () => {
    const crlfPatch = [
      'diff --git a/win.txt b/win.txt',
      '--- a/win.txt',
      '+++ b/win.txt',
      '@@ -1,2 +1,2 @@',
      ' line1\r',
      '-old\r',
      '+new\r',
      '\\ No newline at end of file',
      '',
    ].join('\n');

    const parsed = parseUnifiedDiff(crlfPatch);
    expect(parsed.hunks).toHaveLength(1);
    expect(parsed.hunks[0].lines[3]).toMatchObject({ kind: 'meta', content: '\\ No newline at end of file' });

    const singlePatch = buildHunkPatch('win.txt', parsed.hunks[0]);
    expect(singlePatch).toContain('--- a/win.txt\n+++ b/win.txt\n@@ -1,2 +1,2 @@\n');
    expect(singlePatch).toContain('-old\r\n+new\r\n\\ No newline at end of file\n');
  });

  it('handles empty, new, deleted, and binary diffs cleanly', () => {
    expect(parseUnifiedDiff('')).toEqual({
      headers: [],
      isNew: false,
      isDeleted: false,
      isBinary: false,
      hunks: [],
    });

    const binary = parseUnifiedDiff('diff --git a/a.png b/a.png\nBinary files a/a.png and b/a.png differ\n');
    expect(binary.isBinary).toBe(true);
    expect(binary.hunks).toHaveLength(0);

    const added = parseUnifiedDiff(
      'diff --git a/new.ts b/new.ts\nnew file mode 100644\n--- /dev/null\n+++ b/new.ts\n@@ -0,0 +1,1 @@\n+hi\n'
    );
    expect(added.isNew).toBe(true);
    const addPatch = buildHunkPatch('new.ts', added.hunks[0], { isNew: true });
    expect(addPatch).toContain('--- /dev/null\n+++ b/new.ts\n');
  });

  it('rejects invalid paths or empty hunks in buildHunkPatch', () => {
    const emptyHunk = {
      index: 0,
      header: '@@ -1,0 +1,0 @@',
      oldStart: 1,
      oldCount: 0,
      newStart: 1,
      newCount: 0,
      sectionHeading: '',
      lines: [],
    };
    expect(() => buildHunkPatch('a.ts', emptyHunk)).toThrow('empty hunk');

    const parsed = parseUnifiedDiff(SAMPLE_MULTI_HUNK);
    expect(() => buildHunkPatch('', parsed.hunks[0])).toThrow('Invalid file path');
    expect(() => buildHunkPatch('a\nb.ts', parsed.hunks[0])).toThrow('Invalid file path');
  });

  it('aligns delete/add blocks side-by-side with null padding for unbalanced edits', () => {
    const parsed = parseUnifiedDiff(SAMPLE_MULTI_HUNK);
    const rows = buildSplitDiffRows(parsed.hunks[0]);
    expect(rows).toHaveLength(4);
    expect(rows[0].left?.kind).toBe('context');
    expect(rows[0].right?.kind).toBe('context');
    expect(rows[1].left?.content).toBe('const b = 2;');
    expect(rows[1].right?.content).toBe('const b = 20;');
    expect(rows[2].left).toBeNull();
    expect(rows[2].right?.content).toBe('const c = 30;');
    expect(rows[3].left?.kind).toBe('context');
  });
});
