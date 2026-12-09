/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { dueInfo, NO_PROJECT_KEY, projectKey, startOfDay } from './todoModel';

/** Heatmap columns: when an open todo is due, with waiting todos kept apart because they are blocked on others. */
export type HeatBucket = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'unscheduled' | 'waiting';
export const HEAT_BUCKETS: HeatBucket[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'unscheduled', 'waiting'];

export type HeatLevel = 0 | 1 | 2 | 3 | 4;

/**
 * One-hue ramp on the brand scale, which runs the other way in dark mode, so more is always further
 * from the surface. Not Arco's primary steps: the accent setting rewrites only some of them.
 * Ink: primary text on the first step, black on the second, the surface color on the last two
 * (white in light mode, near-black in dark); each pair keeps at least 5.5:1 in both modes.
 */
export const HEAT_TONE: Record<Exclude<HeatLevel, 0>, string> = {
  1: 'bg-aou-3 text-t-primary',
  2: 'bg-aou-5 text-color-black',
  3: 'bg-aou-7 text-[var(--bg-base)]',
  4: 'bg-aou-9 text-[var(--bg-base)]',
};

/** One project; `project` is null for the row of todos without one. */
export type HeatRow = { key: string; project: string | null; cells: Record<HeatBucket, number>; total: number };

export type HeatMatrix = {
  rows: HeatRow[];
  columnTotals: Record<HeatBucket, number>;
  total: number;
  /** Largest single cell, which sets the color scale. */
  max: number;
};

/** A picked cell, row or column; null on either axis means any. */
export type HeatSelection = { rowKey: string | null; bucket: HeatBucket | null };

const emptyCells = (): Record<HeatBucket, number> => ({
  overdue: 0,
  today: 0,
  tomorrow: 0,
  week: 0,
  later: 0,
  unscheduled: 0,
  waiting: 0,
});

/** The column of an open todo; null for done ones, which the heatmap leaves out. */
export function heatBucketOf(item: ITodoItem, now = Date.now()): HeatBucket | null {
  if (item.status === 'done') return null;
  if (item.status === 'waiting') return 'waiting';
  const due = dueInfo(item, now);
  return due.kind === 'none' ? 'unscheduled' : due.kind;
}

// Rows with the most urgent work come first: overdue, then today, then the rest.
const PRESSURE_ORDER: HeatBucket[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'unscheduled', 'waiting'];

function comparePressure(a: HeatRow, b: HeatRow): number {
  // Todos without a project stay at the bottom.
  if (a.project === null || b.project === null) return a.project === null ? 1 : b.project === null ? -1 : 0;
  for (const bucket of PRESSURE_ORDER) {
    if (a.cells[bucket] !== b.cells[bucket]) return b.cells[bucket] - a.cells[bucket];
  }
  return b.total - a.total || a.project.localeCompare(b.project);
}

/** Project x deadline counts over the open todos in `items`. */
export function buildHeatMatrix(items: ITodoItem[], now = Date.now()): HeatMatrix {
  const rows = new Map<string, HeatRow>();
  const columnTotals = emptyCells();
  let total = 0;
  for (const item of items) {
    const bucket = heatBucketOf(item, now);
    if (!bucket) continue;
    const key = projectKey(item);
    let row = rows.get(key);
    if (!row) {
      row = { key, project: key === NO_PROJECT_KEY ? null : key, cells: emptyCells(), total: 0 };
      rows.set(key, row);
    }
    row.cells[bucket] += 1;
    row.total += 1;
    columnTotals[bucket] += 1;
    total += 1;
  }
  const sorted = [...rows.values()].toSorted(comparePressure);
  const max = sorted.reduce((most, row) => Math.max(most, ...HEAT_BUCKETS.map((bucket) => row.cells[bucket])), 0);
  return { rows: sorted, columnTotals, total, max };
}

/**
 * Color step for a count. Up to four todos each step is one todo, so small lists keep light cells;
 * past that the four steps spread over the largest cell.
 */
export function heatLevel(count: number, max: number): HeatLevel {
  if (count <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((4 * count) / Math.max(max, 4)))) as HeatLevel;
}

const byDue = (a: ITodoItem, b: ITodoItem) =>
  (a.due_at ?? Number.POSITIVE_INFINITY) - (b.due_at ?? Number.POSITIVE_INFINITY) || b.created_at - a.created_at;

/** The open todos behind a picked cell, row or column, soonest deadline first. */
export function heatItems(items: ITodoItem[], selection: HeatSelection, now = Date.now()): ITodoItem[] {
  return items
    .filter((item) => {
      const bucket = heatBucketOf(item, now);
      if (!bucket) return false;
      if (selection.bucket !== null && bucket !== selection.bucket) return false;
      return selection.rowKey === null || projectKey(item) === selection.rowKey;
    })
    .toSorted(byDue);
}

export type DayLoad = { total: number; waiting: number };

/** Open todos due on each day, for the heat calendar. */
export function dayLoad(todos: ITodoItem[]): Map<number, DayLoad> {
  const load = new Map<number, DayLoad>();
  for (const item of todos) {
    if (item.status === 'done' || item.due_at === null || item.due_at === undefined) continue;
    const day = startOfDay(item.due_at);
    const entry = load.get(day) ?? { total: 0, waiting: 0 };
    entry.total += 1;
    if (item.status === 'waiting') entry.waiting += 1;
    load.set(day, entry);
  }
  return load;
}
