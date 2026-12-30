/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Where list and code differ, the manual says what the code does, and nobody is asked on the way.
 * The user looks at the differences when it is finished, in the app or in a workbook with a column
 * for the choice; what they choose otherwise, and which chapters they leave out, is written again.
 */

import { createHash } from 'crypto';
import { readSheets } from '../docLibrary/excel';
import { itemsOf, rowsFor, tableOf } from './checks';
import { onlyTypes } from './checks/variants';
import { tickColumns } from './list';
import { LABEL_LEVELS } from './office/sources';
import type { Chapter } from './office/template';
import { workbookEntries, type OutputSheet } from './office/workbook';
import { writeZip } from './office/zip';
import {
  CHOICES,
  isFromCode,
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
  /** What the manual does unless the user wants it otherwise. */
  suggested: Choice;
};

/**
 * The code wins: the manual has what it does, and nothing it lacks. What the code cannot tell stays
 * as the list has it. In the order the user gets to see them.
 */
const SUGGESTED: Record<DifferenceKind, Choice> = {
  differs: 'code',
  unsupported: 'code',
  cannot_tell: 'requirement',
  missing: 'omit',
  not_built: 'omit',
  extra: 'code',
  unclear: 'code',
  struck: 'omit',
};
const KINDS = Object.keys(SUGGESTED);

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
export const codeText = ({ value, cells }: CheckResult): string =>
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

/** The cells that tell a row from the others of its table, such as "51 XXX.XX A Current L1"; empty for other entries. */
export function rowName(run: ManualRun, ref: string): string {
  const table = tableOf(run, ref.split(':')[0]);
  const row = table?.rows.find((entry) => entry.ref === ref);
  if (!table || !row) return '';
  const { types } = tickColumns([table]);
  const cells = table.columns.flatMap((column, index) =>
    types.includes(column) || run.plan.types.includes(column) ? [] : [row.cells[index]?.trim()]
  );
  return cells.filter(Boolean).slice(0, 3).join(' ').slice(0, 80);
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

/** Where list and code do not agree, and what neither can tell. Without a list the code has nothing to disagree with. */
export function differences(run: ManualRun): Difference[] {
  return run.plan.modules.flatMap((module) => {
    const entry = (ref: string, kind: DifferenceKind, actual: string, evidence: Evidence[]): Difference => {
      const { title, text } = requirementText(run, ref);
      const { value, cells } = run.results[ref] ?? {};
      const choices = choicesFor(kind, Boolean(value || Object.keys(cells ?? {}).length));
      const suggested = SUGGESTED[kind];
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
          return unclear.has(ref) ? [entry(ref, 'unclear', actual, result.evidence)] : [];
        }
        return [entry(ref, result.verdict, actual, result.evidence)];
      }),
      ...run.extras
        .filter((extra) => extra.module === module.name && !isFromCode(run.plan))
        .map((extra) => ({
          ...entry(extra.id, extra.ref ? 'unsupported' : 'extra', extra.text, extra.evidence),
          ...(extra.ref ? { requirement: requirementText(run, extra.ref).text } : {}),
        })),
      ...[...items.filter((item) => item.struck && item.supported !== false), ...struckRows].map(({ ref }) =>
        entry(ref, 'struck', '', [])
      ),
      // Lines of the checklist that neither the code nor the list can answer.
      ...guideQuestions(run, module).flatMap(({ id }): Difference[] => {
        const open = (run.answers?.[id] ?? []).filter(({ state }) => state === 'unclear');
        if (open.length === 0) return [];
        // Asked in the same words of several, it is one question to the user.
        const asked = [...new Set(open.map(({ text }) => text))].map((text) => {
          const about = open.flatMap((answer) => (answer.text === text && answer.of ? [answer.of] : []));
          return about.length ? `${about.join(', ')}: ${text}` : text;
        });
        const actual = asked.join('\n');
        const evidence = open.flatMap((answer) => answer.evidence);
        return [{ ...entry(id, 'cannot_tell', actual, evidence), choices: ['omit', 'value'], suggested: 'omit' }];
      }),
    ];
  });
}

/** What the user sees of a difference, as a mark: the same mark needs no second look. */
const differenceMark = ({ kind, requirement, actual }: Difference): string =>
  createHash('sha1')
    .update(JSON.stringify([kind, requirement, actual]))
    .digest('base64')
    .slice(0, 12);

export const differenceMarks = (run: ManualRun): Record<string, string> =>
  Object.fromEntries(differences(run).map((entry) => [entry.ref, differenceMark(entry)]));

/** Differences the user has not looked at; in an update, only those that came up with it. */
export function newDifferences(run: ManualRun): Set<string> {
  const seen = (run.update ? run.update.seen : run.looked) ?? {};
  return new Set(
    Object.entries(differenceMarks(run)).flatMap(([ref, mark]): string[] => (seen[ref] === mark ? [] : [ref]))
  );
}

/** The differences as the user looks through them: what an update brought first, then by kind. */
export function sortedDifferences(run: ManualRun): Difference[] {
  const fresh = newDifferences(run);
  const place = ({ ref, kind }: Difference) => (fresh.has(ref) ? 0 : KINDS.length) + KINDS.indexOf(kind);
  return differences(run).toSorted((a, b) => place(a) - place(b));
}

/** What becomes of an entry: as the user chose, else as suggested; the code holds where nothing differs. */
export const choiceFor = (run: ManualRun, ref: string, known: ReadonlyMap<string, Difference>): Choice =>
  (known.has(ref) ? run.decisions?.[ref]?.choice : undefined) ?? known.get(ref)?.suggested ?? 'code';

export type Outcome =
  | {
      write: true;
      text: string;
      cells?: Record<string, string>;
      /** The types of the product it holds for, when not for all. */
      types?: string[];
    }
  | { write: false; reason: 'omitted' | 'absent' };

/** What an entry becomes in the manual. */
export function outcomeOf(run: ManualRun, ref: string, known: ReadonlyMap<string, Difference>): Outcome {
  const { text } = requirementText(run, ref);
  const difference = known.get(ref);
  const isRow = ref.includes(':');
  const forTypes = (cells?: Record<string, string>) => {
    const types = onlyTypes(run, ref, cells);
    return types ? { types } : {};
  };
  if (!difference) {
    const extra = run.extras.find(({ id }) => id === ref);
    return run.results[ref]?.verdict === 'absent'
      ? { write: false, reason: 'absent' }
      : { write: true, text: extra?.text ?? text, ...forTypes() };
  }
  const result = run.results[ref];
  const code = (result ? codeText(result) : difference.actual) || text;
  switch (choiceFor(run, ref, known)) {
    case 'omit':
      return { write: false, reason: 'omitted' };
    case 'requirement':
      // Which types have an entry is only known from the code, which does not count here.
      return { write: true, text, ...(isRow ? forTypes() : {}) };
    case 'value':
      return { write: true, text: run.decisions![ref].value, ...(isRow ? forTypes() : {}) };
    default:
      return {
        write: true,
        text: code,
        ...(result?.cells ? { cells: result.cells } : {}),
        ...forTypes(result?.cells),
      };
  }
}

export const differenceMap = (run: ManualRun): Map<string, Difference> =>
  new Map(differences(run).map((difference) => [difference.ref, difference]));

/** Written from the code alone: modules of which the code has nothing to tell, so there is no chapter to write. */
export function emptyModules(run: ManualRun): ManualModule[] {
  if (!isFromCode(run.plan)) return [];
  return run.plan.modules.filter((module) => {
    const questions = guideQuestions(run, module);
    if (questions.length === 0 || run.extras.some((extra) => extra.module === module.name)) return false;
    return questions.every(({ id, each }) => {
      if (run.decisions?.[id]?.choice === 'value') return false;
      const answers = run.answers?.[id] ?? [];
      // Where nothing was named, there is nothing to ask of each.
      return answers.length ? answers.every(({ state }) => state !== 'told') : each !== undefined;
    });
  });
}

/** The modules whose chapters are written: the user neither removed those nor keeps them as they are. */
export const writtenModules = (run: ManualRun): ManualModule[] => {
  const empty = new Set(emptyModules(run).map(({ name }) => name));
  return run.plan.modules.filter(
    ({ chapter, name }) =>
      run.chapters[chapter] === undefined && !run.removed_with?.includes(chapter) && !empty.has(name)
  );
};

/** The chapters the user can remove or keep; a manual of only some modules has no others. */
export const chaptersToDecide = (run: ManualRun, chapters: readonly Chapter[]): Chapter[] =>
  chapters.filter(
    ({ id, level }) =>
      run.plan.modules.some(({ chapter }) => chapter === id) || (!run.plan.only && level <= LABEL_LEVELS)
  );

/** Differences the user should look at in the finished manual; striking an entry out was their own choice. */
export const worthALook = (run: ManualRun): Difference[] => {
  // The user may know what the code does not tell, and then there is a chapter.
  const written = new Set([...writtenModules(run), ...emptyModules(run)].map(({ name }) => name));
  return differences(run).filter(({ module, kind }) => written.has(module) && kind !== 'struck');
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
  const rows = sortedDifferences(run);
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
        labels[run.decisions?.[row.ref]?.choice ?? row.suggested],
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
