/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Checking the list against the code: the list is cut into pieces an agent can finish in one go,
 * and what it hands in is only kept when the evidence holds: the file has that text on that line,
 * and the line is compiled when the answer says that the feature is there.
 */

import { z } from 'zod';
import { expandRefs, rowApplies } from '../list';
import {
  DETAILS,
  isFromCode,
  VERDICTS,
  type CheckResult,
  type Details,
  type DetailTable,
  type ExtraFeature,
  type GuideQuestion,
  type ManualModule,
  type ManualRun,
} from '../types';
import type { ChangedPlace } from '../update/codeChanges';
import { conditionOf, createEvidenceCheck, evidenceSchema, isOff, issueText, type CompiledLines } from './evidence';
import { codeInAnswer } from './leaks';
import { onlyTypes, readTicks, readTypes } from './variants';

export type CheckUnit = {
  id: string;
  module: ManualModule;
  /** Entries to answer, each once. */
  refs: string[];
  /** Entries the list says are not supported: only those the build has after all are reported. */
  unsupported: string[];
  /** Update: features reported beyond the list before, to be reported again when they are still there. */
  extras: ExtraFeature[];
  /** Update: new and changed code to look through; such a unit belongs to no module. */
  places: ChangedPlace[];
  /** Lines of the chapter's checklist to answer. */
  questions: GuideQuestion[];
  /**
   * The chapters for which to report what no checklist asked: of a few chapters each along with its
   * last lines, of many all at once by a unit that belongs to no module.
   */
  rest: string[];
};

const UNIT_ITEMS = 20;
const UNIT_ROWS = 40;
const UNIT_UNSUPPORTED = 60;
const UNIT_PLACES = 60;
const UNIT_QUESTIONS = 8;
const UNIT_CHARS = 9000;
/** Smaller pieces are not worth a chat of their own. */
const LEAST_ITEMS = 5;
const LEAST_QUESTIONS = 3;
/** Asked once, when all else is answered. */
export const REST_UNIT = 'check-0-0';
/**
 * From this many chapters on, what else there is gets a piece of its own. That piece reads much of the
 * code again, which takes as long as a chapter: too long for a manual of a few.
 */
const REST_ALONE = 5;

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

export const itemsOf = (run: ManualRun, module: ManualModule) =>
  run.list.items.filter((item) => module.from.some((name) => same(name, item.module)));

export const tableOf = (run: ManualRun, id: string): DetailTable | undefined =>
  run.list.tables.find((table) => table.id === id);

/** The rows of a table for this manual's types, struck-out ones left out unless asked for. */
export const rowsFor = (run: ManualRun, table: DetailTable, struck = false) =>
  table.rows.filter((row) => (struck || !row.struck) && rowApplies(table, row.cells, run.plan.types));

function chunks<T>(entries: readonly T[], most: number, size: (entry: T) => number): T[][] {
  const out: T[][] = [];
  let used = 0;
  for (const entry of entries) {
    const last = out.at(-1);
    const chars = size(entry);
    if (last && last.length < most && used + chars <= UNIT_CHARS) {
      last.push(entry);
      used += chars;
    } else {
      out.push([entry]);
      used = chars;
    }
  }
  return out;
}

/** Lines of a checklist in pieces; what is asked of each of several things stays with the line that names them. */
function questionPieces(questions: readonly GuideQuestion[], most: number): GuideQuestion[][] {
  const groups: GuideQuestion[][] = [];
  for (const question of questions) {
    if (question.each && groups.length) groups.at(-1)!.push(question);
    else groups.push([question]);
  }
  const out: GuideQuestion[][] = [];
  for (const group of groups) {
    const last = out.at(-1);
    if (last && last.length + group.length <= most) last.push(...group);
    else out.push([...group]);
  }
  return out;
}

const NOTHING = {
  refs: [] as string[],
  unsupported: [] as string[],
  extras: [] as ExtraFeature[],
  places: [] as ChangedPlace[],
  questions: [] as GuideQuestion[],
  rest: [] as string[],
};

/** Whether an entry is to be checked: during an update only those it looks at again. */
const dueIn =
  ({ update }: ManualRun) =>
  ({ ref }: { ref: string }): boolean =>
    !update || update.recheck[ref] !== undefined;

/** What is to be checked of each module. */
function workOf(run: ManualRun) {
  const { update } = run;
  const isDue = dueIn(run);
  return run.plan.modules.map((module) => ({
    module,
    items: itemsOf(run, module).filter(isDue),
    questions: (run.guides?.[module.chapter]?.questions ?? []).filter(
      // When the names are given again, what is asked of each of them may have to be answered too.
      ({ id, each = '' }) => !update || update.questions?.[id] !== undefined || update.questions?.[each] !== undefined
    ),
  }));
}

/** How many chats there are for each module: with few modules several work on the same one. */
export function chatsEach(run: ManualRun, work = workOf(run)): number {
  const busy = work.filter(({ items, questions }) => items.length + questions.length > 0).length;
  return Math.ceil((run.chats ?? 1) / Math.max(1, busy));
}

/** The work of checking in pieces. */
export function checkUnits(run: ManualRun): CheckUnit[] {
  const { update } = run;
  const isDue = dueIn(run);
  const work = workOf(run);
  // Few modules are cut finer, so that there is something to do for every chat.
  const share = chatsEach(run, work);
  const sizeFor = (count: number, least: number, most: number): number =>
    Math.min(most, Math.max(least, Math.ceil(count / share)));
  const units = work.flatMap(({ module, items, questions }, index) => {
    const asked = items.filter((item) => item.supported !== false && !item.struck);
    const isCut = isFromCode(run.plan) || share > 1;
    const pieces: Omit<CheckUnit, 'id'>[] = [
      ...chunks(
        asked,
        sizeFor(asked.length, LEAST_ITEMS, UNIT_ITEMS),
        (item) => item.title.length + item.requirement.length + item.notes.length
      ).map((part) => ({ ...NOTHING, module, refs: part.map((item) => item.ref) })),
      ...module.tables.flatMap((id) => {
        const table = tableOf(run, id);
        return table
          ? chunks(rowsFor(run, table).filter(isDue), UNIT_ROWS, (row) => row.cells.join('').length).map((part) => ({
              ...NOTHING,
              module,
              refs: part.map((row) => row.ref),
            }))
          : [];
      }),
      ...chunks(
        items.filter((item) => item.supported === false),
        UNIT_UNSUPPORTED,
        (item) => item.title.length + item.requirement.length
      ).map((part) => ({ ...NOTHING, module, unsupported: part.map((item) => item.ref) })),
      ...chunks(
        (update?.extras ?? []).filter((extra) => extra.module === module.name),
        UNIT_ITEMS,
        (extra) => extra.title.length + extra.text.length
      ).map((part) => ({ ...NOTHING, module, extras: part })),
      // Last, when the entries have shown what there is. Without any, the lines are all the work there is.
      ...(isCut
        ? questionPieces(questions, sizeFor(questions.length, LEAST_QUESTIONS, UNIT_QUESTIONS))
        : questions.length
          ? [questions]
          : []
      ).map((part) => ({
        ...NOTHING,
        module,
        questions: part,
      })),
    ];
    return pieces.map((piece, at) => ({ id: `check-${index + 1}-${at + 1}`, ...piece }));
  });
  const module = { name: '', from: [], tables: run.list.tables.map(({ id }) => id), chapter: '' } as ManualModule;
  const changed = chunks(update?.places ?? [], UNIT_PLACES, ({ file, name }) => file.length + name.length);
  const rest = (run.rest ?? []).filter((id) => run.plan.modules.some(({ chapter }) => chapter === id));
  // Who answers the last lines of a chapter has just read its code.
  const alone = rest.filter((chapter) => {
    const last = units.findLast((unit) => unit.module.chapter === chapter && unit.questions.length > 0);
    if (rest.length >= REST_ALONE || !last) return true;
    last.rest = [chapter];
    return false;
  });
  return [
    ...units,
    ...changed.map((places, at) => ({ id: `check-0-${at + 1}`, ...NOTHING, module, places })),
    ...(alone.length > 0 ? [{ id: REST_UNIT, ...NOTHING, module, rest: alone }] : []),
  ];
}

/** The chapters for which nobody has told yet what else there is. */
export const openRest = (run: ManualRun): string[] =>
  checkUnits(run).flatMap(({ id, rest }) => (run.units_done.includes(id) ? [] : rest));

/** Models give a number or a list where one text is meant. */
const detailSchema = z
  .union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))])
  .nullish()
  .transform((value) => [value ?? ''].flat().join('; ').trim().slice(0, 1500));
const detailsSchema = z
  .object(Object.fromEntries(DETAILS.map((name) => [name, detailSchema])))
  .transform((given) => Object.fromEntries(Object.entries(given).filter(([, text]) => text)) as Details);
/** Types of the product, one or several. */
export const typesSchema = z
  .union([z.string(), z.array(z.string().max(60)).max(20)])
  .nullish()
  .transform((value) => [value ?? []].flat());
const resultSchema = z.object({
  refs: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  /** `unchanged`, in an update: the answer from before still holds. */
  verdict: z.enum([...VERDICTS, 'unchanged']),
  value: z.string().trim().max(4000).default(''),
  cells: z.record(z.string(), z.string().max(2000)).optional(),
  evidence: z.array(evidenceSchema).max(20).default([]),
  searched: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  note: z.string().trim().max(2000).default(''),
  details: detailsSchema.optional(),
  types: typesSchema,
});
/** Models give what a table row says as {column: text}, in value as well as in cells. */
const withCells = (entry: unknown): unknown => {
  const { value, cells, ...rest } = (entry ?? {}) as Record<string, unknown>;
  return value && typeof value === 'object' && !Array.isArray(value) && cells === undefined
    ? { ...rest, cells: value }
    : entry;
};
const extraSchema = z.object({
  /** An earlier extra feature that is still there; what is left out stays as it was. */
  id: z.string().trim().max(20).optional(),
  module: z.string().trim().max(100).optional(),
  title: z.string().trim().max(300).default(''),
  text: z.string().trim().max(4000).default(''),
  ref: z.string().trim().max(40).optional(),
  row: z.object({ after: z.string().trim().min(1), cells: z.record(z.string(), z.string().max(2000)) }).optional(),
  types: typesSchema,
  evidence: z.array(evidenceSchema).min(1).max(20),
});
const checkSchema = z.object({
  results: z.array(z.unknown()).default([]),
  extra: z.array(z.unknown()).default([]),
});

/** An entry of the main sheet has no columns. */
const NO_TABLE: DetailTable = { id: '', sheet: '', title: '', columns: [], marks: [], rows: [] };
const sameTypes = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((type) => b.includes(type));
const ticksIn = ({ marks }: DetailTable, cells: Record<string, string>, types: readonly string[]) =>
  Object.fromEntries(Object.entries(cells).filter(([column]) => marks.includes(column) && types.includes(column)));

/** `saved`: the entries and extra features that were kept. */
export type Accepted = { saved: string[]; extras: string[]; problems: string[]; open: string[] };

/** Keeps what holds, and says what does not. Answering an entry again replaces its answer. */
export async function acceptCheck(
  run: ManualRun,
  unit: CheckUnit,
  data: unknown,
  workspace: string,
  compiled: CompiledLines
): Promise<Accepted> {
  const problems: string[] = [];
  const parsed = checkSchema.safeParse(data);
  if (!parsed.success)
    return { saved: [], extras: [], problems: ['Send {"results": [...], "extra": [...]}.'], open: unit.refs };
  // Without it a feature known from before would be gone, though nobody said so.
  if (unit.refs.length === 0 && !Array.isArray((data as { extra?: unknown }).extra)) {
    const text = 'This unit takes "extra": a list, empty when there is nothing to report.';
    return { saved: [], extras: [], problems: [text], open: [] };
  }
  const evidenceFor = createEvidenceCheck(workspace, compiled);
  // Changed code can bring any feature that the list says is not supported.
  const unsupported = unit.places.length
    ? run.list.items.filter((item) => item.supported === false).map(({ ref }) => ref)
    : unit.unsupported;
  const known = [...unit.refs, ...unsupported];

  const saved: string[] = [];
  for (const [index, entry] of parsed.data.results.entries()) {
    const result = resultSchema.safeParse(withCells(entry));
    if (!result.success) {
      problems.push(`results[${index}]: ${issueText(result.error)}`);
      continue;
    }
    const { refs: given, evidence, ...data } = result.data;
    const { refs, unknown } = expandRefs([given].flat(), unit.refs);
    const label = [given].flat().join(', ');
    if (unknown.length) problems.push(`${unknown.join(', ')}: not in this unit`);
    if (refs.length === 0) continue;
    // oxlint-disable-next-line no-await-in-loop -- the sources read for one entry serve the next
    const { found, wrong } = await evidenceFor(evidence);
    const table = tableOf(run, refs[0].split(':')[0]);
    if (data.verdict === 'unchanged') {
      const without = refs.filter((ref) => !run.update?.before[ref]?.result);
      if (without.length) {
        problems.push(`${without.join(', ')}: has no earlier answer; give another verdict`);
        continue;
      }
    }
    const { shared, types: allTypes } = run.plan;
    const named = readTypes(run, shared ? data.types : []);
    const ticks = readTicks(table ?? NO_TABLE, data.cells ?? {}, allTypes);
    const hasTypes = Boolean(shared && table?.marks.some((column) => allTypes.includes(column)));
    const answers = refs.map((ref): Omit<CheckResult, 'evidence'> => {
      const { verdict, searched, details, types: _types, cells, ...rest } = data;
      if (verdict !== 'unchanged') {
        const kept = !table && details && Object.keys(details).length ? { details } : {};
        const some = !hasTypes && named.types.length > 0 && !named.all ? { types: named.types } : {};
        const read = cells ? { cells: shared ? ticks.cells : cells } : {};
        return { ...rest, ...read, ...kept, ...some, verdict, searched } as Omit<CheckResult, 'evidence'>;
      }
      const { evidence: _evidence, ...before } = run.update!.before[ref].result!;
      return { ...before, searched: searched.length ? searched : before.searched };
    });
    const reasonsFor = ({ cells, ...answer }: Omit<CheckResult, 'evidence'>, at: number): string[] => {
      const odd = Object.keys(cells ?? {}).filter((column) => !table?.columns.includes(column));
      const present = answer.verdict === 'match' || answer.verdict === 'differs';
      const off = found.find(isOff);
      const have = hasTypes ? onlyTypes(run, refs[at], cells) : (answer.types ?? null);
      // The build is that of one type: what another one has is left out of it.
      const isElsewhere =
        Boolean(have?.length || named.types.length) ||
        Boolean(shared && answer.details?.by_type && found.some((entry) => !isOff(entry)));
      return [
        ...wrong,
        ...(odd.length ? [`cells: no column ${odd.join(', ')}`] : []),
        ...(named.strange.length
          ? [`types ${named.strange.join(', ')}: the types of this product are ${allTypes.join(', ')}`]
          : []),
        ...(shared && ticks.odd.length ? [`cells ${ticks.odd.join(', ')}: √ or ×, whether this type has the row`] : []),
        ...(present && have?.length === 0
          ? ['no type of the product has it then: answer not_built or missing, or tick the types that have it']
          : []),
        ...(hasTypes && named.types.length > 0 && !named.all && !sameTypes(named.types, have ?? allTypes)
          ? [
              `the list ticks this row for ${(have ?? allTypes).join(', ')}: when that is wrong, the verdict is differs with cells for the columns of the types`,
            ]
          : []),
        ...((present || answer.verdict === 'not_built') && found.length === 0 && !wrong.length
          ? ['give evidence: file, line and the text seen there']
          : []),
        // A declaration in a header is compiled even where the code behind it is left out.
        ...(off && !isElsewhere && (answer.verdict === 'match' || (answer.verdict === 'differs' && found.every(isOff)))
          ? [
              `${conditionOf(off)}: cite only code that is compiled, or answer not_built${shared ? '; when another type of the product has it, name the types that have it in types' : ''}`,
            ]
          : []),
        ...(answer.verdict === 'differs' && !answer.value && !cells ? ['say in value what the code does'] : []),
        ...(present && !table && data.verdict !== 'unchanged' && !data.details
          ? [
              `give details for the reader (${DETAILS.join(', ')}) as far as the code has them, or {} when it says nothing more`,
            ]
          : []),
        ...(answer.verdict === 'differs' && table && !cells
          ? [
              'give cells with the column that differs and what the code has there, or {} and value when no column shows it',
            ]
          : []),
        ...(answer.verdict === 'not_built' && !answer.note && found.length > 0 && !found.some(isOff)
          ? ['the cited lines are not left out by the build: say in note what switches the feature off']
          : []),
        ...(answer.verdict === 'missing' && answer.searched.length < 2
          ? ['list in searched at least two names or texts you searched for']
          : []),
        ...(answer.verdict === 'absent' && found.length === 0 && !wrong.length && answer.searched.length < 2
          ? ['give evidence of what switches it off, or in searched at least two names or texts you searched for']
          : []),
        ...(answer.verdict === 'cannot_tell' && !answer.note ? ['say in note what is needed to decide'] : []),
        ...codeInAnswer(
          run,
          [answer.value, ...Object.values(cells ?? {}), ...Object.values(answer.details ?? {})],
          found
        ),
      ];
    };
    const reasons = [...new Set(answers.flatMap(reasonsFor))];
    if (reasons.length) {
      problems.push(`${label}: ${reasons.join('; ')}`);
      continue;
    }
    refs.forEach((ref, at) => {
      const { cells, ...answer } = answers[at];
      run.results[ref] = { ...answer, ...(cells ? { cells } : {}), evidence: found };
    });
    saved.push(...refs);
  }

  const extras: ExtraFeature[] = [];
  for (const [index, entry] of parsed.data.extra.entries()) {
    const extra = extraSchema.safeParse(entry);
    if (!extra.success) {
      problems.push(`extra[${index}]: ${issueText(extra.error)}`);
      continue;
    }
    const id = extra.data.id?.toUpperCase();
    const named = extra.data.title;
    // Reported again in another unit: the feature keeps its id, and the user's decision with it.
    const earlier =
      id === undefined
        ? run.update?.extras.find(
            (entry) => same(entry.title, named) && same(entry.module, extra.data.module ?? unit.module.name)
          )
        : unit.extras.find((entry) => entry.id === id);
    const title = named || (earlier?.title ?? '');
    const text = extra.data.text || (earlier?.text ?? '');
    const ref = extra.data.ref?.toUpperCase() ?? earlier?.ref;
    const row = extra.data.row ? { ...extra.data.row, after: extra.data.row.after.toUpperCase() } : earlier?.row;
    const module = !unit.module.chapter
      ? run.plan.modules.find(({ name }) => same(name, extra.data.module ?? ''))
      : unit.module;
    const rowTable =
      row && module?.tables.includes(row.after.split(':')[0]) ? tableOf(run, row.after.split(':')[0]) : undefined;
    const oddCells = Object.keys(row?.cells ?? {}).filter((column) => rowTable && !rowTable.columns.includes(column));
    // oxlint-disable-next-line no-await-in-loop -- as above
    const { found, wrong } = await evidenceFor(extra.data.evidence);
    const off = found.find(isOff);
    const { shared, types: allTypes } = run.plan;
    const given = extra.data.types.length ? extra.data.types : (earlier?.types ?? []);
    const some = readTypes(run, shared ? given : []);
    const hasTypes = Boolean(shared && rowTable?.marks.some((column) => allTypes.includes(column)));
    const ticks = readTicks(rowTable ?? NO_TABLE, row?.cells ?? {}, allTypes);
    if (row && shared) row.cells = ticks.cells;
    const reasons = [
      ...wrong,
      ...(some.strange.length
        ? [`types ${some.strange.join(', ')}: the types of this product are ${allTypes.join(', ')}`]
        : []),
      ...(hasTypes && (ticks.odd.length || !Object.values(ticksIn(rowTable!, ticks.cells, allTypes)).includes('√'))
        ? [
            `row.cells: tick the types that have it: ${rowTable!.marks
              .filter((column) => allTypes.includes(column))
              .map((column) => `"${column}": "√"`)
              .join(', ')}`,
          ]
        : []),
      ...(id !== undefined && !earlier ? [`${id} is not in this unit`] : []),
      ...(title && text ? [] : ['give title and text']),
      ...(module ? [] : [`give module: one of ${run.plan.modules.map(({ name }) => name).join(', ')}`]),
      ...(ref && !earlier && !known.includes(ref) ? [`${ref} is not in this unit`] : []),
      ...(row && !rowTable?.rows.some((entry) => entry.ref === row.after)
        ? [`row.after: ${row.after} is no row of this module's detail tables`]
        : []),
      ...(oddCells.length ? [`row.cells: no column ${oddCells.join(', ')}`] : []),
      ...(off && some.types.length === 0 && !hasTypes
        ? [
            `${conditionOf(off)}: when the product has it, cite only code that is compiled${shared ? ', or name the types that have it in types' : ''}`,
          ]
        : []),
      ...codeInAnswer(run, [title, text, ...Object.values(row?.cells ?? {})], found),
    ];
    if (reasons.length) {
      problems.push(`extra "${title || (id ?? index)}": ${reasons.join('; ')}`);
      continue;
    }
    extras.push({
      id: earlier?.id ?? '',
      module: module!.name,
      title,
      text,
      ...(ref ? { ref } : {}),
      ...(row ? { row: { after: row.after, cells: row.cells } as ExtraFeature['row'] } : {}),
      ...(!hasTypes && some.types.length > 0 && !some.all ? { types: some.types } : {}),
      evidence: found,
    });
  }
  for (const extra of extras) {
    const before = run.extras.find((entry) =>
      extra.id ? entry.id === extra.id : entry.module === extra.module && same(entry.title, extra.title)
    );
    if (before) {
      delete before.types;
      Object.assign(before, extra, { id: before.id });
    } else {
      // An id is never given twice: chapters and decisions of an earlier version may still name it.
      const taken = [...run.extras, ...(run.update?.extras ?? [])].map((entry) => Number(entry.id.slice(1)));
      extra.id ||= `E${Math.max(run.update?.lastExtra ?? 0, ...taken, 0) + 1}`;
      run.extras.push(extra);
    }
    extra.id ||= before?.id ?? '';
  }
  const open = unit.refs.filter((ref) => !run.results[ref]);
  // With lines of a checklist, those decide whether the unit is done.
  const isDone = unit.questions.length === 0 && open.length === 0 && problems.length === 0;
  if (isDone && !run.units_done.includes(unit.id)) run.units_done.push(unit.id);
  return { saved, extras: extras.map(({ id }) => id), problems, open };
}
