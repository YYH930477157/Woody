/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';
import { DOC_EXPERT_ID, type BuiltinLanguage, type ModuleGuideView } from '@/common/types/todo/docStandards';
import type { ManualDrive } from '@/common/types/todo/manualRun';
import type { ManualOrder } from '@process/services/memory/manual';
import { areaNames } from '@process/services/memory/manual/checks/guides';
import { createHandOver, type HandOverOptions } from '@process/services/memory/manual/workbench/handOver';
import { ANSWERS, DISPLAY_CHAPTER, makeProject, planFor, submitAll, translate } from '../fixtures';

/** What happens when somebody asks the documentation expert for a manual in the chat. */

const GUIDES: ModuleGuideView[] = [
  { id: 'display', name: '显示', words: ['显示', 'display'], text: '每个画面：\n- 停留多久', origin: 'builtin' },
  { id: 'event', name: '事件', words: ['事件', 'event'], text: '什么时候记录', origin: 'builtin' },
];
const AREAS = [
  { name: '显示', called: { zh: '显示', en: 'Display' } },
  { name: '事件', called: { zh: '事件', en: 'Events' } },
];
const member = (assistant_id: string, slot_id: string) => ({
  assistant_id,
  slot_id,
  conversation_id: `chat-${slot_id}`,
});
const teamAt = (id: string, workspace: string, ...assistants: object[]): TTeam =>
  ({ id, name: `工作台 ${id}`, workspace, assistants }) as unknown as TTeam;

let root: string;
let project: Awaited<ReturnType<typeof makeProject>>;
let teams: TTeam[];
let drive: ManualDrive | null;
let builds: string[];
const start = vi.fn<(team_id: string, workspace: string, order?: ManualOrder) => void>();
const tell = vi.fn(async () => {});

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-hand-'));
  project = await makeProject(root, [], { guides: () => GUIDES, builds: async () => builds });
  teams = [teamAt('t1', root, member('woody-meter-lead', 'lead'), member(DOC_EXPERT_ID, 'doc'))];
  drive = null;
  builds = ['A1', 'A3'];
  start.mockReset();
  tell.mockClear();
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const handOver = (over: Partial<HandOverOptions> = {}) =>
  createHandOver({
    manual: project.service,
    drive: { start, state: () => drive },
    teams: async () => teams,
    isBusy: async () => false,
    lists: async () => [],
    areas: () => AREAS,
    meant: (names) => areaNames(GUIDES, names),
    language: () => 'en',
    output: async (team: TTeam, language?: BuiltinLanguage) => path.join(root, `${team.id}_${language ?? 'own'}.docx`),
    tell,
    t: translate,
    ...over,
  });
const write = (data?: object, over: Partial<HandOverOptions> = {}, request: object = {}) =>
  handOver(over).answer(root, { op: 'write', ...request, ...(data ? { data } : {}) });
const ordered = () => start.mock.calls[0]?.[2];

/** A finished manual of the display, written along the list. */
const finished = async () => {
  const [display] = planFor(root).modules;
  const rest = { from: [], tables: ['T2'], why: 'not now' };
  const data = { ...planFor(root), modules: [display], not_covered: [rest], only: ['显示'] };
  expect((await project.call({ op: 'start', list: 'list.xlsx', data })).error).toBeFalsy();
  await submitAll(project, Object.fromEntries(Object.entries(ANSWERS).filter(([unit]) => unit.startsWith('check-1'))));
  const { guides } = JSON.parse(await fs.readFile(path.join(root, '.woody', 'manual', 'run.json'), 'utf8'));
  const none = guides.C2.questions.map(({ id }: { id: string }) => ({
    q: id,
    state: 'none',
    searched: ['a_1', 'b_2'],
  }));
  await project.call({ op: 'submit', unit: 'check-1-4', data: { answers: none } });
  const saved = await project.call({
    op: 'submit',
    unit: 'write-1',
    data: { ...DISPLAY_CHAPTER, covers: ['R2', 'R3', 'E1'] },
  });
  if (saved.error) throw new Error(saved.text);
  await project.call({ op: 'next' });
  expect((await project.service.view(root))!.built).toBeTruthy();
};

describe('asking for a manual in the chat', () => {
  it('starts the work of Woody without any requirement list, in the language of the standard', async () => {
    const { text, error } = await write({ modules: ['显示模块'], wishes: '给最终用户看' });
    expect(error).toBeFalsy();
    expect(start).toHaveBeenCalledWith('t1', root, {
      list: '',
      types: [],
      modules: ['显示'],
      output: path.join(root, 't1_en_Display.docx'),
      review: true,
      language: 'en',
      wishes: '给最终用户看',
    });
    expect(text).toContain('in English');
    expect(text).toContain('end your turn');
  });

  it('follows the requirement list there is, and the language the user asked for', async () => {
    const list = path.join(root, 'list.xlsx');
    await write({ modules: ['显示'], language: 'zh' }, { lists: async () => [path.join(root, 'plan.xlsx'), list] });
    expect(ordered()).toMatchObject({
      list,
      modules: ['显示'],
      language: 'zh',
      output: path.join(root, 't1_zh_显示.docx'),
    });
  });

  it('leaves the list aside on request', async () => {
    await write({}, { lists: async () => [path.join(root, 'list.xlsx')] }, { list: 'none' });
    expect(ordered()).toMatchObject({ list: '', output: path.join(root, 't1_en.docx') });
  });

  it('leaves the language to a template of the company', async () => {
    const { text } = await write({ language: 'en' }, { language: () => undefined });
    expect(ordered()).not.toHaveProperty('language');
    expect(text).toContain('in the language of the template');
  });

  it.each([
    ['a module the list does not have', { modules: ['时钟'] }, { list: 'list.xlsx' }, 'has no module 时钟'],
    ['a list that cannot be read', {}, { list: 'plan.xlsx' }, 'cannot be read as a requirement list'],
    ['a build there is not', { build: 'B9' }, {}, 'one of A1; A3'],
    ['a file that is not a Word file', { output: 'manual.pdf' }, {}, 'full path ending in .docx'],
    ['data in another form', { modules: 'all' }, {}, 'modules: '],
  ])('refuses %s, and says what it takes', async (_, data, request, problem) => {
    const { text, error } = await write(data, {}, request);
    expect(error).toBe(true);
    expect(text).toContain(problem);
    expect(start).not.toHaveBeenCalled();
  });

  describe('for a project without a configured build', () => {
    beforeEach(async () => {
      project = await makeProject(root, [], {
        guides: () => GUIDES,
        build: async () => null,
        builds: async () => builds,
      });
    });

    it('has the agent choose the target of the product, or go on without one', async () => {
      const { text, error } = await write({ modules: ['显示'] });
      expect(error).toBe(true);
      expect(text).toContain('One of: A1; A3.');
      expect(start).not.toHaveBeenCalled();
      await write({ build: 'A3' });
      expect(ordered()).toMatchObject({ build: 'A3' });
      start.mockClear();
      expect((await write({ build: 'none' })).text).toContain('No build is configured');
      expect(ordered()).not.toHaveProperty('build');
    });

    it('takes the only target there is', async () => {
      builds = ['A1'];
      expect((await write()).text).toContain('Checked against the build A1');
      expect(ordered()).toMatchObject({ build: 'A1' });
    });
  });

  it('takes the workbench whose expert is at work when two have the same project', async () => {
    teams = [...teams, teamAt('t2', `${root}${path.sep}`, member(DOC_EXPERT_ID, 'doc2'))];
    await write({}, { isBusy: async (id) => id === 'chat-doc2' });
    expect(start.mock.calls[0][0]).toBe('t2');
  });

  it('has the agent do it itself where no workbench can', async () => {
    teams = [teamAt('t1', path.join(root, 'other'), member(DOC_EXPERT_ID, 'doc')), teamAt('t2', root)];
    const { text, error } = await write({});
    expect(error).toBe(true);
    expect(text).toContain('Do it yourself with this tool');
  });

  it('says why when the backend does not answer', async () => {
    const { text, error } = await write({}, { teams: async () => Promise.reject(new Error('offline')) });
    expect(error).toBe(true);
    expect(text).toContain('offline');
  });

  it('starts nothing twice', async () => {
    drive = { state: 'running', id: 1, step: null, conversation_id: null, approval: false, message: '', others: [] };
    const { text } = await write({ modules: ['事件'] });
    expect(text).toContain('is being written already');
    expect(start).not.toHaveBeenCalled();
  });
});

describe('asking for a manual while there is one', () => {
  it('goes on with one that is not finished, but asks before another takes its place', async () => {
    await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
    const other = await write({ modules: ['显示'] });
    expect(other.text).toContain('Another manual is not finished yet');
    expect(start).not.toHaveBeenCalled();
    await write();
    expect(start).toHaveBeenCalledWith('t1', root);
    start.mockClear();
    await write({ modules: ['显示'] }, {}, { restart: true });
    expect(ordered()).toMatchObject({ modules: ['显示'], restart: true });
  });

  const lists = async () => [path.join(root, 'list.xlsx')];
  const along = { lists, language: () => undefined };

  it('writes another module as a manual of its own, and says how to have both in one', async () => {
    await finished();
    const { text } = await write({ modules: ['事件'] }, along);
    expect(ordered()).toMatchObject({ modules: ['事件'], restart: true, output: path.join(root, 't1_own_事件.docx') });
    expect(text).toContain('The manual of 显示 stays');
  });

  it('adds it to the finished one on request, and keeps what was checked', async () => {
    await finished();
    const { text, error } = await write({ modules: ['事件'], add: true }, along);
    expect(error).toBeFalsy();
    expect(text).toContain('This goes on from the finished manual');
    expect(text).not.toContain('Call next.');
    expect(start).toHaveBeenCalledWith('t1', root);
    const view = (await project.service.view(root))!;
    expect(view.only).toEqual(['显示', '事件']);
    expect(view.verdicts.match).toBeGreaterThan(0);
  });

  it('writes the chapter again that the user wants otherwise, whatever the standard says by now', async () => {
    await finished();
    const { text } = await write({ modules: ['显示'], change: '操作步骤写细一点' });
    expect(text).toContain('Written again with that wish: Display');
    expect(text).toContain('The file is Demo.docx as before');
    expect(start).toHaveBeenCalledWith('t1', root);
    expect((await project.service.view(root))!.list).toBeTruthy();
    expect((await project.call({ op: 'next' })).text).toContain('操作步骤写细一点');
  });

  it('gives up another manual that was stopped before it was planned, and changes this one', async () => {
    await finished();
    project.service.order(root, { list: '', types: [], output: path.join(root, 'other.docx'), review: false });
    await write({ modules: ['显示'], change: '操作步骤写细一点' });
    expect((await project.call({ op: 'next' })).text).toContain('操作步骤写细一点');
  });

  it('changes nothing for a chapter that is not there, and names those that are', async () => {
    await finished();
    const { text, error } = await write({ modules: ['事件'], change: '短一点' });
    expect(error).toBe(true);
    expect(text).toContain('there are: Display');
    expect(start).not.toHaveBeenCalled();
    expect((await project.service.view(root))!.built).toBeTruthy();
  });

  it('writes from the beginning when the finished one was made from something else', async () => {
    await finished();
    await write({ modules: ['显示'] });
    expect(ordered()).toMatchObject({ list: '', modules: ['显示'], restart: true });
  });
});

describe('when Woody has finished it', () => {
  it('has the expert tell the user, once, with the points to look at', async () => {
    const service = handOver();
    await service.answer(root, { op: 'write' });
    await service.ended('t1', root, 'stuck');
    expect(tell).not.toHaveBeenCalled();
    await finished();
    await service.ended('t1', root, 'done');
    await service.ended('t1', root, 'done');
    expect(tell).toHaveBeenCalledTimes(1);
    const [team_id, slot_id, text] = tell.mock.calls[0] as unknown as string[];
    expect([team_id, slot_id]).toEqual(['t1', 'doc']);
    expect(text).toContain('Demo.docx');
    expect(text).toContain('这次只写了这些模块：显示');
  });

  it('names what differs from the list and what nothing answers, so that the user can look', async () => {
    const seen = async (over: object) => {
      const view = async () => ({ ...(await project.service.view(root))!, ...over });
      const service = handOver({ manual: { ...project.service, view } });
      await service.answer(root, { op: 'write' });
      await finished();
      await service.ended('t1', root, 'done');
      return (tell.mock.lastCall as unknown as string[])[2];
    };
    const withList = await seen({ fresh: 3, questions: 2 });
    expect(withList).toContain('- 需求列表和代码有 3 处不一致');
    expect(withList).toContain('- 有 2 个问题在代码和需求列表里都查不到答案');
  });

  it('says nothing in the chat about one that was started in the workbench', async () => {
    await finished();
    await handOver().ended('t1', root, 'done');
    expect(tell).not.toHaveBeenCalled();
  });
});

describe('the other calls of the tool', () => {
  it('go to the manual as before', async () => {
    const service = handOver();
    expect((await service.answer(root, { op: 'survey', list: 'list.xlsx' })).text).toContain('- 显示: 2 / 1 / 0');
    expect((await service.answer(undefined, { op: 'write' })).error).toBe(true);
    expect(start).not.toHaveBeenCalled();
  });
});
