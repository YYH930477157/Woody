/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  diffNotesStorageKey,
  formatReviewNote,
  orderDiffNotes,
  parseUnifiedDiff,
  type DiffNote,
  type DiffNoteFormatLabels,
} from '@/renderer/pages/team/activity/Delivery/Overview/diffNotes';

const labelsEn: DiffNoteFormatLabels = {
  heading: 'Line notes',
  side: {
    added: 'added',
    removed: 'removed',
    context: 'context',
  },
};

const labelsZh: DiffNoteFormatLabels = {
  heading: '行内意见',
  side: {
    added: '新增',
    removed: '删除',
    context: '上下文',
  },
};

const makeNote = (over: Partial<DiffNote> & Pick<DiffNote, 'id' | 'file' | 'side' | 'line'>): DiffNote => ({
  code: 'const value = 1;',
  text: 'Check this line',
  createdAt: 1000,
  ...over,
});

describe('parseUnifiedDiff', () => {
  it('assigns old, new, and gutter line numbers for context, removed, and added lines', () => {
    const patch = [
      'diff --git a/src/alarm.ts b/src/alarm.ts',
      'index 1111111..2222222 100644',
      '--- a/src/alarm.ts',
      '+++ b/src/alarm.ts',
      '@@ -10,4 +10,5 @@ export function countTamper() {',
      ' const min = 0;',
      '-const max = 100;',
      '+const max = 255;',
      '+const warn = 200;',
      ' return max;',
      '',
    ].join('\n');

    const lines = parseUnifiedDiff(patch);
    expect(
      lines.map((line) => ({
        kind: line.kind,
        oldLine: line.oldLine,
        newLine: line.newLine,
        lineNumber: line.lineNumber,
        content: line.content,
      }))
    ).toEqual([
      {
        kind: 'hunk',
        oldLine: null,
        newLine: null,
        lineNumber: null,
        content: '@@ -10,4 +10,5 @@ export function countTamper() {',
      },
      { kind: 'context', oldLine: 10, newLine: 10, lineNumber: 10, content: 'const min = 0;' },
      { kind: 'removed', oldLine: 11, newLine: null, lineNumber: 11, content: 'const max = 100;' },
      { kind: 'added', oldLine: null, newLine: 11, lineNumber: 11, content: 'const max = 255;' },
      { kind: 'added', oldLine: null, newLine: 12, lineNumber: 12, content: 'const warn = 200;' },
      { kind: 'context', oldLine: 12, newLine: 13, lineNumber: 13, content: 'return max;' },
    ]);
  });

  it('tracks line numbers across multiple hunks, omitted counts, and new/deleted file hunks', () => {
    const multiHunk = [
      '@@ -2 +2,2 @@',
      '-oldA',
      '+newA1',
      '+newA2',
      '@@ -20,3 +21,2 @@ function tail() {',
      ' keepBefore',
      '-dropMe',
      ' keepAfter',
    ].join('\n');

    const parsed = parseUnifiedDiff(multiHunk);
    expect(parsed.map((line) => [line.kind, line.oldLine, line.newLine, line.lineNumber])).toEqual([
      ['hunk', null, null, null],
      ['removed', 2, null, 2],
      ['added', null, 2, 2],
      ['added', null, 3, 3],
      ['hunk', null, null, null],
      ['context', 20, 21, 21],
      ['removed', 21, null, 21],
      ['context', 22, 22, 22],
    ]);

    const newFile = parseUnifiedDiff('@@ -0,0 +1,2 @@\n+first\n+second\n');
    expect(newFile.map((line) => [line.kind, line.lineNumber])).toEqual([
      ['hunk', null],
      ['added', 1],
      ['added', 2],
    ]);

    const deletedFile = parseUnifiedDiff('@@ -1,2 +0,0 @@\n-gone1\n-gone2\n');
    expect(deletedFile.map((line) => [line.kind, line.lineNumber])).toEqual([
      ['hunk', null],
      ['removed', 1],
      ['removed', 2],
    ]);
  });

  it('handles CRLF, no-newline markers, and in-hunk lines starting with ++ or --', () => {
    const patch = [
      '--- a/calc.ts',
      '+++ b/calc.ts',
      '@@ -4,2 +4,2 @@',
      '--- decremented',
      '\\ No newline at end of file',
      '+++ incremented',
      '\\ No newline at end of file',
    ].join('\r\n');

    const lines = parseUnifiedDiff(patch);
    expect(lines.map((line) => [line.kind, line.lineNumber, line.content])).toEqual([
      ['hunk', null, '@@ -4,2 +4,2 @@'],
      ['removed', 4, '-- decremented'],
      ['meta', null, '\\ No newline at end of file'],
      ['added', 4, '++ incremented'],
      ['meta', null, '\\ No newline at end of file'],
    ]);
  });

  it('returns an empty list for empty, whitespace-only, or header-only patches', () => {
    expect(parseUnifiedDiff('')).toEqual([]);
    expect(parseUnifiedDiff('   \n\n')).toEqual([]);
    expect(parseUnifiedDiff('diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n')).toEqual([]);
  });
});

describe('orderDiffNotes', () => {
  it('groups notes by fileOrder and sorts within each file by line, side, and creation time', () => {
    const notes: DiffNote[] = [
      makeNote({ id: 'b-1', file: 'src/b.ts', side: 'added', line: 5, createdAt: 100 }),
      makeNote({ id: 'a-add-2', file: 'src/a.ts', side: 'added', line: 10, createdAt: 300 }),
      makeNote({ id: 'a-rem', file: 'src/a.ts', side: 'removed', line: 10, createdAt: 400 }),
      makeNote({ id: 'a-add-1', file: 'src/a.ts', side: 'added', line: 10, createdAt: 200 }),
      makeNote({ id: 'a-ctx', file: 'src/a.ts', side: 'context', line: 10, createdAt: 500 }),
      makeNote({ id: 'extra', file: 'src/unlisted.ts', side: 'context', line: 1, createdAt: 50 }),
    ];

    const ordered = orderDiffNotes(notes, ['src/a.ts', 'src/b.ts']);
    expect(ordered.map((note) => note.id)).toEqual(['a-rem', 'a-ctx', 'a-add-1', 'a-add-2', 'b-1', 'extra']);
  });
});

describe('formatReviewNote', () => {
  it('returns trimmed summary text alone when there are no line notes, or empty string when both are blank', () => {
    expect(formatReviewNote({ summary: '  Stop at 99  ', notes: [], fileOrder: [], labels: labelsEn })).toBe(
      'Stop at 99'
    );
    expect(formatReviewNote({ summary: '   ', notes: [], fileOrder: [], labels: labelsEn })).toBe('');
  });

  it('formats notes without a leading blank line when summary text is empty', () => {
    const note = makeNote({
      id: '1',
      file: 'src/alarm.ts',
      side: 'added',
      line: 12,
      code: '  const max = 255;',
      text: '上限改为 99',
    });

    expect(formatReviewNote({ summary: '  ', notes: [note], fileOrder: ['src/alarm.ts'], labels: labelsZh })).toBe(
      ['行内意见', '1. src/alarm.ts:12 (新增)', '   > const max = 255;', '   上限改为 99'].join('\n')
    );
  });

  it('combines summary, blank line, and numbered notes grouped in file order with multiline indentation', () => {
    const notes: DiffNote[] = [
      makeNote({
        id: 'n1',
        file: 'src/b.ts',
        side: 'removed',
        line: 8,
        code: '  return fallback;',
        text: 'Keep fallback\nfor older meters',
        createdAt: 100,
      }),
      makeNote({
        id: 'n2',
        file: 'src/a.ts',
        side: 'added',
        line: 15,
        code: '  const max = 255;',
        text: 'Cap at 99',
        createdAt: 200,
      }),
      makeNote({
        id: 'n3',
        file: 'src/a.ts',
        side: 'context',
        line: 20,
        code: '   ',
        text: 'Handle empty branch',
        createdAt: 250,
      }),
    ];

    const composed = formatReviewNote({
      summary: 'Please address the comments below.',
      notes,
      fileOrder: ['src/a.ts', 'src/b.ts'],
      labels: labelsEn,
    });

    expect(composed).toBe(
      [
        'Please address the comments below.',
        '',
        'Line notes',
        '1. src/a.ts:15 (added)',
        '   > const max = 255;',
        '   Cap at 99',
        '2. src/a.ts:20 (context)',
        '   >',
        '   Handle empty branch',
        '3. src/b.ts:8 (removed)',
        '   > return fallback;',
        '   Keep fallback',
        '   for older meters',
      ].join('\n')
    );
  });
});

describe('diffNotesStorageKey', () => {
  it('builds a localStorage key scoped to team id and requirement key', () => {
    expect(diffNotesStorageKey('team-42', 'R3')).toBe('team-diff-notes:team-42:R3');
  });
});
