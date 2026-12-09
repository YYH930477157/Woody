import { describe, expect, it } from 'vitest';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { buildHeatMatrix, dayLoad, heatBucketOf, heatItems, heatLevel } from '@/renderer/pages/todo/heatmapModel';
import { NO_PROJECT_KEY } from '@/renderer/pages/todo/todoModel';

// Tue 2026-10-20 10:00 local time.
const NOW = new Date(2026, 9, 20, 10, 0).getTime();
const at = (day: number, hour = 0) => new Date(2026, 9, day, hour).getTime();

let next = 0;
const todo = (patch: Partial<ITodoItem>): ITodoItem => ({
  id: `t${++next}`,
  title: `Todo ${next}`,
  status: 'pending',
  source: 'manual',
  created_at: at(1),
  updated_at: at(1),
  ...patch,
});

describe('heatmap columns', () => {
  it('puts open todos in deadline columns and keeps waiting and done apart', () => {
    const cases: Array<[Partial<ITodoItem>, string | null]> = [
      [{ due_at: at(18) }, 'overdue'],
      [{ due_at: at(20, 17) }, 'today'],
      [{ due_at: at(21) }, 'tomorrow'],
      [{ due_at: at(26) }, 'week'],
      [{ due_at: at(27) }, 'later'],
      [{ due_at: null }, 'unscheduled'],
      [{ status: 'waiting', due_at: at(18) }, 'waiting'],
      [{ status: 'done', due_at: at(18) }, null],
    ];
    for (const [patch, bucket] of cases) expect(heatBucketOf(todo(patch), NOW)).toBe(bucket);
  });
});

describe('project x deadline matrix', () => {
  const items = [
    todo({ title: 'virgo-today', project: 'Virgo 06', due_at: at(20, 17) }),
    todo({ title: 'virgo-later', project: 'Virgo 06', due_at: at(30) }),
    todo({ title: 'aries-overdue', project: 'Aries 2', due_at: at(17) }),
    todo({ title: 'loose-today', due_at: at(20, 9) }),
    todo({ title: 'loose-today-2', project: '  ', due_at: at(20, 12) }),
    todo({ title: 'leo-waiting', project: 'Leo', status: 'waiting' }),
    todo({ title: 'virgo-done', project: 'Virgo 06', status: 'done', due_at: at(17) }),
  ];

  it('orders rows by the most urgent work and keeps todos without a project last', () => {
    const matrix = buildHeatMatrix(items, NOW);

    expect(matrix.rows.map((row) => [row.project, row.total])).toEqual([
      ['Aries 2', 1],
      ['Virgo 06', 2],
      ['Leo', 1],
      [null, 2],
    ]);
    expect(matrix.rows[3].key).toBe(NO_PROJECT_KEY);
    expect(matrix.rows[1].cells).toMatchObject({ today: 1, later: 1, overdue: 0 });
    expect(matrix.columnTotals).toEqual({
      overdue: 1,
      today: 3,
      tomorrow: 0,
      week: 0,
      later: 1,
      unscheduled: 0,
      waiting: 1,
    });
    expect(matrix.total).toBe(6);
    expect(matrix.max).toBe(2);
  });

  it('lists the todos behind a cell, a row, a column or the whole table, soonest first', () => {
    const titles = (rowKey: string | null, bucket: Parameters<typeof heatItems>[1]['bucket']) =>
      heatItems(items, { rowKey, bucket }, NOW).map((item) => item.title);

    expect(titles(NO_PROJECT_KEY, 'today')).toEqual(['loose-today', 'loose-today-2']);
    expect(titles('Virgo 06', null)).toEqual(['virgo-today', 'virgo-later']);
    expect(titles(null, 'today')).toEqual(['loose-today', 'loose-today-2', 'virgo-today']);
    expect(titles(null, null)).toHaveLength(6);
    expect(titles('Virgo 06', 'overdue')).toEqual([]);
  });
});

describe('heat levels', () => {
  it('steps one todo at a time on small lists', () => {
    expect([0, 1, 2, 3, 4].map((count) => heatLevel(count, 2))).toEqual([0, 1, 2, 3, 4]);
  });

  it('spreads four steps over the busiest cell on large lists', () => {
    expect([1, 2, 3, 5, 8, 12].map((count) => heatLevel(count, 12))).toEqual([1, 1, 1, 2, 3, 4]);
  });
});

describe('heat calendar', () => {
  it('counts open todos due each day, with the waiting ones', () => {
    const load = dayLoad([
      todo({ due_at: at(20, 9) }),
      todo({ due_at: at(20, 17), status: 'waiting' }),
      todo({ due_at: at(20), status: 'done' }),
      todo({ due_at: null }),
      todo({ due_at: at(22) }),
    ]);

    expect(load.get(at(20))).toEqual({ total: 2, waiting: 1 });
    expect(load.get(at(22))).toEqual({ total: 1, waiting: 0 });
    expect(load.size).toBe(2);
  });
});
