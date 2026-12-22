/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  buildChunkRollbackContent,
  buildOverviewMarkers,
  buildVisibleDiffRows,
  computeFullFileDiff,
  computeIntralineSpans,
  resolvePartialCommitContent,
} from '@/renderer/pages/gitDiff/components/DiffCanvas/diffModel';
import {
  detectSyntaxLanguage,
  tokenizeSyntaxLine,
} from '@/renderer/pages/gitDiff/components/DiffCanvas/syntaxHighlight';
import {
  buildCompactChangesTree,
  mergeDirectWorkingChanges,
} from '@/renderer/pages/gitDiff/components/ChangesTree/treeModel';
import type { GitWorkingFile } from '@/common/types/sourceControl/workingTreeTypes';

describe('computeIntralineSpans & computeFullFileDiff', () => {
  it('identifies changed word tokens inside modified lines', () => {
    const { oldSpans, newSpans } = computeIntralineSpans('const timeout = 100;', 'const timeout = 250;');
    expect(oldSpans).toEqual([{ start: 16, end: 19 }]);
    expect(newSpans).toEqual([{ start: 16, end: 19 }]);
  });

  it('returns empty spans when lines are identical or completely unrelated', () => {
    expect(computeIntralineSpans('same', 'same')).toEqual({ oldSpans: [], newSpans: [] });
    expect(computeIntralineSpans('alpha', '99999')).toEqual({ oldSpans: [], newSpans: [] });
  });

  it('ignores pure whitespace edits when ignoreWhitespace is enabled', () => {
    const oldText = 'function run() {\n  return 1;\n}\n';
    const newText = 'function run() {\n    return   1;\n}\n';
    expect(computeFullFileDiff(oldText, newText, { ignoreWhitespace: false }).chunks).toHaveLength(1);
    expect(computeFullFileDiff(oldText, newText, { ignoreWhitespace: true }).chunks).toHaveLength(0);
  });
});

describe('buildVisibleDiffRows & buildOverviewMarkers', () => {
  const makeLargeFile = () => {
    const oldLines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    const newLines = [...oldLines];
    newLines[2] = 'line 3 modified';
    newLines[27] = 'line 28 modified';
    return computeFullFileDiff(`${oldLines.join('\n')}\n`, `${newLines.join('\n')}\n`);
  };

  it('folds long unchanged gaps into folded rows and unfolds an individual gap when requested', () => {
    const doc = makeLargeFile();
    const collapsed = buildVisibleDiffRows({
      doc,
      layout: 'split',
      collapseUnchanged: true,
      contextLines: 2,
      expandedGaps: new Set(),
      showChunkHeaders: true,
      canRollbackChunks: true,
    });

    const foldedRows = collapsed.rows.filter((r) => r.kind === 'folded');
    expect(foldedRows.length).toBeGreaterThanOrEqual(1);
    expect(foldedRows[0]?.kind === 'folded' && foldedRows[0].hiddenCount).toBe(20);

    const unfoldedOne = buildVisibleDiffRows({
      doc,
      layout: 'split',
      collapseUnchanged: true,
      contextLines: 2,
      expandedGaps: new Set([1]),
      showChunkHeaders: true,
      canRollbackChunks: true,
    });
    expect(unfoldedOne.rows.some((r) => r.kind === 'folded' && r.gapIndex === 1)).toBe(false);
  });

  it('produces normalized overview ruler markers and returns empty list when clean', () => {
    const doc = makeLargeFile();
    const markers = buildOverviewMarkers(doc);
    expect(markers).toHaveLength(2);
    expect(markers[0]?.kind).toBe('modify');
    expect(buildOverviewMarkers(computeFullFileDiff('a\n', 'a\n'))).toEqual([]);
  });
});

describe('resolvePartialCommitContent & buildChunkRollbackContent', () => {
  it('preserves exact line order when excluding one row of a multi-line modified block', () => {
    const doc = computeFullFileDiff('const a = 1;\nconst b = 2;\n', 'const a = 10;\nconst b = 20;\n');
    // Exclude second row (`del:1` and `add:1`), keeping first row (`del:0` and `add:0`) committed.
    const partial = resolvePartialCommitContent(doc, new Set(['del:1', 'add:1']));
    expect(partial.allIncluded).toBe(false);
    expect(partial.noneIncluded).toBe(false);
    expect(partial.resolvedContent).toBe('const a = 10;\nconst b = 2;\n');
  });

  it('reports noneIncluded when every changed line in the document is excluded', () => {
    const doc = computeFullFileDiff('old\n', 'new\n');
    const excludedAll = resolvePartialCommitContent(doc, new Set(['del:0', 'add:0']));
    expect(excludedAll.noneIncluded).toBe(true);
    expect(excludedAll.resolvedContent).toBe('old\n');
  });

  it('rolls back only the targeted chunk while keeping other working-tree chunks intact', () => {
    const oldText = 'a\n1\n2\n3\n4\n5\nb\n';
    const newText = 'A\n1\n2\n3\n4\n5\nB\n';
    const doc = computeFullFileDiff(oldText, newText);
    expect(doc.chunks).toHaveLength(2);
    expect(buildChunkRollbackContent(doc, 0)).toBe('a\n1\n2\n3\n4\n5\nB\n');
    expect(buildChunkRollbackContent(doc, 99)).toBe(newText);
  });
});

describe('syntaxHighlight & compact treeModel', () => {
  it('tokenizes TypeScript, Rust, JSON, and falls back safely for unknown or empty inputs', () => {
    expect(detectSyntaxLanguage('src/app.tsx')).toBe('ts');
    expect(detectSyntaxLanguage('crates/core/git.rs')).toBe('rust');
    expect(detectSyntaxLanguage('unknown')).toBe('plain');

    const tsTokens = tokenizeSyntaxLine('export const count = 42; // total', 'ts');
    expect(tsTokens.some((t) => t.kind === 'keyword' && t.text === 'export')).toBe(true);
    expect(tsTokens.some((t) => t.kind === 'number' && t.text === '42')).toBe(true);
    expect(tsTokens.some((t) => t.kind === 'comment')).toBe(true);

    const jsonTokens = tokenizeSyntaxLine('  "enabled": true', 'json');
    expect(jsonTokens.some((t) => t.kind === 'type' && t.text === '"enabled"')).toBe(true);
    expect(tokenizeSyntaxLine('', 'ts')).toEqual([]);
  });

  it('merges staged+unstaged entries and compacts single-child intermediate directory chains', () => {
    const staged: GitWorkingFile[] = [
      {
        path: 'packages/desktop/src/renderer/App.tsx',
        xy: 'M ',
        indexStatus: 'M',
        worktreeStatus: '',
        conflicted: false,
        untracked: false,
        additions: 3,
        deletions: 1,
      },
    ];
    const unstaged: GitWorkingFile[] = [
      {
        path: 'packages/desktop/src/renderer/App.tsx',
        xy: 'MM',
        indexStatus: 'M',
        worktreeStatus: 'M',
        conflicted: false,
        untracked: false,
        additions: 2,
        deletions: 4,
      },
    ];

    const merged = mergeDirectWorkingChanges(staged, unstaged);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ additions: 5, deletions: 5, staged: true, unstaged: true });

    const tree = buildCompactChangesTree(merged);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.kind === 'folder' && tree[0].label).toBe('packages/desktop/src/renderer');
  });
});
