/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * What changed between two versions of a requirement list. Rows move when somebody inserts one, so
 * entries are paired by what they say, never by their place.
 */

import { factColumns, typesTicked } from '../list';
import type { DetailRow, DetailTable, RequirementItem, RequirementList } from '../types';

export type ListChanges = {
  /** Place before to place now, for entries that are still there. */
  refs: Map<string, string>;
  /** Tables by id, before to now. */
  tables: Map<string, string>;
  /** Places now of entries that say something else than before. */
  changed: Set<string>;
  added: string[];
  /** Places before. */
  removed: string[];
};

/** More pairs than this are not compared one by one: such a list was rewritten. */
const MAX_PAIRS = 250_000;
const ALIKE = 0.55;

const pairsOfLetters = (text: string): Map<string, number> => {
  const squeezed = text.replace(/\s+/g, '').toLowerCase();
  const found = new Map<string, number>();
  for (let index = 0; index < squeezed.length - 1; index++) {
    const pair = squeezed.slice(index, index + 2);
    found.set(pair, (found.get(pair) ?? 0) + 1);
  }
  return found;
};
/** How much two texts have in common, from 0 to 1. */
function likeness(a: string, b: string): number {
  if (a === b) return 1;
  const [left, right] = [pairsOfLetters(a), pairsOfLetters(b)];
  const size = (pairs: Map<string, number>) => [...pairs.values()].reduce((sum, count) => sum + count, 0);
  const total = size(left) + size(right);
  if (total === 0) return 0;
  let shared = 0;
  for (const [pair, count] of left) shared += Math.min(count, right.get(pair) ?? 0);
  return (2 * shared) / total;
}

type Pairing<T> = { same: [T, T][]; changed: [T, T][]; removed: T[]; added: T[] };

/** Pairs entries that say the same in their order, then the rest by `score`, best first. */
function pair<T>(before: readonly T[], now: readonly T[], says: (entry: T) => string, score: (a: T, b: T) => number) {
  const out: Pairing<T> = { same: [], changed: [], removed: [], added: [] };
  const waiting = new Map<string, T[]>();
  for (const entry of now) waiting.set(says(entry), [...(waiting.get(says(entry)) ?? []), entry]);
  const left: T[] = [];
  for (const entry of before) {
    const match = waiting.get(says(entry))?.shift();
    if (match === undefined) left.push(entry);
    else out.same.push([entry, match]);
  }
  const found = new Set(out.same.map(([, entry]) => entry));
  const rest = now.filter((entry) => !found.has(entry));
  const scores =
    left.length * rest.length > MAX_PAIRS
      ? []
      : left.flatMap((a) => rest.map((b) => ({ a, b, value: score(a, b) })).filter(({ value }) => value >= ALIKE));
  const used = new Set<T>();
  for (const { a, b } of scores.toSorted((x, y) => y.value - x.value)) {
    if (used.has(a) || used.has(b)) continue;
    used.add(a).add(b);
    out.changed.push([a, b]);
  }
  out.removed = left.filter((entry) => !used.has(entry));
  out.added = rest.filter((entry) => !used.has(entry));
  return out;
}

const itemSays = ({ ref: _ref, ...item }: RequirementItem): string => JSON.stringify(item);
function itemScore(a: RequirementItem, b: RequirementItem): number {
  const text = likeness(a.requirement, b.requirement);
  const same = (x: string, y: string) => x !== '' && x === y;
  // The same number or title is a strong sign, but both are often given to several rows.
  return (
    (same(a.id, b.id) ? 0.4 : 0) + (same(a.title, b.title) ? 0.2 : 0) + (a.module === b.module ? 0.1 : 0) + text / 2
  );
}

/** A column in which every row has a text of its own, in both versions: it names the rows. */
function keyColumn(before: DetailTable, now: DetailTable, types: readonly string[]): string | undefined {
  const isKey = (table: DetailTable, column: string) => {
    const at = table.columns.indexOf(column);
    const cells = table.rows.map((row) => row.cells[at]);
    return at >= 0 && cells.every(Boolean) && new Set(cells).size === cells.length;
  };
  return factColumns(before, types).find((column) => isKey(before, column) && isKey(now, column));
}

function tableRows(before: DetailTable, now: DetailTable, types: readonly string[]): Pairing<DetailRow> {
  // A column that is new only matters where it says something.
  const columns = [...new Set([...factColumns(before, types), ...factColumns(now, types)])];
  const cellsOf = (row: DetailRow, table: DetailTable) =>
    columns.map((column) => row.cells[table.columns.indexOf(column)] ?? '');
  const owner = new Map([before, now].flatMap((table) => table.rows.map((row) => [row, table] as const)));
  const key = keyColumn(before, now, types);
  const says = (row: DetailRow) => {
    const table = owner.get(row)!;
    const ticked = typesTicked(table, row.cells, types);
    // All of them is the same as a table that does not tell them apart.
    const isAll = !ticked || table.marks.every((column) => !types.includes(column) || ticked.includes(column));
    return JSON.stringify([cellsOf(row, table), row.struck, isAll ? null : ticked]);
  };
  return pair(before.rows, now.rows, says, (a, b) => {
    const [left, right] = [cellsOf(a, before), cellsOf(b, now)];
    if (key) return left[columns.indexOf(key)] === right[columns.indexOf(key)] ? 1 : 0;
    const filled = left.filter((cell, index) => cell || right[index]).length;
    return filled ? left.filter((cell, index) => cell && cell === right[index]).length / filled : 0;
  });
}

/** The tables that are the same ones: by sheet and title, else by what they hold. */
function pairTables(before: readonly DetailTable[], now: readonly DetailTable[]): [DetailTable, DetailTable][] {
  const pairs: [DetailTable, DetailTable][] = [];
  const free = new Set(now);
  const take = (matches: (a: DetailTable, b: DetailTable) => boolean) => {
    for (const table of before) {
      if (pairs.some(([known]) => known === table)) continue;
      const match = [...free].find((other) => matches(table, other));
      if (!match) continue;
      free.delete(match);
      pairs.push([table, match]);
    }
  };
  const alike = (a: DetailTable, b: DetailTable) => {
    const shared = a.columns.filter((column) => b.columns.includes(column)).length;
    return shared / Math.max(a.columns.length, b.columns.length);
  };
  take((a, b) => a.sheet === b.sheet && a.title === b.title);
  take((a, b) => a.sheet === b.sheet && alike(a, b) > 0.5);
  take((a, b) => a.title === b.title && alike(a, b) > 0.5);
  take((a, b) => alike(a, b) === 1);
  return pairs;
}

/** `types`: the types of the product the manual is for now; other tick columns for types do not matter to it. */
export function compareLists(before: RequirementList, now: RequirementList, types: readonly string[]): ListChanges {
  const items = pair(before.items, now.items, itemSays, itemScore);
  const tables = pairTables(before.tables, now.tables);
  const rows = tables.map(([a, b]) => tableRows(a, b, types));
  const all: Pairing<{ ref: string }>[] = [items, ...rows];
  const known = new Set(tables.flat());
  const rest = (list: RequirementList) =>
    list.tables.filter((table) => !known.has(table)).flatMap((table) => table.rows.map(({ ref }) => ref));
  return {
    refs: new Map(all.flatMap(({ same, changed }) => [...same, ...changed].map(([a, b]) => [a.ref, b.ref] as const))),
    tables: new Map(tables.map(([a, b]) => [a.id, b.id])),
    changed: new Set(all.flatMap(({ changed }) => changed.map(([, { ref }]) => ref))),
    added: [...all.flatMap(({ added }) => added.map(({ ref }) => ref)), ...rest(now)],
    removed: [...all.flatMap(({ removed }) => removed.map(({ ref }) => ref)), ...rest(before)],
  };
}
