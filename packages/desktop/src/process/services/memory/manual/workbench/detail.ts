/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** A manual in work in all its parts: what was asked of the code, what it answered, and what is written. */

import type { ManualBlock, ManualDetail, ManualPart, ManualPoint } from '@/common/types/todo/manualRun';
import { checkUnits, type CheckUnit } from '../checks';
import { openQuestions } from '../checks/answers';
import {
  codeText,
  emptyModules,
  guideQuestions,
  refsOf,
  requirementText,
  rowName,
  writtenModules,
} from '../confirmation';
import { cellRuns, type Content, type Run } from '../office/text/content';
import type { FilledTable } from '../office/word';
import type { Evidence, GuideQuestion, ManualModule, ManualRun, Verdict } from '../types';

const STATE_OF: Record<Verdict, ManualPoint['state']> = {
  match: 'told',
  absent: 'none',
  differs: 'differs',
  not_built: 'differs',
  missing: 'differs',
  cannot_tell: 'unclear',
};
/** Of several answers to one line, the one that says most about it. */
const STATES: ManualPoint['state'][] = ['told', 'unclear', 'none', 'hardware'];

const placesOf = (evidence: readonly Evidence[]) => evidence.map(({ file, line, seen }) => ({ file, line, seen }));

/** Null for a question about each of something the product has none of: it is never asked. */
function questionPoint(run: ManualRun, question: GuideQuestion): ManualPoint | null {
  const { id, text } = question;
  const answers = run.answers?.[id] ?? [];
  const isOpen = openQuestions(run, [question]).length > 0;
  if (!isOpen && answers.length === 0) return null;
  return {
    id,
    text,
    state: isOpen ? 'open' : (STATES.find((state) => answers.some((answer) => answer.state === state)) ?? 'open'),
    answers: answers.map(({ of = '', names = [], text: says, evidence }) => ({
      of,
      text: [names.join('、'), says].filter(Boolean).join('\n'),
      places: placesOf(evidence),
    })),
  };
}

function entryPoint(run: ManualRun, ref: string): ManualPoint {
  const { title } = requirementText(run, ref);
  const result = run.results[ref];
  const text = [title, rowName(run, ref)].filter(Boolean).join(' · ');
  if (!result) return { id: ref, text, state: 'open', answers: [] };
  const says = [codeText(result), ...Object.values(result.details ?? {})].filter(Boolean).join('\n');
  return {
    id: ref,
    text,
    state: STATE_OF[result.verdict],
    answers: [{ of: '', text: says || result.note, places: placesOf(result.evidence) }],
  };
}

/** Everything a module is asked about, the entries of the list first. */
const pointsOf = (run: ManualRun, module: ManualModule): ManualPoint[] => [
  ...refsOf(run, module).map((ref) => entryPoint(run, ref)),
  ...run.extras
    .filter((extra) => extra.module === module.name)
    .map(({ id, title, text, evidence }): ManualPoint => {
      return { id, text: title, state: 'told', answers: [{ of: '', text, places: placesOf(evidence) }] };
    }),
  ...guideQuestions(run, module)
    .map((question) => questionPoint(run, question))
    .filter((point) => point !== null),
];

/** A reference shows what it names: the numbers come with the finished file. */
const wordsOf = ({ text, ref }: Run): string => (ref ? `“${ref}”` : text);
const plainRuns = (runs: readonly Run[]) =>
  runs.map((run) => ({
    text: wordsOf(run),
    ...(run.bold ? { bold: true } : {}),
    ...(run.italic ? { italic: true } : {}),
  }));
const cellText = (cell: string): string => cellRuns(cell).map(wordsOf).join('');

/** A written chapter as it can be shown. */
export function blocksOf(content: readonly Content[], tables: Record<string, FilledTable>): ManualBlock[] {
  const counted = new Map<string, number>();
  return content.flatMap((part): ManualBlock[] => {
    switch (part.kind) {
      case 'heading':
        return [part];
      case 'item': {
        const { list, level, ordered, start, runs } = part;
        const key = `${list} ${level}`;
        const number = (counted.get(key) ?? start - 1) + 1;
        counted.set(key, number);
        return [{ kind: 'item', level, runs: plainRuns(runs), ...(ordered ? { mark: `${number}.` } : {}) }];
      }
      case 'para':
      case 'note':
        return [{ kind: part.kind, runs: plainRuns(part.runs) }];
      case 'table': {
        const [columns = [], ...rows] = part.rows.map((row) => row.map(cellText));
        return [{ kind: 'table', caption: part.caption, columns, rows }];
      }
      case 'filled': {
        const table = tables[part.name];
        if (!table) return [];
        const rows = table.rows.map((row) => row.map(cellText));
        return [{ kind: 'table', caption: part.caption, columns: table.columns, rows }];
      }
      case 'new_figure':
        return [{ kind: 'picture', caption: part.caption || part.shows }];
      default:
        return [{ kind: 'picture', caption: part.caption }];
    }
  });
}

/** What a piece of the check looks for, by the ids of its points. */
export const pointsIn = ({ refs, unsupported, questions }: CheckUnit): string[] => [
  ...refs,
  ...unsupported,
  ...questions.map(({ id }) => id),
];

export type DetailChapter = {
  title: string;
  ready: { content: Content[]; tables: Record<string, FilledTable>; problems: string[] } | null;
};

/** `chapterFor`: the title of a module's chapter and its text as far as there is one. */
export function detailOf(
  run: ManualRun,
  stamp: string,
  chapterFor: (module: ManualModule) => DetailChapter
): ManualDetail {
  const units = checkUnits(run);
  const open = units.filter(({ id }) => !run.units_done.includes(id));
  const empty = new Set(emptyModules(run).map(({ chapter }) => chapter));
  const written = new Set(writtenModules(run).map(({ chapter }) => chapter));
  const parts = run.plan.modules
    // Chapters the user removed or keeps as they are take no more work.
    .filter(({ chapter }) => written.has(chapter) || empty.has(chapter))
    .map((module): ManualPart => {
      const { title, ready } = chapterFor(module);
      const text = run.written[module.chapter];
      const needs = (): ManualPart['needs'] => {
        if (open.some((unit) => unit.module.chapter === module.chapter)) return 'check';
        if (empty.has(module.chapter)) return 'empty';
        if (!text || !ready || ready.problems.length > 0) return 'write';
        return run.plan.review && !text.review ? 'review' : 'nothing';
      };
      return {
        id: module.chapter,
        title,
        module: module.name,
        needs: needs(),
        points: pointsOf(run, module),
        blocks: ready ? blocksOf(ready.content, ready.tables) : [],
        remarks: Array.isArray(text?.review) ? text.review : [],
      };
    });
  const [unit] = open;
  if (unit) return { stamp, parts, now: { part: unit.module.chapter, points: pointsIn(unit) } };
  const next = parts.find(({ needs }) => needs === 'write' || needs === 'review');
  return { stamp, parts, now: next ? { part: next.id, points: [] } : null };
}
