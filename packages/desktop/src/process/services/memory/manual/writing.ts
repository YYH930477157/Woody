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
import { MASK, maskSecrets } from '../docLibrary/excel/secrets';
import { tableOf } from './checking';
import { differenceMap, outcomeOf, refsOf, type Difference, type Translate } from './confirmation';
import { expandRefs, factColumns, isInternal } from './list';
import { parseChapter, plainText, type Content } from './office/content';
import { figuresIn, tablesIn, type Chapter, type WordFile } from './office/template';
import type { FilledTable } from './office/word';
import type { ChapterText, DetailRow, ExtraFeature, ManualModule, ManualRun, ManualTable } from './types';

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
});

/** Entries this chapter owes the reader: the module's own and what the code has beyond the list. */
export function owedRefs(run: ManualRun, module: ManualModule, known: ReadonlyMap<string, Difference>): string[] {
  const extras = run.extras.filter((extra) => extra.module === module.name).map((extra) => extra.id);
  return [...refsOf(run, module), ...extras].filter((ref) => outcomeOf(run, ref, known).write);
}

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
    const { text, cells, conflict } = outcome;
    const table = tableOf(run, ref.split(':')[0]);
    const row = table?.rows.find((entry) => entry.ref === ref);
    const own = run.decisions?.[ref]?.choice === 'value' ? text : '';
    if (table && row) {
      // By title and without empty cells: a new column only matters where it says something.
      const listed = factColumns(table).flatMap((column) => {
        const cell = row.cells[table.columns.indexOf(column)];
        return cell ? [[column, cell]] : [];
      });
      return JSON.stringify([listed, cells, conflict?.code, own]);
    }
    const item = run.list.items.find((entry) => entry.ref === ref);
    const result = run.results[ref];
    return JSON.stringify([text, conflict, item?.title, item?.notes, result?.verdict === 'match' ? result.value : '']);
  };
  return Object.fromEntries(
    [...refsOf(run, module), ...extras].map((ref) => [
      ref,
      factOf(ref) && createHash('sha1').update(factOf(ref)).digest('base64').slice(0, 12),
    ])
  );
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

/** A table for the manual, its cells as the user decided them. Open differences show both values. */
export function fillTable(
  run: ManualRun,
  spec: ManualTable,
  known: ReadonlyMap<string, Difference>,
  t: Translate
): { table: FilledTable; refs: string[]; problems: string[] } {
  const problems: string[] = [];
  const table: FilledTable = { columns: spec.columns.map(({ title }) => title), rows: [], like: spec.like };
  if (spec.columns.some(({ merge }) => merge)) table.merge = spec.columns.map(({ merge }) => Boolean(merge));
  const source = tableOf(run, spec.from);
  if (!source) return { table, refs: [], problems: [`no detail table ${spec.from}`] };
  // Rows the code has and the list lacks follow the row they belong after.
  const added = run.extras.filter((extra) => extra.row && source.rows.some((row) => row.ref === extra.row!.after));
  const all = [...source.rows, ...added.map(({ id }) => ({ ref: id }))].map(({ ref }) => ref);
  const { refs, unknown } = spec.rows ? expandRefs(spec.rows, all) : { refs: all, unknown: [] };
  if (unknown.length) problems.push(`${unknown.join(', ')}: no such rows in ${spec.from}`);
  const missing = spec.columns.filter(({ from, values }) => !values && (!from || !source.columns.includes(from)));
  if (missing.length) {
    const titles = missing.map(({ title, from }) => (from ? `"${title}" (from "${from}")` : `"${title}"`));
    problems.push(
      `column ${titles.join(', ')}: give from (${source.columns.join(' | ')}) or values with a text for every row`
    );
    return { table, refs: [], problems };
  }
  const internal = spec.columns.flatMap(({ from }) => (from && isInternal(from) ? [from] : []));
  if (internal.length) problems.push(`column ${internal.join(', ')}: internal to the project, not for customers`);
  const applies = new Set(run.plan.modules.flatMap((module) => refsOf(run, module)));
  const shown: string[] = [];
  const empty: string[] = [];
  const constants: string[] = [];
  const listedRow = (row: DetailRow) => {
    if (!refs.includes(row.ref) || !applies.has(row.ref)) return;
    const outcome = outcomeOf(run, row.ref, known);
    if (!outcome.write) return;
    const actual = run.results[row.ref]?.cells ?? {};
    const decision = run.decisions?.[row.ref];
    // A text of the user's own belongs in the column that differs.
    const own = decision?.choice === 'value' ? decision.value : null;
    const differing = Object.keys(actual);
    let marked = false;
    const cells = spec.columns.map(({ title, from, values }) => {
      const given = values?.[row.ref];
      if (given === undefined && values && !from) empty.push(`${row.ref} "${title}"`);
      const listed = from ? (row.cells[source.columns.indexOf(from)] ?? '') : '';
      const decided = from ? outcome.cells?.[from] : undefined;
      if (outcome.conflict && from && actual[from] !== undefined) {
        marked = true;
        return t(`${KEY}.conflict`, { requirement: listed, code: actual[from] });
      }
      if (own !== null && differing.length === 1 && from === differing[0]) return own;
      const cell = decided ?? given ?? listed;
      if (given === undefined && LONE_CONSTANT.test(cell)) constants.push(`${row.ref} "${title}" ${cell}`);
      return cell;
    });
    // The difference is not in a cell the table shows: say it at the end of the row.
    if (outcome.conflict && !marked) {
      cells[cells.length - 1] = t(`${KEY}.conflict`, { requirement: cells.at(-1) ?? '', code: outcome.conflict.code });
    }
    if (own !== null && !cells.some((cell) => cell.includes(own))) {
      problems.push(`${row.ref}: the user wrote "${own}"; put it in values for the column it belongs to`);
    }
    table.rows.push(cells);
    shown.push(row.ref);
  };
  const addedRow = (extra: ExtraFeature, after: DetailRow) => {
    if ((!refs.includes(after.ref) && !refs.includes(extra.id)) || !outcomeOf(run, extra.id, known).write) return;
    table.rows.push(
      spec.columns.map(({ title, from, values, merge }) => {
        // A merged column holds the name of a group, which the row after it shares.
        const group = merge && from ? after.cells[source.columns.indexOf(from)] : undefined;
        const cell = values?.[extra.id] ?? (from ? extra.row?.cells[from] : undefined) ?? group;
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
  return { table, refs: shown, problems };
}

const CODE_FILE = /[\w./\\-]*\w\.(?:c|cc|cpp|h|hpp|s|ld|icf|cmake)\b(?::\d+)?/gi;
const CONSTANT = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;
const IDENTIFIER = /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g;

/** What must not reach a customer: code files, identifiers, keys. Words the list itself uses are fine. */
export function leaksIn(run: ManualRun, text: string, template: string): string[] {
  const allowed = new Set(
    [
      template,
      ...run.list.items.map((item) => `${item.title} ${item.requirement}`),
      ...run.list.tables.flatMap((table) => [table.columns.join(' '), ...table.rows.map((row) => row.cells.join(' '))]),
    ].flatMap((source): string[] => source.match(IDENTIFIER) ?? [])
  );
  const evidence = [...Object.values(run.results), ...run.extras].flatMap((entry) => entry.evidence);
  const names = new Set(
    evidence.flatMap(({ seen, condition }): string[] => `${seen} ${condition ?? ''}`.match(IDENTIFIER) ?? [])
  );
  const found = new Set([
    ...(text.match(CODE_FILE) ?? []),
    ...(text.match(CONSTANT) ?? []).filter((name) => !allowed.has(name)),
    ...(text.match(IDENTIFIER) ?? []).filter((name) => names.has(name) && !allowed.has(name)),
  ]);
  const problems = found.size ? [`names from the code: ${[...found].slice(0, 20).join(', ')}`] : [];
  const secret = text
    .split('\n')
    .map((line) => maskSecrets(line, '', [line]))
    .find((line) => line.includes(MASK));
  if (secret !== undefined) problems.push(`a key or password, masked here: "${secret.trim().slice(0, 120)}"`);
  return problems;
}

/** Remarks for editors that do not belong in a finished text; "to confirm" alone is common in menus. */
const DOUBT = /待确认|待核实|\bTB[CD]\b|\bto be (?:confirmed|verified)\b|^\W*to confirm\W*:.{0,40}/im;

export type ReadyChapter = { content: Content[]; tables: Record<string, FilledTable>; covered: string[] };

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
  const inTables = new Set<string>();
  for (const [name, spec] of Object.entries(text.tables)) {
    const filled = fillTable(run, spec, known, t);
    problems.push(...filled.problems.map((problem) => `table ${name}: ${problem}`));
    if (spec.like && spec.like > tablesIn(word, chapter).length) {
      problems.push(`table ${name}: the template's chapter has no table ${spec.like}`);
    }
    tables[name] = filled.table;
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
  const possible = [...refsOf(run, module), ...run.extras.map((extra) => extra.id)];
  const covers = expandRefs(text.covers, possible);
  const left = expandRefs(
    text.left_out.map(({ ref }) => ref),
    possible
  );
  const wrong = [...covers.unknown, ...left.unknown];
  if (wrong.length) problems.push(`${wrong.join(', ')}: no such entries in this module`);
  const barred = covers.refs.filter((ref) => !owed.includes(ref));
  if (barred.length) problems.push(`${barred.join(', ')}: decided not to be in the manual; take them out of the text`);
  const covered = [...new Set([...covers.refs, ...inTables])];
  const missing = owed.filter((ref) => !covered.includes(ref) && !left.refs.includes(ref));
  if (missing.length) {
    problems.push(
      `not covered: ${missing.slice(0, 40).join(', ')}${missing.length > 40 ? ` and ${missing.length - 40} more` : ''}. Write them and add them to covers, or give left_out with the reason`
    );
  }
  const open = covers.refs.filter((ref) => {
    const outcome = outcomeOf(run, ref, known);
    return outcome.write && outcome.conflict;
  });
  if (open.length && !text.markdown.includes(t(`${KEY}.open`))) {
    problems.push(`${open.join(', ')}: not decided yet; write both values and mark them ${t(`${KEY}.open`)}`);
  }
  const doubt = open.length ? undefined : DOUBT.exec(text.markdown.replaceAll(t(`${KEY}.open`), ''))?.[0];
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
  return { content, tables, covered, problems };
}

/** Reads a submitted chapter; what does not have the right form is a problem, not an error. */
export function readChapter(data: unknown): { text: ChapterText } | { problems: string[] } {
  const parsed = chapterSchema.safeParse(data);
  if (!parsed.success) {
    return {
      problems: parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join('.') || 'data'}: ${issue.message}`),
    };
  }
  const { markdown, tables, covers, left_out } = parsed.data;
  return { text: { markdown, tables, covers, left_out } as ChapterText };
}
