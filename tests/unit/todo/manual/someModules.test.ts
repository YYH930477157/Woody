/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChapterLabel } from '@/common/types/todo/docStandards';
import { openWord } from '@process/services/memory/manual/office/template';
import {
  ANSWERS,
  DISPLAY_CHAPTER,
  EVENTS_CHAPTER,
  listFile,
  makeProject,
  planFor,
  submitAll,
  describeCode,
} from './fixtures';

/** A manual of only some modules of the list, as the user chose in the workbench or told the expert. */

type Project = Awaited<ReturnType<typeof makeProject>>;
let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-some-'));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const label = (title: string, source: ChapterLabel['source']): ChapterLabel => ({ title, level: 1, nth: 0, source });
const LABELS = [label('Display', 'generated'), label('Events', 'generated'), label('Service', 'by_hand')];
const [display, events] = planFor('').modules;
const REST = { from: [], tables: ['T2'], why: 'belongs to the events' };
const DISPLAY_ANSWERS = Object.fromEntries(Object.entries(ANSWERS).filter(([unit]) => unit.startsWith('check-1')));

/** What the workbench does for the user's choice. */
async function ordered(modules: string[] | undefined, labels = LABELS): Promise<Project> {
  const project = await makeProject(root, labels);
  await describeCode(root);
  const { output } = planFor(root);
  const types = ['单相', '三相'];
  project.service.order(root, { list: path.join(root, 'list.xlsx'), types, output, modules, review: false });
  project.service.setDriven(root, true);
  return project;
}
const start = (project: Project, change: object = {}) =>
  project.call({
    op: 'start',
    data: { ...planFor(root), modules: [display], not_covered: [REST], ...change },
  });

/** The display chapter alone, up to the decisions. */
async function decided(): Promise<Project> {
  const project = await ordered(['显示']);
  expect((await start(project)).error).toBeFalsy();
  await submitAll(project, DISPLAY_ANSWERS);
  const code = { choice: 'code' as const, value: '' };
  await project.service.decided(root, { decisions: { R2: code, E1: { choice: 'omit', value: '' } }, chapters: {} });
  return project;
}

describe('planning a manual of some modules', () => {
  it('shows the agent only those modules, and what happens to the rest', async () => {
    const { text } = await (await ordered(['显示'])).call({ op: 'survey' });
    expect(text).toContain('- 显示: 2 / 1 / 0');
    expect(text).not.toContain('- 事件: ');
    expect(text).toContain('The user only wants these modules now');
    expect(text).not.toContain('Write exactly the chapters marked WRITE');
  });

  it('needs no reason for other modules and chapters, but one for a table nobody took', async () => {
    const project = await ordered(['显示']);
    const { text } = await start(project, { not_covered: [] });
    expect(text).toContain('detail table T2');
    expect(text).not.toMatch(/module "事件"|Events is to be written/);
    expect((await start(project)).error).toBeFalsy();
    expect(await project.service.view(root)).toMatchObject({ only: ['显示'], checked: { done: 0, total: 3 } });
  });

  it('refuses a module the user did not choose', async () => {
    const { error, text } = await start(await ordered(['显示']), { modules: [display, events], not_covered: [] });
    expect(error).toBe(true);
    expect(text).toContain('the user only wants 显示 now; take "事件" out');
  });

  it('says nothing about modules that were not chosen, even when the agent gives a reason', async () => {
    const project = await ordered(['显示']);
    const other = { from: ['事件'], tables: [], why: 'not chosen' };
    await start(project, { not_covered: [other, REST], no_entries: [{ chapter: 'C5', why: 'not chosen' }] });
    expect((await project.service.view(root))!.not_covered).toEqual([{ modules: ['事件列表'], why: REST.why }]);
  });

  it('writes the whole manual when no module is chosen, whatever the agent says', async () => {
    const project = await ordered(undefined);
    expect((await start(project, { only: ['显示'] })).text).toContain('module "事件" (2 entries) is in no module');
  });

  it('can be told by an agent the user talks to, with names the list has', async () => {
    const project = await makeProject(root, LABELS);
    const data = { ...planFor(root), modules: [display], not_covered: [REST] };
    const wrong = await project.call({ op: 'start', list: 'list.xlsx', data: { ...data, only: ['显示', '时钟'] } });
    expect(wrong.text).toContain('only: the list has no module "时钟"');
    const right = await project.call({ op: 'start', list: 'list.xlsx', data: { ...data, only: ['显示'] } });
    expect(right.error).toBeFalsy();
  });
});

describe('writing a manual of some modules', () => {
  it('has only their chapters in the file, and says so', async () => {
    const project = await decided();
    expect((await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER })).error).toBeFalsy();
    await project.call({ op: 'next' });
    const { built } = (await project.service.view(root))!;
    expect(built).toMatchObject({ draft: false, problems: [] });
    expect(built!.notes[0]).toContain('这次只写了这些模块：显示');
    const { chapters } = await openWord(built!.file);
    expect(chapters.map(({ title }) => title)).toEqual(['Display', 'Display list']);
  });

  it('refuses a reference to a chapter that is not in the file, after saying which it has', async () => {
    const project = await decided();
    expect((await project.call({ op: 'next' })).text).toContain('The file only has Display. No other chapter');
    const markdown = `${DISPLAY_CHAPTER.markdown}\n\nFor repairs see {{ref:Service}}.`;
    const { error, text } = await project.call({
      op: 'submit',
      unit: 'write-1',
      data: { ...DISPLAY_CHAPTER, markdown },
    });
    expect(error).toBe(true);
    expect(text).toContain('Service');
  });

  it('asks the user only about its own chapters', async () => {
    const { chapters } = await (await decided()).service.questions(root);
    expect(chapters.map(({ label: name, source }) => [name, source])).toEqual([['Display', 'generated']]);
  });

  it('stays with its modules in an update, also when one is renamed', async () => {
    const project = await decided();
    const scroll = ['轮显', 'D-1', '是', '显示功能', '自动轮流显示', '', '自动轮显，每屏 5 秒', ''];
    const light = ['轮显', 'D-1', '是', '显示功能', '', '', '按键后背光点亮 10 秒', ''];
    const voltage = ['低电压', 'E-1', '是', '事件', '', '', '电压低于 180 V 时记录事件', ''];
    const port = ['红外口', 'C-1', '是', '通信', '', '', '可以通过红外口读数', ''];
    const list = path.join(root, 'new.xlsx');
    const rows = [
      ['01', 'YY-MM-DD', 'Date', '√', '√'],
      ['02', 'XXXXXX.XX', 'Total energy', '√', '√'],
    ];
    await fs.writeFile(list, listFile([scroll, light, voltage, port], rows, [['Standard', 1, 'Power down']]));
    const { output, cover } = planFor(root);
    await project.service.update(root, { list, output, cover });
    expect(await project.service.view(root)).toMatchObject({
      placed: true,
      only: ['显示', '显示功能'],
      written: { total: 1 },
      update: { unplaced: [] },
    });
  });
});

describe('making a manual of some modules the whole one', () => {
  const input = () => ({ list: path.join(root, 'list.xlsx'), output: planFor(root).output, cover: [] });

  it('keeps what is checked and written, and asks for a place for the rest first', async () => {
    const project = await decided();
    await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER });
    await project.call({ op: 'next' });
    const { unplaced, recheck } = await project.service.changes(root, { ...input(), add: 'all' });
    expect(unplaced.join()).toContain('事件');
    // Nothing of the display is looked at again.
    expect(recheck).toBe(0);

    await project.service.update(root, { ...input(), add: 'all' });
    expect((await project.service.step(root)).kind).toBe('place');
    project.service.setDriven(root, true);
    const placed = await project.call({ op: 'submit', unit: 'place', data: { modules: [events] } });
    expect(placed.error).toBeFalsy();
    const rest = Object.fromEntries(Object.entries(ANSWERS).filter(([unit]) => unit.startsWith('check-2')));
    await submitAll(project, rest);
    // Nothing waits for the user; the display chapter is still the one from before.
    expect(await project.service.step(root)).toMatchObject({ kind: 'write', title: expect.stringContaining('Events') });
    const { differences } = await project.service.questions(root);
    expect(differences.find(({ ref }) => ref === 'R2')).toMatchObject({ decision: { choice: 'code' }, isNew: false });
    const code = { choice: 'code' as const, value: '' };
    const decisions = { R2: code, E1: { choice: 'omit' as const, value: '' }, 'T2:4': code };
    await project.service.decided(root, { decisions, chapters: {} });
    // The display chapter is still the one from before; only the events are left to write.
    expect(await project.service.step(root)).toMatchObject({ kind: 'write', title: expect.stringContaining('Events') });
    expect((await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER })).error).toBeFalsy();
    await project.call({ op: 'next' });
    const view = (await project.service.view(root))!;
    expect(view.only).toEqual([]);
    const { chapters } = await openWord(view.built!.file);
    expect(chapters.map(({ title }) => title)).toEqual(expect.arrayContaining(['Display', 'Events', 'Service']));
  });

  it('can take in one more module and leave the others out', async () => {
    const project = await decided();
    await project.service.update(root, { ...input(), add: ['事件'] });
    expect((await project.service.view(root))!.only).toEqual(['显示', '事件']);
    expect((await project.service.step(root)).kind).toBe('place');
  });

  it('adds nothing to a manual that is whole already, nor when nothing is chosen', async () => {
    const project = await decided();
    await project.service.update(root, { ...input(), add: [] });
    expect((await project.service.view(root))!.only).toEqual(['显示']);
    expect((await project.service.step(root)).kind).not.toBe('place');
  });
});
