/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type DiffLineKind = 'context' | 'add' | 'delete' | 'meta';

export type DiffLine = {
  kind: DiffLineKind;
  /** Line content without the leading diff prefix (` `, `+`, `-`). */
  content: string;
  /** Raw line as it appears in the unified diff patch (preserving prefix and `\r` if any). */
  raw: string;
  oldLine: number | null;
  newLine: number | null;
};

export type DiffHunk = {
  index: number;
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  sectionHeading: string;
  lines: DiffLine[];
};

export type ParsedUnifiedDiff = {
  headers: string[];
  oldPath?: string;
  newPath?: string;
  isNew: boolean;
  isDeleted: boolean;
  isBinary: boolean;
  hunks: DiffHunk[];
};

export type SplitDiffRow = {
  left: DiffLine | null;
  right: DiffLine | null;
};

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

function stripDiffPrefixPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '/dev/null') return '/dev/null';
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/^[ab]\//, '');
  }
  return trimmed.replace(/^[ab]\//, '');
}

/**
 * Parse a unified diff patch produced by `git diff` / `git show` into structured hunks.
 * Preserves raw line endings (`\r`) inside `raw` so generated single-hunk patches apply cleanly
 * to CRLF files on Windows.
 */
export function parseUnifiedDiff(patch: string): ParsedUnifiedDiff {
  if (!patch) {
    return { headers: [], isNew: false, isDeleted: false, isBinary: false, hunks: [] };
  }

  const rawLines = patch.split('\n');
  // Drop the trailing empty element produced by a final newline.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }

  const headers: string[] = [];
  const hunks: DiffHunk[] = [];
  let oldPath: string | undefined;
  let newPath: string | undefined;
  let isNew = false;
  let isDeleted = false;
  let isBinary = false;
  let currentHunk: DiffHunk | null = null;
  let oldCursor = 0;
  let newCursor = 0;

  for (const rawLine of rawLines) {
    const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

    if (!currentHunk) {
      const hunkMatch = HUNK_HEADER_RE.exec(cleanLine);
      if (hunkMatch) {
        const oldStart = Number(hunkMatch[1]);
        const oldCount = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
        const newStart = Number(hunkMatch[3]);
        const newCount = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;
        currentHunk = {
          index: hunks.length,
          header: cleanLine,
          oldStart,
          oldCount,
          newStart,
          newCount,
          sectionHeading: hunkMatch[5].trim(),
          lines: [],
        };
        hunks.push(currentHunk);
        oldCursor = oldStart;
        newCursor = newStart;
        continue;
      }

      headers.push(cleanLine);
      if (cleanLine.startsWith('new file mode ')) isNew = true;
      else if (cleanLine.startsWith('deleted file mode ')) isDeleted = true;
      else if (cleanLine.startsWith('Binary files ') || cleanLine === 'GIT binary patch') isBinary = true;
      else if (cleanLine.startsWith('--- ')) {
        const parsed = stripDiffPrefixPath(cleanLine.slice(4));
        if (parsed === '/dev/null') isNew = true;
        else oldPath = parsed;
      } else if (cleanLine.startsWith('+++ ')) {
        const parsed = stripDiffPrefixPath(cleanLine.slice(4));
        if (parsed === '/dev/null') isDeleted = true;
        else newPath = parsed;
      }
      continue;
    }

    const nextHunkMatch = HUNK_HEADER_RE.exec(cleanLine);
    if (nextHunkMatch) {
      const oldStart = Number(nextHunkMatch[1]);
      const oldCount = nextHunkMatch[2] !== undefined ? Number(nextHunkMatch[2]) : 1;
      const newStart = Number(nextHunkMatch[3]);
      const newCount = nextHunkMatch[4] !== undefined ? Number(nextHunkMatch[4]) : 1;
      currentHunk = {
        index: hunks.length,
        header: cleanLine,
        oldStart,
        oldCount,
        newStart,
        newCount,
        sectionHeading: nextHunkMatch[5].trim(),
        lines: [],
      };
      hunks.push(currentHunk);
      oldCursor = oldStart;
      newCursor = newStart;
      continue;
    }

    if (cleanLine.startsWith('diff --git ')) {
      // Only handle the first file section if multiple appear in one patch.
      break;
    }

    if (cleanLine.startsWith('\\')) {
      currentHunk.lines.push({
        kind: 'meta',
        content: cleanLine,
        raw: rawLine,
        oldLine: null,
        newLine: null,
      });
    } else if (cleanLine.startsWith('+')) {
      currentHunk.lines.push({
        kind: 'add',
        content: cleanLine.slice(1),
        raw: rawLine,
        oldLine: null,
        newLine: newCursor++,
      });
    } else if (cleanLine.startsWith('-')) {
      currentHunk.lines.push({
        kind: 'delete',
        content: cleanLine.slice(1),
        raw: rawLine,
        oldLine: oldCursor++,
        newLine: null,
      });
    } else if (cleanLine.startsWith(' ')) {
      currentHunk.lines.push({
        kind: 'context',
        content: cleanLine.slice(1),
        raw: rawLine,
        oldLine: oldCursor++,
        newLine: newCursor++,
      });
    } else if (cleanLine === '') {
      // Git omits the leading space on empty context lines in some minimal diffs.
      currentHunk.lines.push({
        kind: 'context',
        content: '',
        raw: ' ',
        oldLine: oldCursor++,
        newLine: newCursor++,
      });
    }
  }

  return { headers, oldPath, newPath, isNew, isDeleted, isBinary, hunks };
}

/**
 * Quote a path if it contains characters that require git diff header quoting.
 */
function formatDiffHeaderPath(prefix: 'a' | 'b', filePath: string): string {
  const normalized = filePath.replaceAll('\\', '/');
  return `${prefix}/${normalized}`;
}

/**
 * Build a standalone unified diff patch containing only a single hunk, suitable for piping
 * to `git apply --cached --unidiff-zero [--reverse]` or `git apply --reverse --unidiff-zero`.
 */
export function buildHunkPatch(
  filePath: string,
  hunk: DiffHunk,
  options: { oldPath?: string; isNew?: boolean; isDeleted?: boolean } = {}
): string {
  const normalizedNew = filePath.replaceAll('\\', '/');
  const normalizedOld = (options.oldPath ?? filePath).replaceAll('\\', '/');

  if (!normalizedNew || normalizedNew.includes('\n') || normalizedNew.includes('\0')) {
    throw new Error('Invalid file path for hunk patch');
  }
  if (hunk.lines.length === 0) {
    throw new Error('Cannot build patch from empty hunk');
  }

  const fromHeader = options.isNew ? '/dev/null' : formatDiffHeaderPath('a', normalizedOld);
  const toHeader = options.isDeleted ? '/dev/null' : formatDiffHeaderPath('b', normalizedNew);

  const lines: string[] = [
    `diff --git ${formatDiffHeaderPath('a', normalizedOld)} ${formatDiffHeaderPath('b', normalizedNew)}`,
    `--- ${fromHeader}`,
    `+++ ${toHeader}`,
    `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`,
    ...hunk.lines.map((line) => line.raw),
  ];

  return `${lines.join('\n')}\n`;
}

/**
 * Convert a single hunk's linear lines into paired left/right rows for Side-by-Side diff display.
 * Adjacent delete/add blocks are aligned side-by-side; unbalanced lines pair with `null`.
 */
export function buildSplitDiffRows(hunk: DiffHunk): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let i = 0;
  const lines = hunk.lines;

  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === 'context') {
      rows.push({ left: line, right: line });
      i++;
      continue;
    }
    if (line.kind === 'meta') {
      rows.push({ left: line, right: line });
      i++;
      continue;
    }

    const deletes: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind === 'delete') {
      deletes.push(lines[i]);
      i++;
    }
    while (i < lines.length && lines[i].kind === 'add') {
      adds.push(lines[i]);
      i++;
    }

    const pairCount = Math.max(deletes.length, adds.length);
    for (let j = 0; j < pairCount; j++) {
      rows.push({
        left: deletes[j] ?? null,
        right: adds[j] ?? null,
      });
    }
  }

  return rows;
}
