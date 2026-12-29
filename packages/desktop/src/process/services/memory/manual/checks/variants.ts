/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * One manual is written for all types of a product. What only some of them have is kept with the
 * entry: from the tick columns of the list, else from what was found in the code.
 */

import { tickColumns, typesTicked } from '../list';
import type { DetailTable, ManualRun, RequirementList } from '../types';

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The types that have a row; null when the table does not tell, or all of them do. */
function ticksOf(table: DetailTable, cellOf: (column: string) => string, types: readonly string[]): string[] | null {
  const ticked = typesTicked(table, table.columns.map(cellOf), types);
  return ticked && ticked.length < table.marks.filter((column) => types.includes(column)).length ? ticked : null;
}

/** The types an entry holds for, when not for all. `cells`: those of a row that were decided otherwise. */
export function onlyTypes(run: ManualRun, ref: string, cells?: Record<string, string>): string[] | null {
  const { shared, types } = run.plan;
  if (!shared) return null;
  const extra = run.extras.find(({ id }) => id === ref);
  const place = extra ? extra.row?.after : ref;
  const table = run.list.tables.find(({ id }) => id === place?.split(':')[0]);
  const row = table?.rows.find((entry) => entry.ref === place);
  if (table && row && table.marks.some((column) => types.includes(column))) {
    return ticksOf(
      table,
      (column) =>
        (extra ? extra.row?.cells[column] : (cells?.[column] ?? row.cells[table.columns.indexOf(column)])) ?? '',
      types
    );
  }
  return (extra ?? run.results[ref])?.types ?? null;
}

/** What was handed in as types, by their names; `all` when it is every one of them. */
export function readTypes(
  { plan }: ManualRun,
  given: readonly string[]
): { types: string[]; strange: string[]; all: boolean } {
  const names = [...new Set(given.map((name) => name.trim()).filter(Boolean))];
  // Without names in the list or from the user, those of the code reader are taken.
  if (plan.types.length === 0) return { types: names, strange: [], all: false };
  const types = plan.types.filter((type) => names.some((name) => same(name, type)));
  return {
    types,
    strange: names.filter((name) => !plan.types.some((type) => same(name, type))),
    all: types.length === plan.types.length,
  };
}

const YES = /^(?:[√✓✔●]|是|有|支持|yes|y|true)$/i;
const NO = /^(?:[○×✗xX/-]?|否|无|不支持|no|n|false|n\/a)$/i;

/** Cells of the type columns as ticks and crosses, however they were written. */
export function readTicks(
  table: DetailTable,
  cells: Record<string, string>,
  types: readonly string[]
): { cells: Record<string, string>; odd: string[] } {
  const odd: string[] = [];
  const read = Object.entries(cells).map(([column, cell]): [string, string] => {
    if (!table.marks.includes(column) || !types.includes(column)) return [column, cell];
    const text = cell.trim();
    if (!YES.test(text) && !NO.test(text)) odd.push(column);
    return [column, YES.test(text) ? '√' : '×'];
  });
  return { cells: Object.fromEntries(read), odd };
}

/**
 * The types a new manual is for, by the titles of their columns where the list has these. `isAll`:
 * nothing else belongs to them, as the user saw and chose them; else those of the list join them.
 */
export function typesOfPlan(list: RequirementList, given: readonly string[], isAll: boolean): string[] {
  const marks = [...new Set(list.tables.flatMap((table) => table.marks))];
  const named = given.map((name) => name.trim()).filter(Boolean);
  const titles = named.map((name) => marks.find((column) => same(column, name)) ?? name);
  return [...new Set([...(isAll ? [] : tickColumns(list.tables).types), ...titles])];
}

/** The types an updated manual is for: those that are new in the list join it, those that left it go. */
export function typesNow({ plan, list: before }: ManualRun, now: RequirementList): string[] {
  const found = tickColumns(now.tables).types;
  // One from before there was one manual for all of them: what was chosen then no longer matters.
  if (!plan.shared) return found;
  const columnsIn = (list: RequirementList) => new Set(list.tables.flatMap(({ marks }) => marks));
  const [old, present] = [columnsIn(before), columnsIn(now)];
  return [
    ...plan.types.filter((type) => present.has(type) || !old.has(type)),
    ...found.filter((type) => !old.has(type) && !plan.types.includes(type)),
  ];
}

/** Rows that the list ticks for none of the types: no chapter has them. */
export const rowsForNone = (run: ManualRun): string[] =>
  run.plan.shared
    ? run.list.tables
        .filter(({ id }) => run.plan.modules.some(({ tables }) => tables.includes(id)))
        .flatMap((table) =>
          table.rows
            .filter((row) => !row.struck && typesTicked(table, row.cells, run.plan.types)?.length === 0)
            .map(({ ref }) => ref)
        )
    : [];

/** What the chapters call the types where that is another word; `own`: what this one says itself. */
export const typeNames = (
  run: ManualRun,
  chapter: string,
  own: Record<string, string> = {}
): Record<string, string> => ({
  ...Object.assign(
    {},
    ...Object.entries(run.written)
      .filter(([id]) => id !== chapter)
      .map(([, text]) => text.type_names ?? {})
  ),
  ...own,
});
