/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * What the user decides once: the differences between list and code, and which chapters stay. They
 * get a workbook with a decision column; what it says decides what every entry becomes in the manual.
 */

import { createHash } from 'crypto';
import { readSheets } from '../docLibrary/excel';
import { itemsOf, rowsFor, tableOf } from './checks';
import { LABEL_LEVELS } from './office/sources';
import type { Chapter } from './office/template';
import { workbookEntries, type OutputSheet } from './office/workbook';
import { writeZip } from './office/zip';
import {
  CHOICES,
  type CheckResult,
  type Choice,
  type Decision,
  type Evidence,
  type GuideQuestion,
  type ManualModule,
  type ManualRun,
} from './types';

export type Translate = (key: string, values?: Record<string, string | number>) => string;

export type DifferenceKind =
  | 'differs'
  | 'not_built'
  | 'missing'
  | 'cannot_tell'
  /** In the code, not in the list. */
  | 'extra'
  /** The list says not supported, the build has it. */
  | 'unsupported'
  | 'struck'
  /** The list does not say whether it is supported. */
  | 'unclear';

export type Difference = {
  ref: string;
  module: string;
  title: string;
  requirement: string;
  kind: DifferenceKind;
  actual: string;
  evidence: Evidence[];
  /** What can be chosen: the code says nothing about an entry it lacks, nor the list about an extra. */
  choices: Choice[];
  /** What happens without a decision; null waits for the user. */
  suggested: Choice | null;
};

const choicesFor = (kind: DifferenceKind, known: boolean): Choice[] => {
  const without: Choice | null =
    kind === 'extra' || kind === 'unsupported'
      ? 'requirement'
      : kind === 'missing' || kind === 'not_built' || kind === 'struck' || (kind === 'cannot_tell' && !known)
        ? 'code'
        : null;
  return CHOICES.filter((choice) => choice !== without);
};

/** What the code does, for the manual; the note of an answer is only for the user who decides. */
const codeText = ({ value, cells }: CheckResult): string =>
  [
    value,
    Object.entries(cells ?? {})
      .map(([column, text]) => `${column}: ${text}`)
      .join('; '),
  ]
    .filter(Boolean)
    .join('\n');

/** The lines of the checklist for a module's chapter. */
export const guideQuestions = (run: ManualRun, module: ManualModule): GuideQuestion[] =>
  run.guides?.[module.chapter]?.questions ?? [];
const questionOf = (run: ManualRun, id: string): GuideQuestion | undefined =>
  Object.values(run.guides ?? {})
    .flatMap(({ questions }) => questions)
    .find((question) => question.id === id);

/** What the code does, apart from what the agent adds for the user who decides. */
export function foundFor(run: ManualRun, ref: string, actual: string): { code: string; note: string } {
  if (questionOf(run, ref)) return { code: '', note: actual };
  const result = run.results[ref];
  if (!result) return { code: actual, note: '' };
  return { code: codeText(result), note: [result.note, result.searched.join(', ')].filter(Boolean).join('\n') };
}

export type ChapterChoice = { id: string; label: string; module: string | null; byHand: boolean };

/** What an entry says, as the list has it. */
export function requirementText(run: ManualRun, ref: string): { title: string; text: string } {
  const item = run.list.items.find((entry) => entry.ref === ref);
  if (item) return { title: [item.id, item.title].filter(Boolean).join(' '), text: item.requirement || item.title };
  const extra = run.extras.find((entry) => entry.id === ref);
  if (extra) return { title: extra.title, text: '' };
  const question = questionOf(run, ref);
  if (question) return { title: question.text, text: '' };
  const table = tableOf(run, ref.split(':')[0]);
  const row = table?.rows.find((entry) => entry.ref === ref);
  if (!table || !row) return { title: ref, text: '' };
  return {
    title: table.title,
    text: table.columns
      .flatMap((column, index) => (row.cells[index] ? [`${column}: ${row.cells[index]}`] : []))
      .join('; '),
  };
}

/** Entries of a module's list and tables that this manual is about; struck-out ones when the user wants them. */
export const refsOf = (run: ManualRun, module: ManualRun['plan']['modules'][number]): string[] => {
  const wanted = (ref: string) => (run.decisions?.[ref]?.choice ?? 'omit') !== 'omit';
  return [
    ...itemsOf(run, module)
      .filter((item) => item.supported !== false && (!item.struck || wanted(item.ref)))
      .map((item) => item.ref),
    ...module.tables.flatMap((id) => {
      const table = tableOf(run, id);
      return table
        ? rowsFor(run, table, true)
            .filter((row) => !row.struck || wanted(row.ref))
            .map((row) => row.ref)
        : [];
    }),
  ];
};

export function differences(run: ManualRun): Difference[] {
  return run.plan.modules.flatMap((module) => {
    const entry = (
      ref: string,
      kind: DifferenceKind,
      actual: string,
      evidence: Evidence[],
      suggested: Choice | null
    ): Difference => {
      const { title, text } = requirementText(run, ref);
      const { value, cells } = run.results[ref] ?? {};
      const choices = choicesFor(kind, Boolean(value || Object.keys(cells ?? {}).length));
      return { ref, module: module.name, title, requirement: text, kind, actual, evidence, choices, suggested };
    };
    const items = itemsOf(run, module);
    const unclear = new Set(items.filter((item) => item.supported === null).map((item) => item.ref));
    const struckRows = module.tables.flatMap((id) => {
      const table = tableOf(run, id);
      return table ? rowsFor(run, table, true).filter((row) => row.struck) : [];
    });
    return [
      ...refsOf(run, module).flatMap((ref) => {
        const result = run.results[ref];
        if (!result) return [];
        const actual = [codeText(result), result.note, result.searched.join(', ')].filter(Boolean).join('\n');
        if (result.verdict === 'absent') return [];
        if (result.verdict === 'match') {
          return unclear.has(ref) ? [entry(ref, 'unclear', actual, result.evidence, null)] : [];
        }
        const waits = result.verdict === 'differs' || result.verdict === 'cannot_tell';
        return [entry(ref, result.verdict, actual, result.evidence, waits ? null : 'omit')];
      }),
      ...run.extras
        .filter((extra) => extra.module === module.name)
        .map((extra) => ({
          ...entry(extra.id, extra.ref ? 'unsupported' : 'extra', extra.text, extra.evidence, null),
          ...(extra.ref ? { requirement: requirementText(run, extra.ref).text } : {}),
        })),
      ...[...items.filter((item) => item.struck && item.supported !== false), ...struckRows].map(({ ref }) =>
        entry(ref, 'struck', '', [], 'omit')
      ),
      // Lines of the checklist that neither the code nor the list can answer.
      ...guideQuestions(run, module).flatMap(({ id }): Difference[] => {
        const open = (run.answers?.[id] ?? []).filter(({ state }) => state === 'unclear');
        if (open.length === 0) return [];
        const actual = open.map(({ of, text }) => (of ? `${of}: ${text}` : text)).join('\n');
        const evidence = open.flatMap((answer) => answer.evidence);
        return [{ ...entry(id, 'cannot_tell', actual, evidence, null), choices: ['omit', 'value'] }];
      }),
    ];
  });
}

/** What the user sees of a difference, as a mark: the same mark needs no second decision. */
export const differenceMark = ({ kind, requirement, actual }: Difference): string =>
  createHash('sha1')
    .update(JSON.stringify([kind, requirement, actual]))
    .digest('base64')
    .slice(0, 12);

/** Differences that came up in the update in work. */
export const newDifferences = (run: ManualRun): Set<string> =>
  new Set(
    run.update
      ? differences(run)
          .filter((difference) => run.update!.seen[difference.ref] !== differenceMark(difference))
          .map(({ ref }) => ref)
      : []
  );

/** Whether the user has to decide before anything is written; an update only asks about what is new. */
export const waitsForUser = (run: ManualRun): boolean =>
  !run.decisions || Boolean(run.update && !run.update.asked && (run.update.emptied.length || newDifferences(run).size));

export type Outcome =
  | { write: true; text: string; cells?: Record<string, string>; conflict?: { requirement: string; code: string } }
  | { write: false; reason: DifferenceKind | 'omitted' | 'absent' };

/** What an entry becomes in the manual. An open difference shows both values: this is a draft then. */
export function outcomeOf(run: ManualRun, ref: string, known: ReadonlyMap<string, Difference>): Outcome {
  const { text } = requirementText(run, ref);
  const difference = known.get(ref);
  if (!difference)
    return run.results[ref]?.verdict === 'absent' ? { write: false, reason: 'absent' } : { write: true, text };
  const result = run.results[ref];
  const code = (result ? codeText(result) : difference.actual) || text;
  const decision = run.decisions?.[ref] ?? (difference.suggested ? { choice: difference.suggested, value: '' } : null);
  switch (decision?.choice) {
    case 'omit':
      return { write: false, reason: 'omitted' };
    case 'requirement':
      return { write: true, text };
    case 'value':
      return { write: true, text: decision.value };
    case 'code':
      return { write: true, text: code, ...(result?.cells ? { cells: result.cells } : {}) };
    default:
      return difference.kind === 'differs'
        ? { write: true, text, conflict: { requirement: text, code } }
        : { write: false, reason: difference.kind };
  }
}

export const differenceMap = (run: ManualRun): Map<string, Difference> =>
  new Map(differences(run).map((difference) => [difference.ref, difference]));

/** The modules whose chapters are written: the user neither removed those nor keeps them as they are. */
export const writtenModules = (run: ManualRun): ManualModule[] =>
  run.plan.modules.filter(({ chapter }) => run.chapters[chapter] === undefined && !run.removed_with?.includes(chapter));

/** The chapters the user can remove or keep; a manual of only some modules has no others. */
export const chaptersToDecide = (run: ManualRun, chapters: readonly Chapter[]): Chapter[] =>
  chapters.filter(
    ({ id, level }) =>
      run.plan.modules.some(({ chapter }) => chapter === id) || (!run.plan.only && level <= LABEL_LEVELS)
  );

/** Differences nobody decided that show in the manual: with any left, it stays a draft. */
export const undecided = (run: ManualRun): Difference[] => {
  const written = new Set(writtenModules(run).map(({ name }) => name));
  return differences(run).filter(
    ({ ref, module, suggested }) => written.has(module) && !suggested && !run.decisions?.[ref]
  );
};

const KEY = 'team.workbench.docs.manualRun';
export const evidenceText = (evidence: readonly Evidence[]): string =>
  evidence.map(({ file, line, seen }) => `${file}:${line}  ${seen}`).join('\n');

const choiceLabels = (t: Translate): Record<Choice, string> =>
  Object.fromEntries(CHOICES.map((choice) => [choice, t(`${KEY}.choice.${choice}`)])) as Record<Choice, string>;

/** The conditions around the cited code, with what the build makes of them. */
export function conditionSheet(run: ManualRun, t: Translate): OutputSheet {
  const found = new Map<string, { condition: string; on: boolean; places: Set<string> }>();
  const answers = Object.values(run.answers ?? {}).flat();
  const all = [...Object.values(run.results), ...run.extras, ...answers].flatMap((entry) => entry.evidence);
  for (const { condition: written, compiled: state, leftOut, file, line } of all) {
    // Code the linker dropped is as little in the product as code left out by a condition.
    const condition = leftOut ? t(`${KEY}.leftOut`, { name: leftOut }) : written;
    const compiled = leftOut ? 'skipped' : state;
    if (!condition || (compiled !== 'compiled' && compiled !== 'skipped')) continue;
    const key = `${compiled}\n${condition}`;
    const entry = found.get(key) ?? { condition, on: compiled === 'compiled', places: new Set<string>() };
    entry.places.add(`${file}:${line}`);
    found.set(key, entry);
  }
  return {
    name: t(`${KEY}.sheet.conditions`),
    columns: [
      { title: t(`${KEY}.column.condition`), width: 50 },
      { title: t(`${KEY}.column.compiled`), width: 12 },
      { title: t(`${KEY}.column.evidence`), width: 60 },
    ],
    rows: [...found.values()]
      .toSorted((a, b) => Number(a.on) - Number(b.on))
      .map(({ condition, on, places }) => [condition, t(`${KEY}.${on ? 'on' : 'off'}`), [...places].join('\n')]),
  };
}

export async function writeConfirmation(
  run: ManualRun,
  file: string,
  chapters: readonly ChapterChoice[],
  t: Translate
): Promise<void> {
  const labels = choiceLabels(t);
  const fresh = newDifferences(run);
  const urgency = ({ ref, suggested }: Difference) => (fresh.has(ref) ? 0 : 2) + Number(suggested !== null);
  const rows = differences(run).toSorted((a, b) => urgency(a) - urgency(b));
  const decidedText = ({ ref, suggested }: Difference): string => {
    const choice = run.decisions?.[ref]?.choice ?? suggested;
    return choice ? labels[choice] : '';
  };
  const chapterChoices = [t(`${KEY}.chapter.keep`), t(`${KEY}.chapter.delete`)];
  const sheets: OutputSheet[] = [
    {
      name: t(`${KEY}.sheet.differences`),
      columns: [
        { title: t(`${KEY}.column.ref`), width: 10 },
        { title: t(`${KEY}.column.module`), width: 14 },
        { title: t(`${KEY}.column.title`), width: 26 },
        { title: t(`${KEY}.column.requirement`), width: 46 },
        { title: t(`${KEY}.column.actual`), width: 46 },
        { title: t(`${KEY}.column.verdict`), width: 16 },
        { title: t(`${KEY}.column.evidence`), width: 44 },
        { title: t(`${KEY}.column.choice`), width: 16, choices: Object.values(labels), input: true },
        { title: t(`${KEY}.column.value`), width: 34, input: true },
        ...(run.update ? [{ title: t(`${KEY}.column.new`), width: 10 }] : []),
      ],
      rows: rows.map((row) => [
        row.ref,
        row.module,
        row.title,
        row.requirement,
        row.actual,
        t(`${KEY}.kind.${row.kind}`),
        evidenceText(row.evidence),
        decidedText(row),
        run.decisions?.[row.ref]?.value ?? '',
        ...(run.update ? [fresh.has(row.ref) ? t(`${KEY}.isNew`) : ''] : []),
      ]),
    },
    {
      name: t(`${KEY}.sheet.chapters`),
      columns: [
        { title: t(`${KEY}.column.chapter`), width: 10 },
        { title: t(`${KEY}.column.title`), width: 50 },
        { title: t(`${KEY}.column.source`), width: 30 },
        { title: t(`${KEY}.column.choice`), width: 16, choices: chapterChoices, input: true },
      ],
      rows: chapters.map(({ id, label, module, byHand }) => [
        id,
        label,
        module
          ? t(`${KEY}.chapter.generated`, { module })
          : t(byHand ? `${KEY}.chapter.by_hand` : `${KEY}.chapter.fixed`),
        run.chapters[id] ? t(`${KEY}.chapter.${run.chapters[id]}`) : '',
      ]),
    },
    conditionSheet(run, t),
  ];
  await writeZip(file, workbookEntries(sheets));
}

export type ReadDecisions = {
  decisions: Record<string, Decision>;
  chapters: Record<string, 'keep' | 'delete'>;
  problems: string[];
};

/** Reads the workbook back. Columns are found by title, so moved or added ones do no harm. */
export async function readConfirmation(run: ManualRun, file: string, t: Translate): Promise<ReadDecisions> {
  const sheets = await readSheets(file);
  const labels = choiceLabels(t);
  const known = differenceMap(run);
  const out: ReadDecisions = { decisions: {}, chapters: {}, problems: [] };
  const table = (name: string, titles: string[]) => {
    const rows = sheets.find((sheet) => sheet.name === name)?.rows ?? [];
    const header = rows.findIndex((row) => titles.every((title) => row.cells.includes(title)));
    if (header < 0) return null;
    const columns = titles.map((title) => rows[header].cells.indexOf(title));
    return rows.slice(header + 1).map((row) => columns.map((column) => (row.cells[column] ?? '').trim()));
  };
  const rows = table(t(`${KEY}.sheet.differences`), [
    t(`${KEY}.column.ref`),
    t(`${KEY}.column.choice`),
    t(`${KEY}.column.value`),
  ]);
  if (!rows) return { ...out, problems: [`no sheet "${t(`${KEY}.sheet.differences`)}" with the decision columns`] };
  for (const [ref, word, value] of rows) {
    if (!known.has(ref) || (!word && !value)) continue;
    const choice = word
      ? CHOICES.find((entry) => labels[entry] === word || entry === word.toLowerCase())
      : ('value' as const);
    if (!choice) out.problems.push(`${ref}: "${word}" is not one of ${Object.values(labels).join(', ')}`);
    else if (!known.get(ref)!.choices.includes(choice)) {
      const { choices, kind } = known.get(ref)!;
      const possible = choices.map((entry) => `"${labels[entry]}"`).join(', ');
      out.problems.push(
        `${ref}: "${labels[choice]}" says nothing here (${t(`${KEY}.kind.${kind}`)}); choose ${possible}`
      );
    } else if (choice === 'value' && !value) out.problems.push(`${ref}: no value given`);
    else if (choice !== 'value' && value) {
      out.problems.push(`${ref}: a text is given, but the choice is "${labels[choice]}", not "${labels.value}"`);
    } else out.decisions[ref] = { choice, value };
  }
  const chapterRows = table(t(`${KEY}.sheet.chapters`), [t(`${KEY}.column.chapter`), t(`${KEY}.column.choice`)]) ?? [];
  for (const [id, word] of chapterRows) {
    if (word === t(`${KEY}.chapter.keep`)) out.chapters[id] = 'keep';
    else if (word === t(`${KEY}.chapter.delete`)) out.chapters[id] = 'delete';
    else if (word) out.problems.push(`${id}: "${word}" is not a choice for a chapter`);
  }
  return out;
}
