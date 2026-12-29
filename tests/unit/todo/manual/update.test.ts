/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ManualDecision } from '@/common/types/todo/manualRun';
import type { ManualRun } from '@process/services/memory/manual/types';
import { checkUnits } from '@process/services/memory/manual/checks';
import { openWord } from '@process/services/memory/manual/office/template';
import { writeTrace } from '@process/services/memory/manual/office/trace';
import { checkText } from '@process/services/memory/manual/texts';
import { readSheets } from '@process/services/memory/docLibrary/excel';
import {
  DISPLAY_CHAPTER,
  EVENTS_CHAPTER,
  SOURCES,
  listFile,
  makeProject,
  planFor,
  submitAll,
  translate,
  writeTemplate,
} from './fixtures';

type Project = Awaited<ReturnType<typeof makeProject>>;
type Rows = Parameters<typeof listFile>;
let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-update-'));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const SCROLL = ['轮显', 'D-1', '是', '显示', '自动轮流显示', '', '自动轮显，每屏 5 秒', ''];
const LIGHT = ['轮显', 'D-1', '是', '显示', '', '', '按键后背光点亮 10 秒', ''];
const COLOUR = ['背光颜色', 'D-2', '否', '显示', '', '', '背光可以改颜色', ''];
const VOLTAGE = ['低电压', 'E-1', '是', '事件', '', '', '电压低于 180 V 时记录事件', ''];
const MAGNET = ['磁场', 'E-2', '是', '事件', '', '', '检测到磁场时记录事件', ''];
const MAIN: Rows[0] = [SCROLL, LIGHT, COLOUR, VOLTAGE, MAGNET];
const DISPLAY: Rows[1] = [
  ['01', 'YY-MM-DD', 'Date', '√', '√'],
  ['02', 'XXXXXX.XX', 'Total energy', '√', '√'],
  ['31', 'XXX.X', 'Voltage L2', '×', '√'],
];
const EVENTS: Rows[2] = [
  ['Standard', 1, 'Power down'],
  ['Standard', 2, 'Power up'],
  ['Fraud', 40, 'Cover opened'],
];

const code = (): ManualDecision => ({ choice: 'code', value: '' });
const DECISIONS = { R2: code(), 'T2:4': code(), E1: { choice: 'omit' as const, value: '' } };
const list = () => path.join(root, 'list.xlsx');
const state = async () =>
  JSON.parse(await fs.readFile(path.join(root, '.woody', 'manual', 'run.json'), 'utf8')) as ManualRun;
const source = (name: string, change: (text: string) => string) =>
  fs.writeFile(path.join(root, name), change(SOURCES[name]));
const write = (project: Project, unit: string, data: unknown) => project.call({ op: 'submit', unit, data });
const input = (over: object = {}) => ({
  list: list(),
  output: path.join(root, 'out', 'Demo.docx'),
  cover: planFor(root).cover,
  ...over,
});

/** A finished manual for the first version of list and code. */
async function finished(deps: Parameters<typeof makeProject>[2] = {}): Promise<Project> {
  const project = await makeProject(root, [], deps);
  await fs.writeFile(list(), listFile(MAIN, DISPLAY, EVENTS));
  await project.call({ op: 'survey', list: list() });
  expect((await project.call({ op: 'start', list: list(), data: planFor(root) })).error).toBeFalsy();
  await submitAll(project);
  await project.service.decided(root, { decisions: DECISIONS, chapters: {} });
  expect((await write(project, 'write-1', DISPLAY_CHAPTER)).error).toBeFalsy();
  expect((await write(project, 'write-2', EVENTS_CHAPTER)).error).toBeFalsy();
  await project.call({ op: 'next' });
  expect((await project.service.view(root))!.built).toMatchObject({ draft: false, problems: [] });
  return project;
}

describe('an update to a new list', () => {
  it('has nothing to do when nothing changed, and leaves the earlier files alone', async () => {
    const project = await finished();
    const { file: before } = (await project.service.view(root))!.built!;
    const bytes = await fs.readFile(before);
    expect(await project.service.changes(root, input())).toEqual({
      list: { added: 0, changed: 0, removed: 0 },
      code: 0,
      build: null,
      recheck: 0,
      places: 0,
      chapters: [],
      unplaced: [],
    });
    await project.service.update(root, input({ cover: [{ from: 'Version 0.9', to: 'Version 2.0' }] }));
    expect(await project.service.step(root)).toEqual({ kind: 'build' });
    await project.call({ op: 'next' });
    const { built } = (await project.service.view(root))!;
    expect(built!.file).not.toBe(before);
    expect(built!.notes.join()).toContain('没有需要重写的章节');
    expect(await fs.readFile(before)).toEqual(bytes);
  });

  it('checks only what is new or changed, moves the rest along, and writes only the chapter concerned', async () => {
    const project = await finished();
    const lower = VOLTAGE.map((cell) => cell.replace('180', '170'));
    await fs.writeFile(
      list(),
      listFile([COLOUR, SCROLL, LIGHT, lower, MAGNET], DISPLAY, [
        EVENTS[0],
        ['Standard', 3, 'Clock set'],
        EVENTS[1],
        EVENTS[2],
      ])
    );
    await project.service.update(root, input());
    const run = await state();
    expect(run.update!.recheck).toEqual({ R5: 'list', 'T2:3': 'new' });
    expect(run.update!.changes).toMatchObject({ list: { added: 1, changed: 1, removed: 0 }, recheck: 2 });
    // The scroll time was R2 and is R3 now, the cover event was row 4 and is row 5.
    expect(run.results.R3).toMatchObject({ verdict: 'differs', value: 'Each screen shows for 8 seconds' });
    expect(run.decisions).toEqual({ R3: code(), 'T2:5': code(), E1: DECISIONS.E1 });
    expect(run.written.C2.covers).toEqual(['R3-R4']);

    const asked = await project.call({ op: 'next' });
    expect(asked.text).toContain('Unit check-2-1');
    expect(asked.text).toContain('it said: 电压低于 180 V 时记录事件');
    expect(asked.text).toContain('earlier answer: match');
    expect(asked.text).not.toContain('R6');
    const seen = [{ file: 'src/events.c', line: 8, seen: 'voltage_now < 1800' }];
    await write(project, 'check-2-1', { results: [{ refs: ['R5'], verdict: 'unchanged', evidence: seen }] });
    await write(project, 'check-2-2', {
      results: [
        { refs: ['T2:3'], verdict: 'match', evidence: [{ file: 'src/events.c', line: 2, seen: 'LOG_STANDARD, 1' }] },
      ],
    });
    // Everything matches, so the user is not asked again.
    expect(await project.service.step(root)).toMatchObject({ kind: 'write', unit: 'write-2' });
    const again = await project.call({ op: 'next' });
    expect(again.text).toMatch(/- R5, T2:3: something else holds/);
    await write(project, 'write-2', {
      ...EVENTS_CHAPTER,
      markdown: EVENTS_CHAPTER.markdown.replace('180', '170'),
    });
    expect(await project.service.step(root)).toEqual({ kind: 'build' });
    await project.call({ op: 'next' });
    const { built } = (await project.service.view(root))!;
    expect(built).toMatchObject({ draft: false, problems: [] });
    expect(built!.notes[0]).toContain('重写了这些章节');
    const sheets = await readSheets(built!.trace);
    const rows = sheets.find(({ name }) => name === '本次更新')!.rows.map(({ cells }) => cells);
    expect(rows.slice(1).map(([ref, , , reason]) => [ref, reason])).toEqual([
      ['R5', '列表改了'],
      ['T2:3', '列表新增'],
    ]);
  });

  it('tells the writer what is gone', async () => {
    const project = await finished();
    await fs.writeFile(list(), listFile([SCROLL, COLOUR], DISPLAY, EVENTS));
    await project.service.update(root, input());
    const run = await state();
    expect(run.update!.removed.map(({ title }) => title)).toHaveLength(3);
    expect(run.update!.emptied).toEqual([]);
    expect((await project.call({ op: 'next' })).text).toContain(
      'no longer in the list, take it out of the text: D-1 轮显: 按键后背光点亮 10 秒'
    );
  });

  it('asks before it removes a chapter without entries', async () => {
    const project = await finished();
    const onlyDisplay = path.join(root, 'only.xlsx');
    await fs.writeFile(onlyDisplay, listFile([SCROLL, LIGHT, COLOUR], DISPLAY, []));
    await project.service.update(root, input({ list: onlyDisplay }));
    const run = await state();
    expect(run.update!.emptied).toEqual(['C5']);
    expect(run.chapters).toEqual({ C5: 'delete' });
    expect(await project.service.step(root)).toEqual({ kind: 'decide' });
    const { emptied, chapters } = await project.service.questions(root);
    expect(emptied).toEqual(['Events']);
    expect(chapters.find(({ id }) => id === 'C5')!.choice).toBe('delete');
  });

  it('asks for a place for a module and a table that are new', async () => {
    const project = await finished();
    const port = ['红外口', 'C-1', '是', '通信', '', '', '可以通过红外口读数', ''];
    await fs.writeFile(
      list(),
      listFile([...MAIN, port], DISPLAY, EVENTS, [
        {
          name: '波特率',
          rows: [
            ['速率', '说明'],
            ['9600', '默认'],
          ],
        },
      ])
    );
    await project.service.update(root, input());
    expect((await state()).update!.changes.unplaced).toEqual(['通信', '波特率']);
    expect(await project.service.step(root)).toMatchObject({ kind: 'place', unit: 'place' });
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('the list\'s module "通信" (1 entries) is in no module');
    const refused = await write(project, 'place', { modules: [{ name: 'Communication', from: ['通信'] }] });
    expect(refused.text).toMatch(/no chapter[\s\S]*detail table T3 "波特率" is in no module/);
    expect((await project.service.view(root))!.checked).toEqual({ done: 0, total: 0 });
    const placed = await write(project, 'place', {
      modules: [{ name: 'Communication', from: ['通信'], tables: ['T3'], chapter: 'C4' }],
    });
    expect(placed.error).toBeFalsy();
    expect((await state()).update!.changes).toMatchObject({ recheck: 2, chapters: ['Relay'], unplaced: [] });
    expect(await project.service.step(root)).toMatchObject({ kind: 'check', unit: 'check-3-1' });
  });

  it('checks what was left out before and has a chapter now', async () => {
    const project = await finished();
    const port = ['红外口', 'C-1', '是', '通信', '', '', '可以通过红外口读数', ''];
    const clock = ['时钟', 'K-1', '是', '时钟', '', '', '每天误差不超过 0.5 秒', ''];
    const rates = {
      name: '波特率',
      rows: [
        ['速率', '说明'],
        ['9600', '默认'],
      ],
    };
    await fs.writeFile(list(), listFile([...MAIN, port], DISPLAY, EVENTS, [rates]));
    await project.service.update(root, input());
    const leftOut = { not_covered: [{ from: ['通信'], tables: ['T3'], why: 'Not for the user' }] };
    expect((await write(project, 'place', leftOut)).error).toBeFalsy();
    expect((await state()).update!.changes.recheck).toBe(0);
    await fs.writeFile(list(), listFile([...MAIN, port, clock], DISPLAY, EVENTS, [rates]));
    await project.service.update(root, input());
    expect((await project.service.view(root))!.placed).toBe(false);
    const placed = await write(project, 'place', {
      modules: [{ name: 'Communication', from: ['通信', '时钟'], tables: ['T3'], chapter: 'C4' }],
    });
    expect(placed.error).toBeFalsy();
    const { plan, update } = await state();
    expect(plan.not_covered).toEqual([]);
    expect(update!.recheck).toEqual({ R7: 'open', 'T3:2': 'open', R8: 'new' });
    expect((await project.service.view(root))!.placed).toBe(true);
  });

  it('still asks about a chapter without entries after another update, and keeps one that has some again', async () => {
    const project = await finished();
    await fs.writeFile(list(), listFile([SCROLL, LIGHT, COLOUR], DISPLAY, []));
    await project.service.update(root, input());
    await project.service.update(root, input());
    expect(await state()).toMatchObject({ update: { emptied: ['C5'] }, chapters: { C5: 'delete' } });
    expect(await project.service.step(root)).toEqual({ kind: 'decide' });
    await fs.writeFile(list(), listFile(MAIN, DISPLAY, []));
    await project.service.update(root, input());
    const { modules } = (await state()).plan;
    const placed = await write(project, 'place', { modules: [{ name: modules[1].name, from: ['事件'] }] });
    expect(placed.error).toBeFalsy();
    const run = await state();
    expect([run.update!.emptied, run.chapters]).toEqual([[], {}]);
    expect(run.update!.recheck).toMatchObject({ R5: 'new', R6: 'new' });
  });

  it('keeps a module that was renamed where it was', async () => {
    const project = await finished();
    const renamed = MAIN.map((row) => row.map((cell) => (cell === '事件' ? '事件记录' : cell)));
    await fs.writeFile(list(), listFile(renamed, DISPLAY, EVENTS));
    await project.service.update(root, input());
    const { plan, update } = await state();
    expect(plan.modules[1].from).toEqual(['事件记录']);
    expect(update!.placed).toBe(true);
  });

  it('is refused when the new list lacks the chosen type, or the template a written chapter', async () => {
    const project = await finished();
    await fs.writeFile(
      list(),
      listFile(
        MAIN,
        DISPLAY.map((row) => [...row.slice(0, 3), '', row[4]]),
        EVENTS
      )
    );
    await expect(project.service.update(root, input())).rejects.toThrow('manualRun.typeGone\n单相');
    await fs.writeFile(list(), listFile(MAIN, DISPLAY, EVENTS));
    const before = await state();
    before.outline![4] = '1 Renamed\n1';
    await fs.writeFile(path.join(root, '.woody', 'manual', 'run.json'), JSON.stringify(before));
    await expect(project.service.changes(root, input())).rejects.toThrow('manualRun.templateChanged');
    expect((await state()).update).toBeUndefined();
  });

  it('follows chapters that moved in the template', async () => {
    const project = await finished();
    const before = await state();
    // As if a chapter had stood in front of the others when the manual was written.
    before.outline = ['1 Gone\n1', ...before.outline!];
    const moved = (id: string) => `C${Number(id.slice(1)) + 1}`;
    for (const module of before.plan.modules) module.chapter = moved(module.chapter);
    before.written = Object.fromEntries(Object.entries(before.written).map(([id, text]) => [moved(id), text]));
    await fs.writeFile(path.join(root, '.woody', 'manual', 'run.json'), JSON.stringify(before));
    await project.service.update(root, input());
    const run = await state();
    expect(run.plan.modules.map(({ chapter }) => chapter)).toEqual(['C2', 'C5']);
    expect(Object.keys(run.written).toSorted()).toEqual(['C2', 'C5']);
  });
});

describe('an update to new code', () => {
  const faster = (text: string) => `/* new\n * head */\n\n${text.replace('SCROLL_SECONDS 8', 'SCROLL_SECONDS 9')}`;
  const answer = (over: object) => ({
    results: [
      {
        refs: ['R2'],
        evidence: [{ file: 'src/display.c', line: 4, seen: 'SCROLL_SECONDS' }],
        verdict: 'unchanged',
        ...over,
      },
    ],
  });

  it('checks what rests on changed code, and moves the other evidence to its new lines', async () => {
    const project = await finished();
    await source('src/display.c', faster);
    await project.service.update(root, input());
    const run = await state();
    expect(run.update!.recheck).toEqual({ R2: 'code' });
    expect(run.results.R3.evidence).toMatchObject([{ line: 5, compiled: 'compiled' }]);
    expect(run.results['T1:2'].evidence).toMatchObject([{ line: 6 }]);
    expect(run.extras).toMatchObject([{ id: 'E1', evidence: [{ line: 9 }] }]);
    expect(run.update!.places).toEqual([
      { file: 'src/display.c', start: 4, end: 4, name: 'SCROLL_SECONDS', kind: 'macro', isNew: false },
    ]);
  });

  it('asks the user only about an answer that is another one than before', async () => {
    const project = await finished();
    await source('src/display.c', faster);
    await project.service.update(root, input());
    await write(project, 'check-1-1', answer({}));
    const changed = await project.call({ op: 'next' });
    expect(changed.text).toMatch(/Unit check-0-1 [\s\S]*src\/display.c:4-4 macro SCROLL_SECONDS/);
    await write(project, 'check-0-1', { extra: [] });
    expect(await project.service.step(root)).toEqual({ kind: 'build' });
    expect((await state()).decisions!.R2).toEqual(code());

    // Until the decision, the answer can still be another one.
    await write(
      project,
      'check-1-1',
      answer({ verdict: 'differs', value: 'Each screen shows for 9 seconds', details: {} })
    );
    expect(await project.service.step(root)).toEqual({ kind: 'decide' });
    const view = (await project.service.view(root))!;
    expect(view).toMatchObject({ decided: false, undecided: 1 });
    const { differences } = await project.service.questions(root);
    expect(differences[0]).toMatchObject({ ref: 'R2', isNew: true, decision: null });
    expect(differences.filter(({ isNew }) => isNew)).toHaveLength(1);

    await project.call({ op: 'next' });
    const sheets = await readSheets((await state()).confirm!);
    const cells = Object.fromEntries(sheets[0].rows.map((row) => [row.cells[0], row.cells]));
    expect([cells.R2[7] ?? '', cells.R2[9]]).toEqual(['', '新']);
    expect(cells['T2:4'][7]).toBe('按代码写');
    await project.service.decided(root, { decisions: { ...DECISIONS }, chapters: {} });
    expect(await project.service.step(root)).toMatchObject({ kind: 'write', unit: 'write-1' });
  });

  it('checks again what a new macro or the build switches on, and what was searched for in vain', async () => {
    let on = false;
    const project = await finished({
      compiled: () => async (places) =>
        places.map(({ file, line }) =>
          file === 'src/events.c' && line === 6 && !on
            ? { state: 'skipped', condition: 'defined(MAGNET_SENSOR)' }
            : { state: 'compiled' }
        ),
    });
    on = true;
    await project.service.update(root, input());
    expect((await state()).update!.recheck).toEqual({ R6: 'code' });

    on = false;
    await project.service.update(root, input());
    await write(project, 'check-2-1', {
      results: [{ refs: ['R6'], verdict: 'missing', searched: ['hall_probe', 'anti magnet'] }],
    });
    await project.service.update(root, input());
    expect((await state()).update!.recheck).toEqual({});
    await fs.writeFile(path.join(root, 'src', 'hall.c'), 'void read_hall_probe(void) { sample(); }\n');
    await project.service.update(root, input());
    expect((await state()).update!.recheck).toEqual({ R6: 'code' });
    expect((await state()).update!.places).toMatchObject([{ name: 'read_hall_probe', isNew: true }]);
  });

  it('checks everything again for another build, and when the code of then is not known', async () => {
    let build = 'product=a1';
    const project = await finished({ build: async () => build });
    build = 'product=b2';
    const { recheck, build: other } = await project.service.changes(root, input());
    expect(other).toEqual({ before: 'product=a1', now: 'product=b2' });
    // Four entries, one that is not supported, two display rows, three events and one feature beyond the list.
    expect(recheck).toBe(11);
    await project.service.update(root, input());
    expect((await state()).update!.recheck.R4).toBe('open');
    build = 'product=a1';
    await fs.rm(path.join(root, '.woody', 'manual', (await state()).code!));
    expect(await project.service.changes(root, input())).toMatchObject({ code: null, build: null, recheck: 11 });
  });

  it('asks again about a feature beyond the list when the list or its code changed', async () => {
    const project = await finished();
    const listed = ['L2 电压', 'D-3', '是', '显示', '', '', '显示 L2 电压', ''];
    await fs.writeFile(list(), listFile([...MAIN, listed], DISPLAY, EVENTS));
    await project.service.update(root, input());
    const run = await state();
    expect(run.extras).toEqual([]);
    expect(run.update!.extras).toMatchObject([{ id: 'E1', title: 'Voltage of L2' }]);
    const evidence = [{ file: 'src/display.c', line: 6, seen: '0x31' }];
    await write(project, 'check-1-1', { results: [{ refs: ['R7'], verdict: 'match', details: {}, evidence }] });
    expect((await project.call({ op: 'next' })).text).toContain('E1 Voltage of L2: Shows the voltage of phase 2');
    // Still there and still to be left out, as the user decided.
    const silent = await project.call({ op: 'submit', unit: 'check-1-2', data: { results: [] } });
    expect(silent).toMatchObject({ error: true, text: expect.stringContaining('This unit takes "extra"') });
    await write(project, 'check-1-2', { extra: [{ id: 'E1', evidence }] });
    expect(await state()).toMatchObject({ extras: [{ id: 'E1' }], decisions: { E1: DECISIONS.E1 } });
    // A new one never gets the number of an old one.
    await write(project, 'check-1-2', { extra: [{ title: 'Other', text: 'Something else', evidence }] });
    expect((await state()).extras.map(({ id }) => id)).toEqual(['E1', 'E2']);
    const trace = path.join(root, 'trace.xlsx');
    await writeTrace(await state(), trace, await openWord(project.template), translate);
    const rows = (await readSheets(trace)).find(({ name }) => name === '本次更新')!.rows.map(({ cells }) => cells);
    expect(rows.slice(1).map(([ref, , , reason]) => [ref, reason])).toEqual([
      ['R7', '列表新增'],
      ['E1', '列表或代码改了'],
      ['E2', '这次新发现'],
    ]);
  });

  it('does not take a feature beyond the list twice when another unit reports it too', async () => {
    const project = await finished();
    const listed = ['L2 电压', 'D-3', '是', '显示', '', '', '显示 L2 电压', ''];
    await fs.writeFile(list(), listFile([...MAIN, listed], DISPLAY, EVENTS));
    await project.service.update(root, input());
    expect((await project.call({ op: 'next' })).text).toContain('leave these out of extra: E1 Voltage of L2\n');
    const evidence = [{ file: 'src/display.c', line: 6, seen: '0x31' }];
    const again = { title: 'voltage of L2', text: 'Phase 2 is shown', evidence };
    await write(project, 'check-1-1', {
      results: [{ refs: ['R7'], verdict: 'match', details: {}, evidence }],
      extra: [again],
    });
    expect((await state()).extras).toMatchObject([{ id: 'E1', text: 'Phase 2 is shown' }]);
    // What the user decided about is what counts, once its own unit confirms it.
    await write(project, 'check-1-2', { extra: [{ id: 'E1', evidence }] });
    expect(await state()).toMatchObject({ extras: [{ id: 'E1' }], decisions: { E1: DECISIONS.E1 } });
    expect((await state()).extras).toHaveLength(1);
  });

  it('says what the list has now when it asks again about a feature beyond it', async () => {
    const project = await finished();
    const listed = ['L2 电压', 'D-3', '是', '显示', '', '', '显示 L2 电压', ''];
    await fs.writeFile(list(), listFile([...MAIN, listed], DISPLAY, EVENTS));
    await project.service.update(root, input());
    const evidence = [{ file: 'src/display.c', line: 6, seen: '0x31' }];
    await write(project, 'check-1-1', { results: [{ refs: ['R7'], verdict: 'match', details: {}, evidence }] });
    const { text } = await project.call({ op: 'next' });
    expect(text).toMatch(/New or changed in the list since.*:\nR7 .*L2 电压/);
    expect(text).not.toContain('R2 ');
  });

  it('says that the list is the same when only the code behind such a feature changed', async () => {
    const project = await finished();
    await source('src/display.c', (text) => text.replace('0x31', '0x32'));
    await project.service.update(root, input());
    const run = await state();
    const unit = checkUnits(run).find(({ extras }) => extras.length > 0)!;
    expect(checkText(run, unit, null, '')).toContain('No entry of the list is new or changed, so it still lacks them.');
  });

  it('carries on with an update that was not finished', async () => {
    const project = await finished();
    await source('src/display.c', faster);
    await project.service.update(root, input());
    const lower = VOLTAGE.map((cell) => cell.replace('180', '170'));
    await fs.writeFile(list(), listFile([SCROLL, LIGHT, COLOUR, lower, MAGNET], DISPLAY, EVENTS));
    await project.service.update(root, input());
    const { update } = await state();
    expect(update!.recheck).toEqual({ R2: 'open', R5: 'list' });
    expect(update!.before.R2).toMatchObject({ result: { verdict: 'differs' }, decision: code() });
    expect(update!.places).toMatchObject([{ name: 'SCROLL_SECONDS' }]);
    await write(project, 'check-1-1', answer({}));
    expect((await state()).decisions!.R2).toEqual(code());
  });

  it('carries a feature beyond the list along, with its decision and its place in a table', async () => {
    const project = await finished();
    const file = path.join(root, '.woody', 'manual', 'run.json');
    const run = await state();
    run.extras[0].row = { after: 'T1:2', cells: { 代码: '32' } };
    await fs.writeFile(file, JSON.stringify(run));
    const listed = (code: string) => ['L2 电压', code, '是', '显示', '', '', '显示 L2 电压', ''];
    const shown = [...DISPLAY, ['33', 'XXX.X', 'Voltage L3', '√', '√']];
    await fs.writeFile(list(), listFile([...MAIN, listed('D-3')], shown, EVENTS));
    await project.service.update(root, input());
    expect((await state()).update).toMatchObject({
      extras: [{ id: 'E1' }],
      before: { E1: { decision: DECISIONS.E1 } },
    });

    await fs.writeFile(list(), listFile([...MAIN, listed('D-3')], [['00', 'X', 'Test', '√', '√'], ...shown], EVENTS));
    await project.service.update(root, input());
    expect((await state()).update).toMatchObject({
      extras: [{ id: 'E1', row: { after: 'T1:3' } }],
      before: { E1: { decision: DECISIONS.E1 } },
    });
  });

  it('can be asked for by the expert, but not while Woody hands out the work', async () => {
    const project = await finished();
    await source('src/display.c', faster);
    project.service.setDriven(root, true);
    expect((await project.call({ op: 'update' })).error).toBe(true);
    project.service.setDriven(root, false);
    const { text } = await project.call({ op: 'update', data: { output: path.join(root, 'out', 'V2.docx') } });
    expect(text).toContain('Source files changed: 1.');
    expect(text).toContain('1 entries to check again');
    expect(text).toContain('1 new or changed places');
    expect((await project.service.view(root))!.output).toContain('V2.docx');
  });
});

describe('the build of a manual', () => {
  const targets = ['Keil m.uvprojx: One', 'Keil m.uvprojx: Two'];

  it('is one of the targets, and holds for every question about the code', async () => {
    const asked: (string | undefined)[] = [];
    const project = await makeProject(root, [], {
      build: async (_, chosen) => chosen ?? null,
      builds: async () => targets,
      compiled: (_, chosen) => async (places) => {
        asked.push(chosen);
        return places.map(() => ({ state: 'compiled' }));
      },
    });
    expect((await project.call({ op: 'survey', list: 'list.xlsx' })).text).toContain('Keil m.uvprojx: One; Keil');
    const start = (build: string) =>
      project.call({ op: 'start', list: 'list.xlsx', data: { ...planFor(root), build } });
    expect((await start('Two')).text).toContain('there is no "Two"');
    await start(targets[1]);
    expect((await project.call({ op: 'next' })).text).toContain(`"build": "${targets[1]}"`);
    const evidence = [{ file: 'src/display.c', line: 2, seen: 'BACKLIGHT_SECONDS 10' }];
    await write(project, 'check-1-1', { results: [{ refs: ['R3'], verdict: 'match', details: {}, evidence }] });
    expect(asked).toEqual([targets[1]]);
  });

  it('does not count code that the linker left out', async () => {
    const project = await makeProject(root, [], {
      compiled: () => async (places) => places.map(() => ({ state: 'compiled', leftOut: 'show_light' })),
    });
    await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
    const evidence = [{ file: 'src/display.c', line: 2, seen: 'BACKLIGHT_SECONDS 10' }];
    const { text } = await write(project, 'check-1-1', {
      results: [{ refs: ['R3'], verdict: 'match', details: {}, evidence }],
    });
    expect(text).toContain('the linker left show_light out of the program');
    const other = await write(project, 'check-1-1', { results: [{ refs: ['R3'], verdict: 'not_built', evidence }] });
    expect(other.text).toContain('Saved 1 entries');
  });
});

it('needs a template that can be opened', async () => {
  const project = await finished();
  await writeTemplate(path.join(root, 'template.docx'));
  await fs.writeFile(path.join(root, 'template.docx'), 'text');
  await expect(project.service.changes(root, input())).rejects.toThrow();
});
