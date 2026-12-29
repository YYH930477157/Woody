/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ManualOrder } from '@process/services/memory/manual';
import type { ManualRun } from '@process/services/memory/manual/types';
import { ANSWERS, DISPLAY_CHAPTER, EVENTS_CHAPTER, listFile, makeProject, planFor, submitAll } from '../fixtures';

const SCROLL = ['轮显', 'D-1', '是', '显示', '', '', '自动轮显，每屏 8 秒', ''];
const MAGNET = ['磁场', 'E-2', '是', '事件', '', '', '检测到磁场时记录事件', ''];
const VOLTAGE = ['低电压', 'E-1', '是', '事件', '', '', '电压低于 180 V 时记录事件', ''];
const MAIN = [SCROLL, MAGNET, VOLTAGE];
const DISPLAY = [
  ['01', 'YY-MM-DD', 'Date', '√', '√'],
  ['31', 'XXX.X', 'Voltage L2', '×', '√'],
];
const EVENTS = [['Standard', 1, 'Power down']];

const LCD = { file: 'src/display.c', line: 3, seen: 'lcd_items' };
/** The build leaves this one out. */
const SENSOR = { file: 'src/events.c', line: 6, seen: 'magnet_event' };
const LOW = { file: 'src/events.c', line: 8, seen: 'voltage_now < 1800' };

let root: string;
let project: Awaited<ReturnType<typeof makeProject>>;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-types-'));
  project = await makeProject(root);
  await fs.writeFile(path.join(root, 'list.xlsx'), listFile(MAIN, DISPLAY, EVENTS));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const list = () => path.join(root, 'list.xlsx');
const runFile = () => path.join(root, '.woody', 'manual', 'run.json');
const state = async () => JSON.parse(await fs.readFile(runFile(), 'utf8')) as ManualRun;
const submit = (unit: string, data: unknown) => project.call({ op: 'submit', unit, data });
const start = (data: object = {}) =>
  project.call({ op: 'start', list: 'list.xlsx', data: { ...planFor(root), ...data } });

type Results = Record<string, object[]>;
/** Everything checked, with `own` instead of the plain answers. */
async function checked(own: Results = {}, extra: object[] = []) {
  const units: Results = {
    'check-1-1': [
      { refs: 'R2', verdict: 'match', details: {}, evidence: [{ ...LCD, line: 1, seen: 'SCROLL_SECONDS 8' }] },
    ],
    'check-1-2': [{ refs: 'T1:2-3', verdict: 'match', evidence: [LCD] }],
    'check-2-1': [
      { refs: 'R3', verdict: 'not_built', evidence: [SENSOR] },
      { refs: 'R4', verdict: 'match', details: {}, evidence: [LOW] },
    ],
    'check-2-2': [
      {
        refs: 'T2:2',
        verdict: 'match',
        evidence: [{ ...LCD, file: 'src/events.c', line: 2, seen: 'LOG_STANDARD, 1' }],
      },
    ],
    ...own,
  };
  await submitAll(
    project,
    Object.fromEntries(
      Object.entries(units).map(([unit, results]) => [unit, { results, extra: unit === 'check-1-1' ? extra : [] }])
    )
  );
}
const table = (...columns: object[]) => ({
  list: { from: 'T1', columns: [{ title: '名称', values: { 'T1:2': '日期', 'T1:3': 'L2 电压' } }, ...columns] },
});
const TEXT = '显示屏依次显示各项数据，每屏 8 秒。\n\n{{table:list}}';
const write = (markdown: string, more: object = {}) =>
  submit('write-1', { markdown, tables: table({ title: '适用型号', types: true }), covers: ['R2'], ...more });
const tableOf = async () => {
  const { text } = await project.call({ op: 'next', unit: 'review-1' });
  const [, shown] = text.split('{{table:list}} in the manual:\n');
  return shown.split('\n\n')[0].split('\n');
};

describe('checking a list for all types of the product', () => {
  it('has all of them without being asked, and says so', async () => {
    const { text } = await start();
    expect(text).toContain('Started');
    expect((await state()).plan).toMatchObject({ types: ['单相', '三相'], shared: true });
    const unit = (await project.call({ op: 'next' })).text;
    expect(unit).toContain('One manual is written for all types of the product: 单相, 三相');
  });

  it('takes code that this build leaves out only for a type that is named', async () => {
    await start();
    const answer = (more: object) =>
      submit('check-2-1', { results: [{ refs: 'R3', verdict: 'match', details: {}, evidence: [SENSOR], ...more }] });
    expect((await answer({})).text).toContain('name the types that have it in types');
    expect((await answer({ types: ['两相'] })).text).toContain('types 两相: the types of this product are 单相, 三相');
    expect((await answer({ types: '三相' })).text).toContain('Saved 1 entries');
    expect((await state()).results.R3).toMatchObject({ verdict: 'match', types: ['三相'] });
  });

  it('forgets types that are all of them', async () => {
    await start();
    await submit('check-2-1', {
      results: [{ refs: 'R4', verdict: 'match', details: {}, types: ['三相', '单相'], evidence: [LOW] }],
    });
    expect((await state()).results.R4).not.toHaveProperty('types');
  });

  it('compares the ticks of a row too, however the answer writes them', async () => {
    await start();
    const answer = (cells: object) =>
      submit('check-1-2', { results: [{ refs: 'T1:3', verdict: 'differs', cells, evidence: [LCD] }] });
    expect((await answer({ 单相: 'maybe' })).text).toContain('cells 单相: √ or ×');
    expect((await answer({ 三相: '否' })).text).toContain('no type of the product has it then');
    await answer({ 单相: '是' });
    expect((await state()).results['T1:3'].cells).toEqual({ 单相: '√' });
  });

  it('wants to know which types have a row that the list lacks', async () => {
    await start();
    const row = (cells: object) =>
      submit('check-1-1', {
        results: [],
        extra: [{ title: 'L3', text: 'Voltage of L3', row: { after: 'T1:3', cells }, evidence: [LCD] }],
      });
    expect((await row({ Description: 'Voltage L3' })).text).toContain('tick the types that have it: "单相": "√"');
    expect((await row({ Description: 'Voltage L3', 三相: 'yes' })).text).toContain('1 extra features');
  });

  it('knows the names the user added, for a list without columns for them', async () => {
    const order: ManualOrder = {
      list: list(),
      types: ['DM-100', 'DM-300'],
      output: planFor(root).output,
      review: false,
    };
    await fs.writeFile(
      list(),
      listFile(
        MAIN,
        DISPLAY.map((row) => row.slice(0, 3)),
        EVENTS
      )
    );
    project.service.order(root, order);
    project.service.setDriven(root, true);
    expect((await project.call({ op: 'start', data: planFor(root) })).text).toContain('Started');
    const answer = { refs: 'R3', verdict: 'match', details: {}, evidence: [SENSOR] };
    expect((await submit('check-2-1', { results: [{ ...answer, types: ['DM-9'] }] })).text).toContain('DM-100, DM-300');
    await submit('check-2-1', { results: [{ ...answer, types: ['dm-300'] }] });
    expect((await state()).results.R3.types).toEqual(['DM-300']);
  });

  it('tells the user in the finished manual about rows that are ticked for no type', async () => {
    await fs.writeFile(list(), listFile(MAIN, [...DISPLAY, ['40', 'XX', 'Spare', '×', '']], EVENTS));
    await start();
    await checked();
    await write(TEXT, { type_names: { 三相: '三相表' } });
    const translated = { events: { from: 'T2', columns: [{ title: '名称', values: { 'T2:2': '停电' } }] } };
    const markdown = '电压低于 180 V 时记录事件。\n\n{{table:events}}';
    expect((await submit('write-2', { markdown, tables: translated, covers: ['R4'] })).text).toContain('is saved');
    expect((await project.call({ op: 'next' })).text).toContain('没有给任何型号打 √，没有写进手册：显示列表 (4)');
  });
});

describe('writing one manual for all types', () => {
  const ready = async (own?: Results) => {
    await start();
    await checked(own);
  };

  it('fills in for which types a row is, in the words of the chapter', async () => {
    await ready();
    expect((await project.call({ op: 'next' })).text).toContain('only 三相: T1:3');
    expect((await write(TEXT, { type_names: { 三相: '三相表' } })).error).toBeFalsy();
    expect(await tableOf()).toEqual(['| 名称 | 适用型号 |', '| 日期 | 全部 |', '| L2 电压 | 三相表 |']);
  });

  it('refuses a table that hides it, but not one that is all for one type', async () => {
    await ready();
    const hidden = await write(TEXT, { tables: table() });
    expect(hidden.text).toContain(
      'the reader cannot see that these rows are only for some types of the product: T1:3 (三相)'
    );
    const rows = (ref: string) => ({ ...table().list, rows: [ref] });
    const apart = { a: rows('T1:2'), b: rows('T1:3') };
    const text = (intro: string) => `每屏 8 秒。\n\n{{table:a}}\n\n${intro}\n\n{{table:b}}`;
    expect((await write(text('还显示：'), { tables: apart })).text).toContain('table b: the reader cannot see');
    expect((await write(text('三相表还显示：'), { tables: apart })).error).toBeFalsy();
  });

  it('refuses a text that does not name the type an entry is for, or a value that differs', async () => {
    const evidence = [{ ...LCD, line: 1, seen: 'SCROLL_SECONDS 8' }];
    const details = { by_type: '单相: 8 秒; 三相: 12 秒' };
    await ready({
      'check-1-1': [{ refs: 'R2', verdict: 'match', details, evidence }],
      'check-2-1': [
        { refs: 'R3', verdict: 'match', details: {}, types: ['三相'], evidence: [SENSOR] },
        { refs: 'R4', verdict: 'match', details: {}, evidence: [LOW] },
      ],
    });
    expect((await write(TEXT)).text).toContain('R2 by_type "单相: 8 秒; 三相: 12 秒"');
    await write(TEXT.replace('每屏 8 秒', '单相表每屏 8 秒，三相表每屏 12 秒'));
    const events = (markdown: string) => submit('write-2', { ...EVENTS_CHAPTER, markdown, covers: ['R3', 'R4'] });
    const text = '电压低于 180 V 时记录事件。检测到磁场时也记录事件。\n\n{{table:events}}';
    const translated = { events: { from: 'T2', columns: [{ title: '名称', values: { 'T2:2': '停电' } }] } };
    const both = (markdown: string) => submit('write-2', { markdown, tables: translated, covers: ['R3', 'R4'] });
    expect((await events(text)).text).toContain('R3 (三相)');
    expect((await both(text)).text).toContain('the text does not name them: R3 (三相)');
    expect((await both(text.replace('检测到', '三相表检测到'))).error).toBeFalsy();
  });

  it('tells names apart that begin alike', async () => {
    await fs.writeFile(
      list(),
      listFile(
        MAIN,
        DISPLAY.map((row) => row.slice(0, 3)),
        EVENTS
      )
    );
    await start({ types: ['DM-1', 'DM-100'] });
    await checked({
      'check-1-2': [
        { refs: 'T1:2', verdict: 'match', evidence: [LCD] },
        { refs: 'T1:3', verdict: 'match', types: ['DM-1'], evidence: [LCD] },
      ],
    });
    const rows = (ref: string) => ({ ...table().list, rows: [ref] });
    const text = (type: string) => `每屏 8 秒。\n\n{{table:a}}\n\n${type} 还显示：\n\n{{table:b}}`;
    const apart = { tables: { a: rows('T1:2'), b: rows('T1:3') } };
    expect((await write(text('DM-100'), apart)).text).toContain('table b: the reader cannot see');
    expect((await write(text('DM-1'), apart)).error).toBeFalsy();
  });

  it('asks for names in the language of the manual', async () => {
    await ready();
    const english = { ...DISPLAY_CHAPTER, covers: ['R2'], type_names: undefined };
    expect((await submit('write-1', english)).text).toContain('type_names: 三相 is not in the language of this manual');
    expect((await submit('write-1', { ...english, type_names: { 三相: 'Three-phase' } })).error).toBeFalsy();
  });

  it('goes by the code for which types have a row, unless the user wants it as listed', async () => {
    await ready({
      'check-1-2': [
        { refs: 'T1:2', verdict: 'match', evidence: [LCD] },
        { refs: 'T1:3', verdict: 'differs', cells: { 单相: '√' }, evidence: [LCD] },
      ],
    });
    await write(TEXT);
    expect((await tableOf()).at(-1)).toBe('| L2 电压 | 全部 |');
    await project.service.decided(root, { decisions: { 'T1:3': { choice: 'requirement', value: '' } }, chapters: {} });
    await write(TEXT);
    expect((await tableOf()).at(-1)).toBe('| L2 电压 | 三相 |');
  });
});

describe('the types of a manual that is updated', () => {
  const input = () => ({ list: list(), output: planFor(root).output, cover: planFor(root).cover });
  const changed = async (rows: (string | number)[][]) => {
    await fs.writeFile(list(), listFile(MAIN, rows, EVENTS));
    await project.service.update(root, input());
    return state();
  };

  it('has everything of a manual for one type asked again, for all of them', async () => {
    await start();
    await checked();
    const before = await state();
    delete before.plan.shared;
    before.plan.types = ['单相'];
    delete before.results['T1:3'];
    await fs.writeFile(runFile(), JSON.stringify(before));
    expect(await project.service.changes(root, input())).toMatchObject({ types: true, recheck: 6 });
    await project.service.update(root, input());
    const { plan, update, results } = await state();
    expect(plan).toMatchObject({ types: ['单相', '三相'], shared: true });
    expect(results).toEqual({});
    expect(update!.recheck).toMatchObject({ R2: 'types', 'T1:2': 'types', 'T1:3': 'open' });
  });

  it('looks again at a row whose types changed, and at nothing else', async () => {
    await start();
    await checked();
    const { update } = await changed([DISPLAY[0], [...DISPLAY[1].slice(0, 3), '√', '√']]);
    expect(update!.recheck).toEqual({ 'T1:3': 'list' });
  });

  it('drops a type that left the list', async () => {
    await start();
    await checked();
    expect((await changed(DISPLAY.map((row) => row.slice(0, 4)))).plan.types).toEqual(['单相']);
  });
});

it('needs no types: those the code reader names are taken', async () => {
  await fs.writeFile(
    list(),
    listFile(
      MAIN,
      DISPLAY.map((row) => row.slice(0, 3)),
      EVENTS
    )
  );
  await start();
  await submit('check-2-1', {
    ...(ANSWERS['check-2-1'] as object),
    results: [{ refs: 'R3', verdict: 'match', details: {}, types: ['三相表'], evidence: [SENSOR] }],
  });
  expect((await state()).results.R3.types).toEqual(['三相表']);
});
