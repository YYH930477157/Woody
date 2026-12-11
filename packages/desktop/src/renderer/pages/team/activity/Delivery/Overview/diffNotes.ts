/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Which side of a unified diff a line note is anchored to. */
export type DiffNoteSide = 'added' | 'removed' | 'context';

/** Classification of a parsed unified diff line. */
export type DiffLineKind = DiffNoteSide | 'hunk' | 'meta';

/** One line parsed from a unified diff patch with its old and new file line numbers. */
export type ParsedDiffLine = {
  /** Zero-based index of this line within the parsed diff output. */
  index: number;
  kind: DiffLineKind;
  /** Original patch line including its leading diff marker (`+`, `-`, space, or `@@`). */
  raw: string;
  /** Code text without the leading `+` / `-` / space prefix (raw text for hunk/meta lines). */
  content: string;
  /** Line number in the old (HEAD) file for removed and context lines. */
  oldLine: number | null;
  /** Line number in the new (worktree) file for added and context lines. */
  newLine: number | null;
  /** Gutter and note-anchor line number: newLine for added/context, oldLine for removed. */
  lineNumber: number | null;
};

/** One user note attached to a specific line in a requirement's diff. */
export type DiffNote = {
  id: string;
  file: string;
  side: DiffNoteSide;
  line: number;
  code: string;
  text: string;
  createdAt: number;
};

/** Fields supplied when creating a new line note. */
export type NewDiffNoteInput = Omit<DiffNote, 'id' | 'createdAt'>;

/** Localized labels used when composing line notes into a review message. */
export type DiffNoteFormatLabels = {
  heading: string;
  side: Record<DiffNoteSide, string>;
};

const HUNK_HEADER_PATTERN = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const FILE_HEADER_PATTERN =
  /^(?:diff --git |index |--- |\+\+\+ |new file mode |deleted file mode |old mode |new mode |similarity index |dissimilarity index |rename from |rename to |copy from |copy to )/;

const SIDE_ORDER: Record<DiffNoteSide, number> = {
  removed: 0,
  context: 1,
  added: 2,
};

/** Returns the localStorage key for a requirement's persisted diff line notes. */
export function diffNotesStorageKey(teamId: string, requirementKey: string): string {
  return `team-diff-notes:${teamId}:${requirementKey}`;
}

/**
 * Parses a unified diff patch into annotated lines carrying old/new line numbers derived from
 * each `@@ -oldStart[,oldCount] +newStart[,newCount] @@` hunk header.
 */
export function parseUnifiedDiff(patch: string): ParsedDiffLine[] {
  if (!patch || !patch.trim()) return [];

  const rawLines = patch.split(/\r?\n/);
  // Drop the single trailing empty element produced by a terminating newline.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }

  const parsed: ParsedDiffLine[] = [];
  let inHunk = false;
  let oldCursor = 0;
  let newCursor = 0;
  let oldRemaining = 0;
  let newRemaining = 0;

  for (const raw of rawLines) {
    const hunkMatch = HUNK_HEADER_PATTERN.exec(raw);
    if (hunkMatch) {
      inHunk = true;
      oldCursor = Number.parseInt(hunkMatch[1], 10);
      oldRemaining = hunkMatch[2] === undefined ? 1 : Number.parseInt(hunkMatch[2], 10);
      newCursor = Number.parseInt(hunkMatch[3], 10);
      newRemaining = hunkMatch[4] === undefined ? 1 : Number.parseInt(hunkMatch[4], 10);
      parsed.push({
        index: parsed.length,
        kind: 'hunk',
        raw,
        content: raw,
        oldLine: null,
        newLine: null,
        lineNumber: null,
      });
      continue;
    }

    if (raw.startsWith('diff --git ')) {
      inHunk = false;
      continue;
    }

    if (!inHunk) {
      if (!raw.trim() || FILE_HEADER_PATTERN.test(raw)) continue;
      parsed.push({
        index: parsed.length,
        kind: 'meta',
        raw,
        content: raw,
        oldLine: null,
        newLine: null,
        lineNumber: null,
      });
      continue;
    }

    if (raw.startsWith('+')) {
      const lineNumber = newCursor;
      newCursor += 1;
      if (newRemaining > 0) newRemaining -= 1;
      parsed.push({
        index: parsed.length,
        kind: 'added',
        raw,
        content: raw.slice(1),
        oldLine: null,
        newLine: lineNumber,
        lineNumber,
      });
      continue;
    }

    if (raw.startsWith('-')) {
      const lineNumber = oldCursor;
      oldCursor += 1;
      if (oldRemaining > 0) oldRemaining -= 1;
      parsed.push({
        index: parsed.length,
        kind: 'removed',
        raw,
        content: raw.slice(1),
        oldLine: lineNumber,
        newLine: null,
        lineNumber,
      });
      continue;
    }

    if (raw.startsWith(' ')) {
      const oldLine = oldCursor;
      const newLine = newCursor;
      oldCursor += 1;
      newCursor += 1;
      if (oldRemaining > 0) oldRemaining -= 1;
      if (newRemaining > 0) newRemaining -= 1;
      parsed.push({
        index: parsed.length,
        kind: 'context',
        raw,
        content: raw.slice(1),
        oldLine,
        newLine,
        lineNumber: newLine,
      });
      continue;
    }

    if (raw.startsWith('\\')) {
      parsed.push({
        index: parsed.length,
        kind: 'meta',
        raw,
        content: raw,
        oldLine: null,
        newLine: null,
        lineNumber: null,
      });
      continue;
    }

    if (raw === '') {
      if (oldRemaining > 0 && newRemaining > 0) {
        const oldLine = oldCursor;
        const newLine = newCursor;
        oldCursor += 1;
        newCursor += 1;
        oldRemaining -= 1;
        newRemaining -= 1;
        parsed.push({
          index: parsed.length,
          kind: 'context',
          raw: ' ',
          content: '',
          oldLine,
          newLine,
          lineNumber: newLine,
        });
      }
      continue;
    }

    if (FILE_HEADER_PATTERN.test(raw)) {
      inHunk = false;
      continue;
    }

    parsed.push({
      index: parsed.length,
      kind: 'meta',
      raw,
      content: raw,
      oldLine: null,
      newLine: null,
      lineNumber: null,
    });
  }

  return parsed;
}

/**
 * Groups and orders diff notes by file according to `fileOrder` (appending any unlisted files
 * in first-seen order), and within each file by line number, side, and creation time.
 */
export function orderDiffNotes(notes: ReadonlyArray<DiffNote>, fileOrder: ReadonlyArray<string>): DiffNote[] {
  const rank = new Map<string, number>();
  fileOrder.forEach((file, index) => {
    if (!rank.has(file)) rank.set(file, index);
  });
  let nextRank = fileOrder.length;
  for (const note of notes) {
    if (!rank.has(note.file)) {
      rank.set(note.file, nextRank);
      nextRank += 1;
    }
  }
  return [...notes].toSorted((a, b) => {
    const fileDiff = (rank.get(a.file) ?? 0) - (rank.get(b.file) ?? 0);
    if (fileDiff !== 0) return fileDiff;
    if (a.line !== b.line) return a.line - b.line;
    const sideDiff = SIDE_ORDER[a.side] - SIDE_ORDER[b.side];
    if (sideDiff !== 0) return sideDiff;
    return a.createdAt - b.createdAt;
  });
}

/**
 * Composes the plain-text review note sent to the lead: the user's summary text (if any),
 * a blank line, then the localized heading and all line notes numbered and grouped by file.
 */
export function formatReviewNote(params: {
  summary?: string;
  notes: ReadonlyArray<DiffNote>;
  fileOrder: ReadonlyArray<string>;
  labels: DiffNoteFormatLabels;
}): string {
  const summary = (params.summary ?? '').trim();
  const ordered = orderDiffNotes(params.notes, params.fileOrder);
  if (ordered.length === 0) return summary;

  const entries = ordered.map((note, index) => {
    const header = `${index + 1}. ${note.file}:${note.line} (${params.labels.side[note.side]})`;
    const trimmedCode = note.code.trim();
    const quote = trimmedCode ? `   > ${trimmedCode}` : '   >';
    const body = note.text
      .trim()
      .split(/\r?\n/)
      .map((line) => `   ${line}`)
      .join('\n');
    return `${header}\n${quote}\n${body}`;
  });

  const notesBlock = `${params.labels.heading}\n${entries.join('\n')}`;
  return summary ? `${summary}\n\n${notesBlock}` : notesBlock;
}
