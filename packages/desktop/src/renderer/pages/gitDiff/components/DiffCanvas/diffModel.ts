/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { diffLines, splitLines, type DiffBlock } from '@/common/git/merge/lineDiff';
import { buildHunkPatch, parseUnifiedDiff, type DiffHunk } from '@/common/git/hunkPatch';

export type IntralineSpan = {
  start: number;
  end: number;
};

export type DiffSideCell = {
  lineNumber: number;
  content: string;
  kind: 'context' | 'add' | 'delete' | 'modify';
  /** Stable selection key (`del:<idx>` or `add:<idx>`) for line-level partial commit. */
  lineKey?: string;
  /** Changed character ranges for word-level intraline highlighting. */
  wordSpans?: IntralineSpan[];
};

export type DiffChangeChunk = {
  chunkIndex: number;
  header: string;
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  lineKeys: string[];
  /** Present when built from or convertible to a standalone unified patch hunk. */
  hunk?: DiffHunk;
};

export type VirtualDiffRow =
  | {
      id: string;
      kind: 'folded';
      gapIndex: number;
      hiddenCount: number;
      oldStartLine: number;
      newStartLine: number;
    }
  | {
      id: string;
      kind: 'chunkHeader';
      chunkIndex: number;
      header: string;
      lineKeys: string[];
      canRollback: boolean;
    }
  | {
      id: string;
      kind: 'splitLine';
      chunkIndex: number | null;
      left: DiffSideCell | null;
      right: DiffSideCell | null;
      rowLineKeys: string[];
    }
  | {
      id: string;
      kind: 'unifiedLine';
      chunkIndex: number | null;
      cell: DiffSideCell;
      oldLineNumber: number | null;
      newLineNumber: number | null;
      prefix: ' ' | '+' | '-' | '\\';
    };

export type OverviewMarker = {
  chunkIndex: number;
  kind: 'add' | 'delete' | 'modify';
  /** Normalized top ratio in `[0, 1]`. */
  topRatio: number;
  /** Normalized height ratio in `[0.008, 1]`. */
  heightRatio: number;
};

export type ComputedDiffDocument = {
  oldLines: string[];
  newLines: string[];
  chunks: DiffChangeChunk[];
  additions: number;
  deletions: number;
  trailingNewline: boolean;
  fromFullContent: boolean;
};

const WORD_TOKEN_RE = /[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_]/g;
const MAX_INTRALINE_LEN = 600;

function normalizeWhitespaceForDiff(line: string): string {
  return line.trim().replace(/\s+/g, ' ');
}

/**
 * Compute word-level intraline changed spans between an old line and a new line.
 */
export function computeIntralineSpans(
  oldText: string,
  newText: string
): { oldSpans: IntralineSpan[]; newSpans: IntralineSpan[] } {
  if (!oldText || !newText || oldText === newText) {
    return { oldSpans: [], newSpans: [] };
  }
  if (oldText.length > MAX_INTRALINE_LEN || newText.length > MAX_INTRALINE_LEN) {
    return {
      oldSpans: [{ start: 0, end: oldText.length }],
      newSpans: [{ start: 0, end: newText.length }],
    };
  }

  const oldTokens = oldText.match(WORD_TOKEN_RE) ?? [oldText];
  const newTokens = newText.match(WORD_TOKEN_RE) ?? [newText];
  const blocks = diffLines(oldTokens, newTokens);

  // If the lines have almost nothing in common, skip noisy word highlights and rely on line background.
  const changedOldTokens = blocks.reduce((acc, bl) => acc + (bl.a1 - bl.a0), 0);
  const changedNewTokens = blocks.reduce((acc, bl) => acc + (bl.b1 - bl.b0), 0);
  if (changedOldTokens >= oldTokens.length && changedNewTokens >= newTokens.length) {
    return { oldSpans: [], newSpans: [] };
  }

  const oldOffsets: number[] = [0];
  for (const tok of oldTokens) oldOffsets.push(oldOffsets[oldOffsets.length - 1] + tok.length);
  const newOffsets: number[] = [0];
  for (const tok of newTokens) newOffsets.push(newOffsets[newOffsets.length - 1] + tok.length);

  const oldSpans: IntralineSpan[] = [];
  const newSpans: IntralineSpan[] = [];
  for (const bl of blocks) {
    if (bl.a1 > bl.a0) {
      oldSpans.push({ start: oldOffsets[bl.a0], end: oldOffsets[bl.a1] });
    }
    if (bl.b1 > bl.b0) {
      newSpans.push({ start: newOffsets[bl.b0], end: newOffsets[bl.b1] });
    }
  }
  return { oldSpans, newSpans };
}

function makeChunkHeader(a0: number, a1: number, b0: number, b1: number): string {
  const oldCount = a1 - a0;
  const newCount = b1 - b0;
  const oldStart = oldCount === 0 ? a0 : a0 + 1;
  const newStart = newCount === 0 ? b0 : b0 + 1;
  return `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`;
}

function buildSyntheticDiffHunk(chunkIndex: number, oldLines: string[], newLines: string[], bl: DiffBlock): DiffHunk {
  const oldCount = bl.a1 - bl.a0;
  const newCount = bl.b1 - bl.b0;
  const oldStart = oldCount === 0 ? bl.a0 : bl.a0 + 1;
  const newStart = newCount === 0 ? bl.b0 : bl.b0 + 1;
  const header = makeChunkHeader(bl.a0, bl.a1, bl.b0, bl.b1);

  const lines: DiffHunk['lines'] = [];
  for (let i = bl.a0; i < bl.a1; i++) {
    lines.push({
      kind: 'delete',
      content: oldLines[i],
      raw: `-${oldLines[i]}`,
      oldLine: i + 1,
      newLine: null,
    });
  }
  for (let j = bl.b0; j < bl.b1; j++) {
    lines.push({
      kind: 'add',
      content: newLines[j],
      raw: `+${newLines[j]}`,
      oldLine: null,
      newLine: j + 1,
    });
  }

  return {
    index: chunkIndex,
    header,
    oldStart,
    oldCount,
    newStart,
    newCount,
    sectionHeading: '',
    lines,
  };
}

/**
 * Compute structured diff chunks and line arrays from full old/new file texts.
 */
export function computeFullFileDiff(
  oldContent: string,
  newContent: string,
  options?: { ignoreWhitespace?: boolean }
): ComputedDiffDocument {
  const oldLines = splitLines(oldContent);
  const newLines = splitLines(newContent);
  const trailingNewline = newContent.length === 0 || newContent.endsWith('\n');

  const compareOld = options?.ignoreWhitespace ? oldLines.map(normalizeWhitespaceForDiff) : oldLines;
  const compareNew = options?.ignoreWhitespace ? newLines.map(normalizeWhitespaceForDiff) : newLines;
  const rawBlocks = diffLines(compareOld, compareNew);

  let additions = 0;
  let deletions = 0;
  const chunks: DiffChangeChunk[] = rawBlocks.map((bl, idx) => {
    const lineKeys: string[] = [];
    const pairCount = Math.max(bl.a1 - bl.a0, bl.b1 - bl.b0);
    for (let k = 0; k < pairCount; k++) {
      if (bl.a0 + k < bl.a1) {
        lineKeys.push(`del:${bl.a0 + k}`);
        deletions++;
      }
      if (bl.b0 + k < bl.b1) {
        lineKeys.push(`add:${bl.b0 + k}`);
        additions++;
      }
    }
    return {
      chunkIndex: idx,
      header: makeChunkHeader(bl.a0, bl.a1, bl.b0, bl.b1),
      a0: bl.a0,
      a1: bl.a1,
      b0: bl.b0,
      b1: bl.b1,
      lineKeys,
      hunk: buildSyntheticDiffHunk(idx, oldLines, newLines, bl),
    };
  });

  return {
    oldLines,
    newLines,
    chunks,
    additions,
    deletions,
    trailingNewline,
    fromFullContent: true,
  };
}

/**
 * Build virtualized display rows for either full-content diffs (with foldable unchanged regions)
 * or fallback unified patch strings (for stashes / historical patches).
 */
export function buildVisibleDiffRows(params: {
  doc?: ComputedDiffDocument | null;
  patch?: string;
  layout: 'split' | 'unified';
  collapseUnchanged: boolean;
  contextLines?: number;
  expandedGaps: ReadonlySet<number>;
  showChunkHeaders: boolean;
  canRollbackChunks: boolean;
}): { rows: VirtualDiffRow[]; chunkRowIndices: number[] } {
  const {
    doc,
    patch,
    layout,
    collapseUnchanged,
    contextLines = 3,
    expandedGaps,
    showChunkHeaders,
    canRollbackChunks,
  } = params;

  const rows: VirtualDiffRow[] = [];
  const chunkRowIndices: number[] = [];

  if (doc && doc.fromFullContent) {
    const { oldLines, newLines, chunks } = doc;
    if (chunks.length === 0) {
      if (!collapseUnchanged && newLines.length > 0) {
        for (let i = 0; i < newLines.length; i++) {
          const cell: DiffSideCell = { lineNumber: i + 1, content: newLines[i], kind: 'context' };
          if (layout === 'split') {
            rows.push({
              id: `ctx:${i}`,
              kind: 'splitLine',
              chunkIndex: null,
              left:
                doc.oldLines[i] !== undefined ? { lineNumber: i + 1, content: doc.oldLines[i], kind: 'context' } : null,
              right: cell,
              rowLineKeys: [],
            });
          } else {
            rows.push({
              id: `ctx:${i}`,
              kind: 'unifiedLine',
              chunkIndex: null,
              cell,
              oldLineNumber: doc.oldLines[i] !== undefined ? i + 1 : null,
              newLineNumber: i + 1,
              prefix: ' ',
            });
          }
        }
      }
      return { rows, chunkRowIndices };
    }

    const emitContextRange = (
      oldStart: number,
      newStart: number,
      count: number,
      gapIndex: number,
      isEdgeStart: boolean,
      isEdgeEnd: boolean
    ) => {
      if (count <= 0) return;
      const keepLeading = isEdgeStart ? 0 : contextLines;
      const keepTrailing = isEdgeEnd ? 0 : contextLines;
      const minFoldable = keepLeading + keepTrailing + 2;

      if (!collapseUnchanged || expandedGaps.has(gapIndex) || count < minFoldable) {
        for (let k = 0; k < count; k++) {
          const oIdx = oldStart + k;
          const nIdx = newStart + k;
          if (layout === 'split') {
            rows.push({
              id: `ctx:${oIdx}:${nIdx}`,
              kind: 'splitLine',
              chunkIndex: null,
              left: { lineNumber: oIdx + 1, content: oldLines[oIdx] ?? '', kind: 'context' },
              right: { lineNumber: nIdx + 1, content: newLines[nIdx] ?? '', kind: 'context' },
              rowLineKeys: [],
            });
          } else {
            rows.push({
              id: `ctx:${oIdx}:${nIdx}`,
              kind: 'unifiedLine',
              chunkIndex: null,
              cell: { lineNumber: nIdx + 1, content: newLines[nIdx] ?? '', kind: 'context' },
              oldLineNumber: oIdx + 1,
              newLineNumber: nIdx + 1,
              prefix: ' ',
            });
          }
        }
        return;
      }

      for (let k = 0; k < keepLeading; k++) {
        const oIdx = oldStart + k;
        const nIdx = newStart + k;
        if (layout === 'split') {
          rows.push({
            id: `ctx:${oIdx}:${nIdx}`,
            kind: 'splitLine',
            chunkIndex: null,
            left: { lineNumber: oIdx + 1, content: oldLines[oIdx] ?? '', kind: 'context' },
            right: { lineNumber: nIdx + 1, content: newLines[nIdx] ?? '', kind: 'context' },
            rowLineKeys: [],
          });
        } else {
          rows.push({
            id: `ctx:${oIdx}:${nIdx}`,
            kind: 'unifiedLine',
            chunkIndex: null,
            cell: { lineNumber: nIdx + 1, content: newLines[nIdx] ?? '', kind: 'context' },
            oldLineNumber: oIdx + 1,
            newLineNumber: nIdx + 1,
            prefix: ' ',
          });
        }
      }

      const hiddenCount = count - keepLeading - keepTrailing;
      rows.push({
        id: `fold:${gapIndex}`,
        kind: 'folded',
        gapIndex,
        hiddenCount,
        oldStartLine: oldStart + keepLeading + 1,
        newStartLine: newStart + keepLeading + 1,
      });

      for (let k = count - keepTrailing; k < count; k++) {
        const oIdx = oldStart + k;
        const nIdx = newStart + k;
        if (layout === 'split') {
          rows.push({
            id: `ctx:${oIdx}:${nIdx}`,
            kind: 'splitLine',
            chunkIndex: null,
            left: { lineNumber: oIdx + 1, content: oldLines[oIdx] ?? '', kind: 'context' },
            right: { lineNumber: nIdx + 1, content: newLines[nIdx] ?? '', kind: 'context' },
            rowLineKeys: [],
          });
        } else {
          rows.push({
            id: `ctx:${oIdx}:${nIdx}`,
            kind: 'unifiedLine',
            chunkIndex: null,
            cell: { lineNumber: nIdx + 1, content: newLines[nIdx] ?? '', kind: 'context' },
            oldLineNumber: oIdx + 1,
            newLineNumber: nIdx + 1,
            prefix: ' ',
          });
        }
      }
    };

    let prevA = 0;
    let prevB = 0;

    chunks.forEach((chunk, idx) => {
      const gapLen = chunk.a0 - prevA;
      emitContextRange(prevA, prevB, gapLen, idx, idx === 0, false);

      chunkRowIndices.push(rows.length);
      if (showChunkHeaders) {
        rows.push({
          id: `hdr:${chunk.chunkIndex}`,
          kind: 'chunkHeader',
          chunkIndex: chunk.chunkIndex,
          header: chunk.header,
          lineKeys: chunk.lineKeys,
          canRollback: canRollbackChunks,
        });
      }

      const delCount = chunk.a1 - chunk.a0;
      const addCount = chunk.b1 - chunk.b0;
      const isModifyBlock = delCount > 0 && addCount > 0;

      if (layout === 'split') {
        const pairCount = Math.max(delCount, addCount);
        for (let k = 0; k < pairCount; k++) {
          const hasLeft = k < delCount;
          const hasRight = k < addCount;
          const leftText = hasLeft ? oldLines[chunk.a0 + k] : '';
          const rightText = hasRight ? newLines[chunk.b0 + k] : '';
          const word = hasLeft && hasRight ? computeIntralineSpans(leftText, rightText) : null;
          const leftKey = hasLeft ? `del:${chunk.a0 + k}` : undefined;
          const rightKey = hasRight ? `add:${chunk.b0 + k}` : undefined;
          const rowLineKeys = [leftKey, rightKey].filter((v): v is string => Boolean(v));

          rows.push({
            id: `chg:${chunk.chunkIndex}:${k}`,
            kind: 'splitLine',
            chunkIndex: chunk.chunkIndex,
            left: hasLeft
              ? {
                  lineNumber: chunk.a0 + k + 1,
                  content: leftText,
                  kind: hasRight ? 'modify' : 'delete',
                  lineKey: leftKey,
                  wordSpans: word?.oldSpans,
                }
              : null,
            right: hasRight
              ? {
                  lineNumber: chunk.b0 + k + 1,
                  content: rightText,
                  kind: hasLeft ? 'modify' : 'add',
                  lineKey: rightKey,
                  wordSpans: word?.newSpans,
                }
              : null,
            rowLineKeys,
          });
        }
      } else {
        const pairedCount = Math.min(delCount, addCount);
        const wordPairs = Array.from({ length: pairedCount }, (_, k) =>
          computeIntralineSpans(oldLines[chunk.a0 + k], newLines[chunk.b0 + k])
        );

        for (let k = 0; k < delCount; k++) {
          rows.push({
            id: `ud:${chunk.chunkIndex}:${k}`,
            kind: 'unifiedLine',
            chunkIndex: chunk.chunkIndex,
            cell: {
              lineNumber: chunk.a0 + k + 1,
              content: oldLines[chunk.a0 + k],
              kind: isModifyBlock && k < pairedCount ? 'delete' : 'delete',
              lineKey: `del:${chunk.a0 + k}`,
              wordSpans: wordPairs[k]?.oldSpans,
            },
            oldLineNumber: chunk.a0 + k + 1,
            newLineNumber: null,
            prefix: '-',
          });
        }
        for (let k = 0; k < addCount; k++) {
          rows.push({
            id: `ua:${chunk.chunkIndex}:${k}`,
            kind: 'unifiedLine',
            chunkIndex: chunk.chunkIndex,
            cell: {
              lineNumber: chunk.b0 + k + 1,
              content: newLines[chunk.b0 + k],
              kind: 'add',
              lineKey: `add:${chunk.b0 + k}`,
              wordSpans: wordPairs[k]?.newSpans,
            },
            oldLineNumber: null,
            newLineNumber: chunk.b0 + k + 1,
            prefix: '+',
          });
        }
      }

      prevA = chunk.a1;
      prevB = chunk.b1;
    });

    const tailCount = Math.min(oldLines.length - prevA, newLines.length - prevB);
    emitContextRange(prevA, prevB, tailCount, chunks.length, false, true);
    return { rows, chunkRowIndices };
  }

  // Fallback unified patch mode (e.g., stashes or raw patch strings)
  const parsed = parseUnifiedDiff(patch ?? '');
  parsed.hunks.forEach((hunk, hunkIdx) => {
    chunkRowIndices.push(rows.length);
    rows.push({
      id: `phdr:${hunkIdx}`,
      kind: 'chunkHeader',
      chunkIndex: hunkIdx,
      header: hunk.header,
      lineKeys: [],
      canRollback: canRollbackChunks,
    });

    if (layout === 'unified') {
      hunk.lines.forEach((line, lineIdx) => {
        rows.push({
          id: `pu:${hunkIdx}:${lineIdx}`,
          kind: 'unifiedLine',
          chunkIndex: line.kind === 'context' ? null : hunkIdx,
          cell: {
            lineNumber: line.newLine ?? line.oldLine ?? 0,
            content: line.content,
            kind: line.kind === 'add' ? 'add' : line.kind === 'delete' ? 'delete' : 'context',
          },
          oldLineNumber: line.oldLine,
          newLineNumber: line.newLine,
          prefix: line.kind === 'add' ? '+' : line.kind === 'delete' ? '-' : line.kind === 'meta' ? '\\' : ' ',
        });
      });
    } else {
      let i = 0;
      const lines = hunk.lines;
      let subIdx = 0;
      while (i < lines.length) {
        const line = lines[i];
        if (line.kind === 'context' || line.kind === 'meta') {
          rows.push({
            id: `ps:${hunkIdx}:${subIdx++}`,
            kind: 'splitLine',
            chunkIndex: null,
            left: { lineNumber: line.oldLine ?? 0, content: line.content, kind: 'context' },
            right: { lineNumber: line.newLine ?? 0, content: line.content, kind: 'context' },
            rowLineKeys: [],
          });
          i++;
          continue;
        }
        const dels: typeof lines = [];
        const adds: typeof lines = [];
        while (i < lines.length && lines[i].kind === 'delete') dels.push(lines[i++]);
        while (i < lines.length && lines[i].kind === 'add') adds.push(lines[i++]);
        const pairs = Math.max(dels.length, adds.length);
        for (let k = 0; k < pairs; k++) {
          const d = dels[k];
          const a = adds[k];
          const word = d && a ? computeIntralineSpans(d.content, a.content) : null;
          rows.push({
            id: `ps:${hunkIdx}:${subIdx++}`,
            kind: 'splitLine',
            chunkIndex: hunkIdx,
            left: d
              ? {
                  lineNumber: d.oldLine ?? 0,
                  content: d.content,
                  kind: a ? 'modify' : 'delete',
                  wordSpans: word?.oldSpans,
                }
              : null,
            right: a
              ? {
                  lineNumber: a.newLine ?? 0,
                  content: a.content,
                  kind: d ? 'modify' : 'add',
                  wordSpans: word?.newSpans,
                }
              : null,
            rowLineKeys: [],
          });
        }
      }
    }
  });

  return { rows, chunkRowIndices };
}

/**
 * Compute overview ruler markers normalized to `[0, 1]` across the full document height.
 */
export function buildOverviewMarkers(doc: ComputedDiffDocument | null | undefined): OverviewMarker[] {
  if (!doc || doc.chunks.length === 0) return [];
  const totalLines = Math.max(1, doc.newLines.length, doc.oldLines.length);
  return doc.chunks.map((chunk) => {
    const hasDel = chunk.a1 > chunk.a0;
    const hasAdd = chunk.b1 > chunk.b0;
    const kind: OverviewMarker['kind'] = hasDel && hasAdd ? 'modify' : hasAdd ? 'add' : 'delete';
    const anchor = doc.newLines.length >= doc.oldLines.length ? chunk.b0 : chunk.a0;
    const span = Math.max(1, chunk.b1 - chunk.b0, chunk.a1 - chunk.a0);
    return {
      chunkIndex: chunk.chunkIndex,
      kind,
      topRatio: Math.min(0.985, Math.max(0, anchor / totalLines)),
      heightRatio: Math.max(0.012, Math.min(1, span / totalLines)),
    };
  });
}

/**
 * Resolve exact committed file content when a subset of diff lines/hunks are excluded from commit.
 * Preserves line order across paired modified rows without mutating working-tree files on disk.
 */
export function resolvePartialCommitContent(
  doc: ComputedDiffDocument,
  excludedLineKeys: ReadonlySet<string>
): {
  allIncluded: boolean;
  noneIncluded: boolean;
  includedCount: number;
  totalCount: number;
  resolvedContent: string;
} {
  const totalCount = doc.chunks.reduce((acc, c) => acc + c.lineKeys.length, 0);
  if (totalCount === 0 || excludedLineKeys.size === 0) {
    const text = doc.newLines.join('\n') + (doc.trailingNewline && doc.newLines.length > 0 ? '\n' : '');
    return {
      allIncluded: true,
      noneIncluded: totalCount === 0,
      includedCount: totalCount,
      totalCount,
      resolvedContent: text,
    };
  }

  let includedCount = 0;
  const outLines: string[] = [];
  let prevA = 0;

  for (const chunk of doc.chunks) {
    for (let i = prevA; i < chunk.a0; i++) {
      outLines.push(doc.oldLines[i]);
    }

    const delCount = chunk.a1 - chunk.a0;
    const addCount = chunk.b1 - chunk.b0;
    const pairCount = Math.max(delCount, addCount);

    for (let k = 0; k < pairCount; k++) {
      if (k < delCount) {
        const delKey = `del:${chunk.a0 + k}`;
        if (excludedLineKeys.has(delKey)) {
          // Deletion excluded from commit -> keep old line in committed blob.
          outLines.push(doc.oldLines[chunk.a0 + k]);
        } else {
          includedCount++;
        }
      }
      if (k < addCount) {
        const addKey = `add:${chunk.b0 + k}`;
        if (!excludedLineKeys.has(addKey)) {
          // Addition included in commit -> include new line in committed blob.
          outLines.push(doc.newLines[chunk.b0 + k]);
          includedCount++;
        }
      }
    }

    prevA = chunk.a1;
  }

  for (let i = prevA; i < doc.oldLines.length; i++) {
    outLines.push(doc.oldLines[i]);
  }

  const resolvedContent = outLines.join('\n') + (doc.trailingNewline && outLines.length > 0 ? '\n' : '');
  return {
    allIncluded: includedCount === totalCount,
    noneIncluded: includedCount === 0,
    includedCount,
    totalCount,
    resolvedContent,
  };
}

/**
 * Compute updated working-tree text after rolling back a single changed chunk to its base lines.
 */
export function buildChunkRollbackContent(doc: ComputedDiffDocument, chunkIndex: number): string {
  const chunk = doc.chunks[chunkIndex];
  if (!chunk) {
    return doc.newLines.join('\n') + (doc.trailingNewline && doc.newLines.length > 0 ? '\n' : '');
  }
  const nextLines = [
    ...doc.newLines.slice(0, chunk.b0),
    ...doc.oldLines.slice(chunk.a0, chunk.a1),
    ...doc.newLines.slice(chunk.b1),
  ];
  return nextLines.join('\n') + (doc.trailingNewline && nextLines.length > 0 ? '\n' : '');
}

/**
 * Build a standalone single-hunk unified patch for legacy `git apply` stage/unstage/discard actions.
 */
export function buildPatchFromChunk(
  filePath: string,
  doc: ComputedDiffDocument | null | undefined,
  patch: string | undefined,
  chunkIndex: number
): string | null {
  if (doc && doc.chunks[chunkIndex]?.hunk) {
    return buildHunkPatch(filePath, doc.chunks[chunkIndex].hunk!);
  }
  const parsed = parseUnifiedDiff(patch ?? '');
  const hunk = parsed.hunks[chunkIndex];
  if (!hunk) return null;
  return buildHunkPatch(filePath, hunk, {
    oldPath: parsed.oldPath,
    isNew: parsed.isNew,
    isDeleted: parsed.isDeleted,
  });
}
