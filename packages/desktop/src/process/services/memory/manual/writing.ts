/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Taking in a chapter: the tables it asks for are filled from the list and the decisions, every
 * entry the manual owes the reader has a place, and nothing of the code or its keys shows.
 */

import { createHash } from 'crypto';
import { z } from 'zod';
import { hasName } from '@/common/types/todo/manualRun';
import { tableOf } from './checks';
import { leaksIn } from './checks/leaks';
import {
  choiceFor,
  codeText,
  differenceMap,
  guideQuestions,
  outcomeOf,
  refsOf,
  requirementText,
  type Difference,
  type Translate,
} from './confirmation';
import { onlyTypes, typeNames } from './checks/variants';
import { expandRefs, factColumns, isInternal } from './list';
import { formProblems, parseChapter, plainText, refsIn, type Content } from './office/text/content';
import { chaptersLeft, figuresIn, tablesIn, type Chapter, type WordFile } from './office/template';
import { placeOf } from './office/text/crossRefs';
import { amountsIn, foreignCells, isChinese } from './office/text/wording';
import type { FilledTable } from './office/word';
import {
  formerNames,
  type ChapterText,
  type DetailRow,
  type ExtraFeature,
  type GuideQuestion,
  type ManualModule,
  type ManualRun,
  type ManualTable,
} from './types';

const KEY = 'team.workbench.docs.manualRun';

const tableSchema = z.object({
  from: z.string().trim().min(1),
  rows: z.array(z.string().min(1)).optional(),
  columns: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        from: z.string().trim().min(1).optional(),
        values: z.record(z.string(), z.string().max(4000)).optional(),
        merge: z.boolean().optional(),
        as_listed: z.boolean().optional(),
        types: z.boolean().optional(),
      })
    )
    .min(1)
    .max(20),
  like: z.coerce.number().int().positive().optional(),
});
const chapterSchema = z.object({
  markdown: z.string().trim().min(1).max(400_000),
  tables: z.record(z.string(), tableSchema).default({}),
  covers: z.array(z.string().min(1)).default([]),
  left_out: z.array(z.object({ ref: z.string().min(1), why: z.string().trim().min(1).max(500) })).default([]),
  told: z.record(z.string(), z.union([z.string(), z.array(z.string()).min(1)])).default({}),
  terms: z.array(z.string().trim().min(1).max(60)).max(60).default([]),
  type_names: z.record(z.string(), z.string().trim().min(1).max(60)).default({}),
});

/** Entries this chapter owes the reader: the module's own and what the code has beyond the list. */
export function owedRefs(run: ManualRun, module: ManualModule, known: ReadonlyMap<string, Difference>): string[] {
  const extras = run.extras.filter((extra) => extra.module === module.name).map((extra) => extra.id);
  return [...refsOf(run, module), ...extras].filter((ref) => outcomeOf(run, ref, known).write);
}

/** Lines of the checklist with something to tell: what the code says, or what the user wrote. */
export const owedQuestions = (run: ManualRun, module: ManualModule, known: ReadonlyMap<string, Difference>): string[] =>
  guideQuestions(run, module).flatMap(({ id }) => {
    const decision = known.has(id) ? run.decisions?.[id] : undefined;
    const isTold = (run.answers?.[id] ?? []).some(({ state }) => state === 'told');
    return decision?.choice === 'value' || isTold ? [id] : [];
  });

/** What the text of a chapter rests on, by entry; empty for one that is not in the manual. */
export function factsBy(
  run: ManualRun,
  module: ManualModule,
  known: ReadonlyMap<string, Difference>
): Record<string, string> {
  const extras = run.extras.filter((extra) => extra.module === module.name).map((extra) => extra.id);
  const factOf = (ref: string): string => {
    const outcome = outcomeOf(run, ref, known);
    if (!outcome.write) return '';
    const { text, cells } = outcome;
    const only = outcome.types ? [{ types: outcome.types }] : [];
    const table = tableOf(run, ref.split(':')[0]);
    const row = table?.rows.find((entry) => entry.ref === ref);
    const own = run.decisions?.[ref]?.choice === 'value' ? text : '';
    if (table && row) {
      // By title and without empty cells: a new column only matters where it says something.
      const listed = factColumns(table, run.plan.types).flatMap((column) => {
        const cell = row.cells[table.columns.indexOf(column)];
        return cell ? [[column, cell]] : [];
      });
      // The empty place once held an open difference: the marks of older chapters stay the same.
      return JSON.stringify([listed, cells, null, own, ...only]);
    }
    const item = run.list.items.find((entry) => entry.ref === ref);
    const result = run.results[ref];
    const value = result?.verdict === 'match' ? result.value : '';
    // Without details nothing is added: the marks of older chapters stay the same.
    return JSON.stringify([
      text,
      null,
      item?.title,
      item?.notes,
      value,
      ...(result?.details ? [result.details] : []),
      ...only,
    ]);
  };
  const owed = new Set(owedQuestions(run, module, known));
  const answerTo = ({ id, text, each }: GuideQuestion): string => {
    if (!owed.has(id)) return '';
    const answers = (run.answers?.[id] ?? []).map(({ state, of, names, text: says, types }) => [
      state,
      of,
      names,
      says,
      ...(types ? [types] : []),
    ]);
    return JSON.stringify([text, each, answers, known.has(id) ? run.decisions?.[id] : undefined]);
  };
  const markOf = (fact: string) => fact && createHash('sha1').update(fact).digest('base64').slice(0, 12);
  return Object.fromEntries([
    ...[...refsOf(run, module), ...extras].map((ref) => [ref, markOf(factOf(ref))]),
    ...guideQuestions(run, module).map((question) => [question.id, markOf(answerTo(question))]),
  ]);
}

/** Entries that say something else than when this chapter was written. */
export function changedSince(
  run: ManualRun,
  module: ManualModule,
  text: ChapterText,
  known: ReadonlyMap<string, Difference>
): string[] {
  if (!text.facts) return [];
  const now = factsBy(run, module, known);
  return [...new Set([...Object.keys(text.facts), ...Object.keys(now)])].filter(
    (ref) => (text.facts![ref] ?? '') !== (now[ref] ?? '')
  );
}

/** A cell that is a constant and nothing else, such as `DOOR_OPEN`. */
const LONE_CONSTANT = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;

/** A cell with the words of the list, which nobody decided on. */
export type ListedCell = { ref: string; column: number; cell: string };

/** Says for which types of the product something is, in the words of a chapter; null for all of them. */
type SayTypes = (types: readonly string[] | null | undefined) => string;
/** Rows that only some types have, in a table without a column that shows it. */
type TypedRow = { ref: string; types: string[] };

/** A table for the manual, its cells as the user decided them. Open differences show both values. */
function fillTable(
  run: ManualRun,
  spec: ManualTable,
  known: ReadonlyMap<string, Difference>,
  t: Translate,
  sayTypes: SayTypes
): { table: FilledTable; refs: string[]; asListed: ListedCell[]; unmarked: TypedRow[]; problems: string[] } {
  const problems: string[] = [];
  const table: FilledTable = { columns: spec.columns.map(({ title }) => title), rows: [], like: spec.like };
  if (spec.columns.some(({ merge }) => merge)) table.merge = spec.columns.map(({ merge }) => Boolean(merge));
  const source = tableOf(run, spec.from);
  const asListed: ListedCell[] = [];
  if (!source) return { table, refs: [], asListed, unmarked: [], problems: [`no detail table ${spec.from}`] };
  // Rows the code has and the list lacks follow the row they belong after.
  const added = run.extras.filter((extra) => extra.row && source.rows.some((row) => row.ref === extra.row!.after));
  const all = [...source.rows, ...added.map(({ id }) => ({ ref: id }))].map(({ ref }) => ref);
  const { refs, unknown } = spec.rows ? expandRefs(spec.rows, all) : { refs: all, unknown: [] };
  if (unknown.length) problems.push(`${unknown.join(', ')}: no such rows in ${spec.from}`);
  const missing = spec.columns.filter(
    ({ from, values, types }) => !types && !values && (!from || !source.columns.includes(from))
  );
  if (missing.length) {
    const titles = missing.map(({ title, from }) => (from ? `"${title}" (from "${from}")` : `"${title}"`));
    problems.push(
      `column ${titles.join(', ')}: give from (${source.columns.join(' | ')}) or values with a text for every row`
    );
    return { table, refs: [], asListed, unmarked: [], problems };
  }
  const rowRefs = new Set([...all, ...run.extras.map(({ id }) => id)]);
  const strange = spec.columns.flatMap(({ title, values }) => {
    const names = Object.keys(values ?? {}).filter((ref) => !rowRefs.has(ref));
    return names.length ? [`"${title}": ${names.slice(0, 8).join(', ')}${names.length > 8 ? ' …' : ''}`] : [];
  });
  if (strange.length) {
    problems.push(
      `values for rows that ${spec.from} does not have, in column ${strange.join('; ')}; name them as ${all[0]}`
    );
  }
  const internal = spec.columns.flatMap(({ from }) => (from && isInternal(from) ? [from] : []));
  if (internal.length) problems.push(`column ${internal.join(', ')}: internal to the project, not for customers`);
  const applies = new Set(run.plan.modules.flatMap((module) => refsOf(run, module)));
  const shown: string[] = [];
  const empty: string[] = [];
  const constants: string[] = [];
  const columnsOfTypes = source.marks.filter((column) => run.plan.types.includes(column));
  const isOfType = (column: string) => columnsOfTypes.includes(column);
  const showsTypes =
    spec.columns.some(({ types }) => types) ||
    (columnsOfTypes.length > 0 && columnsOfTypes.every((column) => spec.columns.some(({ from }) => from === column)));
  const unmarked: TypedRow[] = [];
  const listedRow = (row: DetailRow) => {
    if (!refs.includes(row.ref) || !applies.has(row.ref)) return;
    const outcome = outcomeOf(run, row.ref, known);
    if (!outcome.write) return;
    const actual = run.results[row.ref]?.cells ?? {};
    const decision = run.decisions?.[row.ref];
    // A text of the user's own belongs in the column that differs.
    const own = decision?.choice === 'value' ? decision.value : null;
    const differing = Object.keys(actual);
    const cells = spec.columns.map(({ title, from, values, types }, column) => {
      if (types) {
        return own !== null && differing.length > 0 && differing.every(isOfType) ? own : sayTypes(outcome.types);
      }
      const given = values?.[row.ref];
      if (given === undefined && values && !from) empty.push(`${row.ref} "${title}"`);
      const listed = from ? (row.cells[source.columns.indexOf(from)] ?? '') : '';
      const decided = from ? outcome.cells?.[from] : undefined;
      if (own !== null && differing.length === 1 && from === differing[0]) return own;
      const cell = decided ?? given ?? listed;
      if (given === undefined && LONE_CONSTANT.test(cell)) constants.push(`${row.ref} "${title}" ${cell}`);
      if (from && cell === listed && given === undefined) asListed.push({ ref: row.ref, column, cell });
      return cell;
    });
    if (own !== null && !cells.some((cell) => cell.includes(own))) {
      problems.push(`${row.ref}: the user wrote "${own}"; put it in values for the column it belongs to`);
    }
    table.rows.push(cells);
    shown.push(row.ref);
    if (outcome.types && !showsTypes) unmarked.push({ ref: row.ref, types: outcome.types });
  };
  const addedRow = (extra: ExtraFeature, after: DetailRow) => {
    if ((!refs.includes(after.ref) && !refs.includes(extra.id)) || !outcomeOf(run, extra.id, known).write) return;
    const only = onlyTypes(run, extra.id);
    if (only && !showsTypes) unmarked.push({ ref: extra.id, types: only });
    table.rows.push(
      spec.columns.map(({ title, from, values, merge, types }, column) => {
        if (types) return sayTypes(only);
        // A merged column holds the name of a group, which the row after it shares.
        const group = merge && from ? after.cells[source.columns.indexOf(from)] : undefined;
        const given = values?.[extra.id];
        const cell = given ?? (from ? extra.row?.cells[from] : undefined) ?? group;
        if (cell && given === undefined) asListed.push({ ref: extra.id, column, cell });
        if (!cell) empty.push(`${extra.id} "${title}"`);
        return cell ?? '';
      })
    );
    shown.push(extra.id);
  };
  for (const row of source.rows) {
    listedRow(row);
    for (const extra of added) if (extra.row?.after === row.ref) addedRow(extra, row);
  }
  if (empty.length) {
    problems.push(`values are missing for ${empty.slice(0, 20).join(', ')}${empty.length > 20 ? ' …' : ''}`);
  }
  if (constants.length) {
    problems.push(
      `the list only has names from the code for ${constants.slice(0, 40).join(', ')}${constants.length > 40 ? ' …' : ''}: give values for these refs beside from, in words for the reader`
    );
  }
  if (table.rows.length === 0) problems.push(`${spec.from}: none of these rows is written in the manual`);
  return { table, refs: shown, asListed, unmarked, problems };
}

/** Remarks for editors that do not belong in a finished text; "to confirm" alone is common in menus. */
const DOUBT = /待确认|待核实|\bTB[CD]\b|\bto be (?:confirmed|verified)\b|^\W*to confirm\W*:.{0,40}/im;

export type ReadyChapter = {
  content: Content[];
  tables: Record<string, FilledTable>;
  /** Cells of these tables that are as the list has them. */
  asListed: Record<string, ListedCell[]>;
  /** Rows of these tables that hold for some types only, which the table does not show. */
  unmarked: Record<string, TypedRow[]>;
  covered: string[];
};

/** The chapter with its tables filled, and what is wrong with it. */
export function prepareChapter(
  run: ManualRun,
  module: ManualModule,
  text: ChapterText,
  word: WordFile,
  chapter: Chapter,
  t: Translate
): ReadyChapter & { problems: string[] } {
  const known = differenceMap(run);
  const problems: string[] = [];
  const content = parseChapter(text.markdown);
  const tables: Record<string, FilledTable> = {};
  const asListed: Record<string, ListedCell[]> = {};
  const unmarked: Record<string, TypedRow[]> = {};
  const names = typeNames(run, module.chapter, text.type_names);
  const chinese = isChinese(wordsOf(text));
  const sayTypes: SayTypes = (types) =>
    types ? types.map((type) => names[type] ?? type).join(chinese ? '、' : ', ') : chinese ? '全部' : 'All';
  const inTables = new Set<string>();
  for (const [name, spec] of Object.entries(text.tables)) {
    const filled = fillTable(run, spec, known, t, sayTypes);
    problems.push(...filled.problems.map((problem) => `table ${name}: ${problem}`));
    if (spec.like && spec.like > tablesIn(word, chapter).length) {
      problems.push(`table ${name}: the template's chapter has no table ${spec.like}`);
    }
    tables[name] = filled.table;
    asListed[name] = filled.asListed;
    unmarked[name] = filled.unmarked;
    for (const ref of filled.refs) inTables.add(ref);
  }
  const figures = figuresIn(word, chapter).length;
  const templateTables = tablesIn(word, chapter).length;
  const seen = new Set<string>();
  for (const part of content) {
    if (part.kind === 'heading' && part.level <= chapter.level) {
      problems.push(
        `heading "${part.text}": the chapter's own heading stays; use level ${chapter.level + 1} (${'#'.repeat(chapter.level + 1)}) and below`
      );
    }
    if (part.kind === 'figure' && !(part.number >= 1 && part.number <= figures)) {
      problems.push(`{{figure:${part.number}}}: the template's chapter has ${figures} pictures`);
    }
    if (part.kind === 'kept' && !(part.number >= 1 && part.number <= templateTables)) {
      problems.push(`{{keep_table:${part.number}}}: the template's chapter has ${templateTables} tables`);
    }
    if (part.kind === 'filled' && !tables[part.name]) problems.push(`{{table:${part.name}}}: not in tables`);
    if (part.kind === 'filled' || part.kind === 'figure' || part.kind === 'kept') {
      const name =
        part.kind === 'filled'
          ? `table:${part.name}`
          : `${part.kind === 'kept' ? 'keep_table' : 'figure'}:${part.number}`;
      if (seen.has(name)) problems.push(`{{${name}}} is used twice`);
      seen.add(name);
    } else if (/\{\{|\}\}/.test(plainText(part))) {
      problems.push(`a placeholder must stand alone on its line: "${plainText(part).slice(0, 60)}"`);
    }
  }
  for (const name of Object.keys(tables)) {
    if (!seen.has(`table:${name}`)) problems.push(`table ${name} is not placed: put {{table:${name}}} on a line`);
  }

  const owed = owedRefs(run, module, known);
  const questions = guideQuestions(run, module).map(({ id }) => id);
  const possible = [...refsOf(run, module), ...run.extras.map((extra) => extra.id), ...questions];
  const covers = expandRefs([...text.covers, ...Object.keys(text.told ?? {})], possible);
  const left = expandRefs(
    text.left_out.map(({ ref }) => ref),
    possible
  );
  const wrong = [...covers.unknown, ...left.unknown];
  if (wrong.length) problems.push(`${wrong.join(', ')}: no such entries in this module`);
  const barred = covers.refs.filter((ref) => !owed.includes(ref) && !questions.includes(ref));
  if (barred.length) problems.push(`${barred.join(', ')}: decided not to be in the manual; take them out of the text`);
  const covered = [...new Set([...covers.refs.filter((ref) => !questions.includes(ref)), ...inTables])];
  const missing = owed.filter((ref) => !covered.includes(ref) && !left.refs.includes(ref));
  if (missing.length) {
    problems.push(
      `not covered: ${missing.slice(0, 40).join(', ')}${missing.length > 40 ? ` and ${missing.length - 40} more` : ''}. Write them and add them to covers, or give left_out with the reason`
    );
  }
  const placed = new Set(Object.keys(text.told ?? {}).map((id) => id.toUpperCase()));
  const untoldLines = owedQuestions(run, module, known).filter((id) => !placed.has(id) && !left.refs.includes(id));
  if (untoldLines.length) {
    problems.push(
      `lines of the checklist are not told: ${untoldLines.join(', ')}. Write them and give in told the heading each is under, or give left_out with the reason`
    );
  }
  const doubt = DOUBT.exec(text.markdown.replaceAll(t(`${KEY}.open`), ''))?.[0];
  if (doubt) {
    problems.push(
      `"${doubt.trim()}": the entries are decided, so state them as plain facts without remarks for the editors. Only what really cannot be written yet is marked ${t(`${KEY}.open`)}; the manual is a draft then`
    );
  }
  const words = [
    ...content.map(plainText),
    ...Object.values(tables).flatMap((table) => [table.columns.join(' '), ...table.rows.map((row) => row.join('\n'))]),
  ].join('\n');
  const template = word.elements.map((el) => el.textContent ?? '').join('\n');
  problems.push(...leaksIn(run, words, template).map((leak) => `not for customers: ${leak}`));
  return { content, tables, asListed, unmarked, covered, problems };
}

/** Numbers of a value, such as those of "5 to 60 min"; not those of addresses in the code. */
const numbersIn = (text: string): string[] =>
  (text.replace(/\b0x[0-9a-f]+\b/gi, '').match(/\d+(?:[.,]\d+)*/g) ?? []).map((number) => number.replaceAll(',', ''));

const SPELLED = [
  /\bone\b|\bonce\b|一/i,
  /\btwo\b|\btwice\b|[二两]/i,
  /\bthree\b|三/i,
  /\bfour\b|四/i,
  /\bfive\b|五/i,
  /\bsix\b|六/i,
  /\bseven\b|七/i,
  /\beight\b|八/i,
  /\bnine\b|九/i,
  /\bten\b|十/i,
  /\beleven\b|十一/i,
  /\btwelve\b|十二/i,
];
/** The numbers a text tells, small ones in words too. */
const numbersTold = (text: string): Set<string> =>
  new Set([...numbersIn(text), ...SPELLED.flatMap((word, at) => (word.test(text) ? [`${at + 1}`] : []))]);

/** The numbers of `says` that are not among `words`, in no other unit either. */
function numbersLost(says: string, words: string): string[] {
  const told = numbersTold(words);
  const amounts = new Set(amountsIn(words).map(({ amount }) => amount));
  const same = new Set(amountsIn(says).flatMap(({ number, amount }) => (amounts.has(amount) ? [number] : [])));
  // Nought is told in words, such as "at once" for a delay of 0 s.
  return [...new Set(numbersIn(says))].filter(
    (number) => Number(number) !== 0 && !told.has(number) && !same.has(number)
  );
}

/** Titles of columns that name a row: their numbers are no values, though they may look like one. */
const NAMES_ROW = /代码|编码|编号|序号|标识|\b(?:codes?|ids?|no|numbers?|index|obis)\b/i;

/** What a table filled from the list says to its reader, without the codes of its rows. */
const valuesIn = ({ columns, rows }: FilledTable): string => {
  const shown = columns.flatMap((title, at) => (NAMES_ROW.test(title) ? [] : [at]));
  return [columns, ...rows].map((row) => shown.map((at) => row[at]).join('\n')).join('\n');
};

const wantedText = (run: ManualRun, ref: string, known: ReadonlyMap<string, Difference>): string => {
  const outcome = outcomeOf(run, ref, known);
  return outcome.write ? outcome.text : '';
};

/** Figures on which the list and the code differ, as the manual has to tell them. */
function figuresAtIssue(run: ManualRun, ref: string, known: ReadonlyMap<string, Difference>): string {
  // The cells of a row are filled in by the program.
  if (ref.includes(':') || !run.results[ref] || !known.has(ref)) return '';
  const choice = choiceFor(run, ref, known);
  const [listed, built] = [requirementText(run, ref).text, codeText(run.results[ref])];
  if (choice === 'requirement' && !built) return '';
  const other = numbersTold(choice === 'code' ? listed : choice === 'requirement' ? built : '');
  return numbersIn(withoutCount(wantedText(run, ref, known)))
    .filter((number) => !other.has(number))
    .join(', ');
}

/** Defaults, limits and figures in dispute that a chapter covers but does not tell. */
function untold(run: ManualRun, { left_out }: ChapterText, covered: readonly string[], words: string): string[] {
  const known = differenceMap(run);
  const left = new Set(left_out.flatMap(({ ref }) => expandRefs([ref], covered).refs));
  return covered.flatMap((ref) => {
    if (left.has(ref)) return [];
    const open = numbersLost(figuresAtIssue(run, ref, known), words);
    const atIssue = open.length ? [`${ref} ${open.join(', ')} in "${wantedText(run, ref, known)}"`] : [];
    const details = run.results[ref]?.details;
    // Where the manual does not follow the code, the values of the code are not its own.
    if (!details || choiceFor(run, ref, known) !== 'code') return atIssue;
    const names = (['default', 'range', 'by_type'] as const).filter(
      (name) => numbersLost(details[name] ?? '', words).length > 0
    );
    return [...atIssue, ...names.map((name) => `${ref} ${name} "${details[name]}"`)];
  });
}

/** A text without the numbers that only count its lines, 1, 2, 3 and so on. */
function withoutCount(text: string): string {
  let next = 1;
  return text
    .split('\n')
    .map((line) => {
      const [begin, number] = /^\s*\|?\s*(\d+)\s*(?:[|、)）]|\.(?!\d))/.exec(line) ?? [];
      if (!begin || (number !== `${next}` && number !== '1')) return line;
      next = Number(number) + 1;
      return line.slice(begin.length);
    })
    .join('\n');
}

/** Values in the answers to the checklist that the chapter does not tell. */
function untoldAnswers(run: ManualRun, module: ManualModule, text: ChapterText, words: string): string[] {
  const left = new Set(text.left_out.map(({ ref }) => ref.toUpperCase()));
  const known = differenceMap(run);
  const isOverruled = (ref: string) => choiceFor(run, ref, known) !== 'code';
  const lostIn = (name: string, says: string): string[] => {
    const lost = numbersLost(withoutCount(says), words);
    return lost.length ? [`${name}: ${lost.slice(0, 12).join(', ')}`] : [];
  };
  return guideQuestions(run, module).flatMap(({ id }) => {
    if (left.has(id)) return [];
    const decision = run.decisions?.[id];
    return [
      ...(run.answers?.[id] ?? []).flatMap(({ state, of, text: says, refs }) =>
        // Where the manual does not follow the code, the values of the code are not its own.
        state !== 'told' || refs.some(isOverruled) ? [] : lostIn(of ? `${id} (${of})` : id, says)
      ),
      ...(decision?.choice === 'value' ? lostIn(id, decision.value) : []),
    ];
  });
}

const headingText = (text: string): string =>
  text
    .replace(/^\s*#+\s*/, '')
    .replace(/\*\*/g, '')
    .trim()
    .toLowerCase();

/** Names of the product the template was written for, unless the list itself speaks of it. */
function formerIn(run: ManualRun, words: string): string[] {
  const listed = [
    ...run.list.items.map(({ title, requirement }) => `${title} ${requirement}`),
    ...run.list.tables.flatMap(({ rows }) => rows.map(({ cells }) => cells.join(' '))),
  ].join('\n');
  return formerNames(run)
    .filter(({ from, to }) => hasName(words.replaceAll(to, ' '), from) && !hasName(listed, from))
    .map(({ from, to }) => `"${from}" is the product the template was written for; this manual is about "${to}"`);
}

/** Whether each line of the checklist is where the writer says, and in the order that is asked for. */
function placesOfLines(
  run: ManualRun,
  module: ManualModule,
  text: ChapterText,
  chapter: Chapter,
  headings: readonly string[]
): string[] {
  const titles = headings.map(headingText);
  const placeOfTitle = (title: string): number =>
    !title.trim() || headingText(title) === headingText(chapter.title) ? -1 : titles.indexOf(headingText(title));
  const lost = new Set<string>();
  // Points below a line are told with it, in whatever order suits them.
  const first = new Map<string, number>();
  for (const { id, each } of guideQuestions(run, module)) {
    const given = Object.entries(text.told ?? {}).find(([key]) => key.toUpperCase() === id)?.[1];
    if (!given) continue;
    const places = given.map((title) => {
      const at = placeOfTitle(title);
      if (at < 0 && title.trim() && headingText(title) !== headingText(chapter.title)) lost.add(`${id} "${title}"`);
      return at;
    });
    const group = each ?? id;
    first.set(group, Math.min(first.get(group) ?? Infinity, ...places));
  }
  if (lost.size) return [`told: no heading of this text is called ${[...lost].join(', ')}`];
  if (!run.guides?.[module.chapter]?.ordered) return [];
  const order = [...first];
  const at = order.findIndex(([, place], index) => index > 0 && place < order[index - 1][1]);
  if (at < 0) return [];
  const nameOf = (place: number) => (place < 0 ? 'the text before the first heading' : `"${headings[place]}"`);
  const [[before, later], [id, sooner]] = [order[at - 1], order[at]];
  return [
    `the checklist gives the order: ${before} comes before ${id}, but is told under ${nameOf(later)}, after ${nameOf(sooner)}. Move the sections, and put what is not in the checklist after them`,
  ];
}

/** What a chapter says without its placeholders. */
const wordsOf = ({ markdown }: ChapterText): string => markdown.replace(/\{\{[^{}]*\}\}/g, '');

/** Entries that hold for some types of the product only, where the text does not say so. */
function typesUntold(
  run: ManualRun,
  module: ManualModule,
  text: ChapterText,
  { tables, unmarked, covered }: ReadyChapter
): string[] {
  if (!run.plan.shared) return [];
  const known = differenceMap(run);
  const names = typeNames(run, module.chapter, text.type_names);
  const nameOf = (type: string) => names[type] ?? type;
  const words = wordsOf(text).toLowerCase();
  // DM-1 is not named by DM-100.
  const isNamed = (type: string) =>
    words
      .split(nameOf(type).toLowerCase())
      .slice(1)
      .some((after) => !/^\d/.test(after) || !/\d$/.test(nameOf(type)));
  const lost = (types: readonly string[]) => types.filter((type) => !isNamed(type));
  const left = new Set(text.left_out.flatMap(({ ref }) => expandRefs([ref], covered).refs));
  const typesOf = (ref: string): string[] => {
    const outcome = outcomeOf(run, ref, known);
    return outcome.write ? (outcome.types ?? []) : [];
  };
  const alone = covered.filter((ref) => !ref.includes(':') && !left.has(ref));
  const answers = guideQuestions(run, module)
    .filter(({ id }) => !text.left_out.some(({ ref }) => ref.toUpperCase() === id))
    .flatMap(({ id }) =>
      (run.answers?.[id] ?? []).flatMap(({ state, types = [] }) => (state === 'told' ? [{ ref: id, types }] : []))
    );
  const inText = [
    ...alone
      .filter((ref) => !run.extras.some(({ id, row }) => id === ref && row))
      .map((ref) => ({ ref, types: typesOf(ref) })),
    ...answers,
  ].filter(({ types }) => lost(types).length > 0);
  const chinese = isChinese(wordsOf(text));
  const used = new Set([...covered.flatMap(typesOf), ...answers.flatMap(({ types }) => types)]);
  const foreign = foreignCells([...used].map(nameOf), chinese);
  return [
    ...Object.entries(unmarked).flatMap(([name, rows]) => {
      if (rows.length === 0) return [];
      const sets = new Set(rows.map(({ types }) => types.join(', ')));
      // A table of its own for one type is fine, when the text says which one it is for.
      if (sets.size === 1 && rows.length === tables[name].rows.length && lost(rows[0].types).length === 0) return [];
      const shown = rows.slice(0, 20).map(({ ref, types }) => `${ref} (${types.join(', ')})`);
      return [
        `table ${name}: the reader cannot see that these rows are only for some types of the product: ${shown.join('; ')}${rows.length > 20 ? ' …' : ''}. Add a column {"title": "<such as Model>", "types": true}: the program fills it in`,
      ];
    }),
    ...(inText.length
      ? [
          `these hold for some types of the product only, and the text does not name them: ${inText
            .slice(0, 20)
            .map(({ ref, types }) => `${ref} (${types.map(nameOf).join(', ')})`)
            .join(
              '; '
            )}. Say in the text for which type each is, by exactly this name, or give the name used there in type_names`,
        ]
      : []),
    ...(foreign.length
      ? [
          `type_names: ${foreign.join(', ')} is not in the language of this manual; give what the text calls it, as {"type_names": {"${[...used].find((type) => nameOf(type) === foreign[0]) ?? foreign[0]}": "<name>"}}`,
        ]
      : []),
  ];
}

/** Cells filled from the list that are in another language than the chapter. */
function foreignIn(text: ChapterText, asListed: Record<string, ListedCell[]>): string[] {
  const chinese = isChinese(wordsOf(text));
  return Object.entries(asListed).flatMap(([name, cells]) => {
    const lost = text.tables[name].columns.flatMap(({ title, as_listed }, column) => {
      if (as_listed) return [];
      const own = cells.filter((entry) => entry.column === column);
      const foreign = new Set(
        foreignCells(
          own.map(({ cell }) => cell),
          chinese
        )
      );
      return own.flatMap(({ ref, cell }) =>
        foreign.has(cell.trim()) ? [`${ref} "${title}" ${cell.trim().slice(0, 60)}`] : []
      );
    });
    if (lost.length === 0) return [];
    return [
      `table ${name}: these cells of the list are not in the language of this manual: ${lost.slice(0, 40).join(', ')}${lost.length > 40 ? ` and ${lost.length - 40} more` : ''}. Give values with a translation for these refs beside from; where readers know the words only as the list has them, say "as_listed": true on the column`,
    ];
  });
}

/**
 * What is asked of a chapter when it is handed in, beyond what has to hold for as long as the manual
 * lives: chapters written before a rule existed are not taken back for it.
 */
export function submissionProblems(
  run: ManualRun,
  module: ManualModule,
  text: ChapterText,
  ready: ReadyChapter,
  word: WordFile,
  chapter: Chapter,
  written: readonly Chapter[],
  removed: readonly Chapter[]
): string[] {
  const { content, tables, asListed, covered } = ready;
  const others = chaptersLeft(word, written, removed);
  const lost = refsIn(content, Object.values(tables)).filter((name) => !placeOf(name, content, others));
  const words = [...content.map(plainText), ...Object.values(tables).map(valuesIn)].join('\n');
  const missing = untold(run, text, covered, words);
  // An answer may name rows by their codes, which a table shows too.
  const shown = Object.values(tables).flatMap(({ rows }) => rows.map((row) => row.join('\n')));
  const unanswered = untoldAnswers(run, module, text, [words, ...shown].join('\n'));
  const headings = content.flatMap((part) => (part.kind === 'heading' ? [plainText(part)] : []));
  const levels = content.flatMap((part) => (part.kind === 'heading' ? [part] : []));
  const jump = levels.find((part, at) => part.level > (levels[at - 1]?.level ?? chapter.level) + 1);
  return [
    ...formProblems(text.markdown, content),
    ...foreignIn(text, asListed),
    ...typesUntold(run, module, text, ready),
    ...formerIn(run, [wordsOf(text), ...shown].join('\n')),
    ...lost.map(
      (name) =>
        `{{ref:${name}}}: no table, figure or heading of this chapter and no chapter of the manual is called that`
    ),
    ...placesOfLines(run, module, text, chapter, headings),
    ...(unanswered.length
      ? [
          `values from the checklist are not in the text: ${unanswered.slice(0, 20).join('; ')}${unanswered.length > 20 ? ' …' : ''}. Write them, in words or in a table; for a line a reader must not know them of, name it in left_out with the reason`,
        ]
      : []),
    ...(jump ? [`heading "${jump.text}" is more than one level below the heading before it`] : []),
    ...(missing.length
      ? [
          `values from the facts are not in the text: ${missing.slice(0, 20).join('; ')}${missing.length > 20 ? ' …' : ''}. Write them, in words or in a table. For one a reader must not know, name the ref in left_out with the reason; it can stay in covers`,
        ]
      : []),
  ];
}

/** A ref as the program knows it: models put it in quotes a second time, as `"T2:4"`. */
const bareRef = (ref: string): string => {
  const bare = ref
    .trim()
    .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '')
    .trim();
  return /^(?:[A-Z]\d+|T\d+:\d+)$/i.test(bare) ? bare.toUpperCase() : bare;
};

const withBareRefs = ({ rows, columns, ...table }: ManualTable): ManualTable => ({
  ...table,
  ...(rows ? { rows: rows.map(bareRef) } : {}),
  columns: columns.map(({ values, ...column }) => ({
    ...column,
    ...(values
      ? { values: Object.fromEntries(Object.entries(values).map(([ref, text]) => [bareRef(ref), text])) }
      : {}),
  })),
});

/** Reads a submitted chapter; what does not have the right form is a problem, not an error. */
export function readChapter(data: unknown): { text: ChapterText } | { problems: string[] } {
  const parsed = chapterSchema.safeParse(data);
  if (!parsed.success) {
    return {
      problems: parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join('.') || 'data'}: ${issue.message}`),
    };
  }
  const { markdown, tables, covers, left_out, told, terms, type_names } = parsed.data;
  const places = Object.entries(told).map(([id, headings]) => [bareRef(id).toUpperCase(), [headings].flat()]);
  const used = [...new Set(terms)].filter((term) => markdown.includes(term));
  const kept = {
    ...(places.length ? { told: Object.fromEntries(places) } : {}),
    ...(used.length ? { terms: used } : {}),
    ...(Object.keys(type_names).length ? { type_names } : {}),
  };
  return {
    text: {
      markdown,
      tables: Object.fromEntries(
        Object.entries(tables).map(([name, table]) => [name, withBareRefs(table as ManualTable)])
      ),
      covers: covers.map(bareRef),
      left_out: left_out.map(({ ref, why }) => ({ ref: bareRef(ref), why })),
      ...kept,
    },
  };
}
