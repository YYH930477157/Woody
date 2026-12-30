/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChapterLabel, ModuleGuideView } from '@/common/types/todo/docStandards';
import { areaNames, beyondGuides, guidesFor, readGuide } from '@process/services/memory/manual/checks/guides';
import type { ManualOrder } from '@process/services/memory/manual';
import { openWord } from '@process/services/memory/manual/office/template';
import type { ManualRun } from '@process/services/memory/manual/types';
import { SOURCES, makeProject } from '../fixtures';

/** A manual for a project without a requirement list: the checklists alone say what to look for. */

const guide = (id: string, name: string, words: string[], text: string): ModuleGuideView => ({
  id,
  name,
  words,
  text,
  origin: 'own',
});
const GUIDES = [
  guide('g1', 'Display', ['display', '显示'], 'For each mode:\n- How long each screen stays\nHow long the light is on'),
  guide('g2', 'Events', ['event', '事件'], 'What starts an event'),
  guide('g3', 'Prepayment', ['prepay'], 'How credit is loaded'),
];
const label = (title: string, source: ChapterLabel['source']): ChapterLabel => ({ title, level: 1, nth: 0, source });
const LABELS = [label('Display', 'generated'), label('Events', 'generated'), label('Service', 'by_hand')];
const DISPLAY = { name: 'Display', from: ['Display'], chapter: 'C2' };
const EVENTS = { name: 'Events', from: ['Events'], chapter: 'C5' };
const NO_CREDIT = { from: ['Prepayment'], why: 'the product has none' };

let root: string;
let project: Awaited<ReturnType<typeof makeProject>>;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-code-'));
  project = await makeProject(root, LABELS, {
    guides: () => GUIDES,
    beyond: () => 'For each function not asked about above:\n- What it does',
  });
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const run = async (): Promise<ManualRun> =>
  JSON.parse(await fs.readFile(path.join(root, '.woody', 'manual', 'run.json'), 'utf8'));
const output = () => path.join(root, 'out', 'Demo.docx');
const start = (over: object = {}) =>
  project.call({
    op: 'start',
    data: { output: output(), modules: [DISPLAY, EVENTS], not_covered: [NO_CREDIT], cover: [], ...over },
  });
const order = (over: Partial<ManualOrder> = {}) => {
  project.service.order(root, { list: '', types: [], output: output(), review: false, ...over });
  project.service.setDriven(root, true);
};
const submit = (unit: string, data: object) => project.call({ op: 'submit', unit, data });

const scroll = [{ file: 'src/display.c', line: 1, seen: 'SCROLL_SECONDS 8' }];
const light = [{ file: 'src/display.c', line: 2, seen: 'BACKLIGHT_SECONDS 10' }];
const low = [{ file: 'src/events.c', line: 8, seen: 'voltage_now < 1800' }];
const nothing = (q: string) => ({ q, state: 'none', searched: ['first name', 'second name'] });
const DISPLAY_ANSWERS = [
  { q: 'Q1', names: ['Scrolling'], evidence: scroll },
  { q: 'Q2', of: 'Scrolling', text: 'Each screen stays for 8 seconds', evidence: scroll },
  { q: 'Q3', text: 'The light stays on for 10 seconds', evidence: light },
];
/** What the last piece of the check gets when there is nothing else. */
const NO_MORE = { extra: [] };
const EVENTS_ANSWERS = [{ q: 'Q4', text: 'The voltage is below 180 V', evidence: low }];
const DISPLAY_TEXT = {
  markdown: '## Modes\nScrolling shows each screen for 8 seconds. The light stays on for 10 seconds.',
  told: { Q1: 'Modes', Q2: ['Modes'], Q3: 'Modes' },
};
const EVENTS_TEXT = {
  markdown: '## Causes\nAn event is recorded when the voltage is below 180 V.',
  told: { Q4: 'Causes' },
};
const answered = async (events: object[] = EVENTS_ANSWERS) => {
  await start();
  expect((await submit('check-1-1', { answers: DISPLAY_ANSWERS })).text).toContain('is done');
  expect((await submit('check-2-1', { answers: events })).text).toContain('is done');
  expect((await submit('check-0-0', NO_MORE)).text).toContain('is done');
};

it('has the open questions asked in the language of the user, whatever that of the manual is', async () => {
  project = await makeProject(root, LABELS, { guides: () => GUIDES, spoken: () => 'zh' });
  await start();
  expect((await project.call({ op: 'next' })).text).toContain('both in Chinese whatever the language of the manual is');
});

describe('the cover', () => {
  const blank = { from: '[Model]', to: 'DM-1' };

  it('does not say a blank twice: a line that only holds it would never be found any more', async () => {
    await start({ cover: [{ from: 'Model: [Model]', to: 'Model: DM-1' }, blank] });
    expect((await run()).plan.cover).toEqual([blank]);
  });

  it('keeps a line that is to say more than its blank does', async () => {
    const more = { from: 'Model: [Model]', to: 'Models: DM-1 and DM-3' };
    await start({ cover: [more, blank] });
    expect((await run()).plan.cover).toEqual([more, blank]);
  });
});

describe('planning without a requirement list', () => {
  it('shows the checklists with the chapters they belong to, and speaks of no list', async () => {
    const { text, error } = await project.call({ op: 'survey' });
    expect(error).toBeFalsy();
    expect(text).toContain('- Display: C2 Display');
    expect(text).toContain('- Prepayment');
    expect(text).not.toMatch(/T1|supported|main sheet/);
  });

  it('wants every checklist in a chapter or a reason why not', async () => {
    const { text, error } = await start({ not_covered: [] });
    expect(error).toBe(true);
    expect(text).toContain('Prepayment');
    expect((await start()).error).toBeFalsy();
  });

  it('takes an area that no checklist is about, in the words of the user', async () => {
    order({ modules: ['Valve'] });
    expect((await project.call({ op: 'survey' })).text).toContain('Valve');
    const valve = { name: 'Valve', from: ['Valve'], chapter: 'C5' };
    expect((await start({ modules: [valve], not_covered: [] })).error).toBeFalsy();
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('This is about "Valve"');
    expect(text).toContain('For each function not asked about above');
    // Its own lines ask that already.
    expect((await run()).rest).toEqual([]);
  });

  it('refuses an area the user did not choose', async () => {
    order({ modules: ['Display'] });
    const { text, error } = await start({ not_covered: [] });
    expect(error).toBe(true);
    expect(text).toContain('the user only wants Display now');
  });

  it('knows a checklist by words of its name, as people write it in a chat', () => {
    const guides = guidesFor('en');
    expect(areaNames(guides, ['显示', 'display module', 'Display'])).toEqual(['Display']);
    expect(areaNames(guides, ['Valve', ' '])).toEqual(['Valve']);
  });
});

describe('answering the checklists from the code', () => {
  it('warns of what customers have no use for, and speaks of no list', async () => {
    await start();
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('There is no requirement list');
    expect(text).not.toContain('For each function not asked about above');
    expect(text).toContain('commands and modes of the factory');
    expect(text).not.toMatch(/"refs"|nor the list/);
  });

  it('gives a long checklist in pieces that keep a heading with its points', async () => {
    const lines = Array.from({ length: 9 }, (_, index) => `Line ${index + 1}`).join('\n');
    const long = [guide('g1', 'Display', ['display'], `${lines}\nFor each key:\n- What it does`), ...GUIDES.slice(1)];
    project = await makeProject(root, LABELS, { guides: () => long, beyond: () => '' });
    await start();
    const first = (await project.call({ op: 'next' })).text;
    expect(first).toContain('Line 1');
    expect(first).not.toContain('For each key');
    const answers = [...first.matchAll(/^(Q\d+) /gm)].map(([, q]) => nothing(q));
    await submit('check-1-1', { answers });
    const second = (await project.call({ op: 'next' })).text;
    expect(second).toContain('Unit check-1-2');
    expect(second).toMatch(/For each key[\s\S]*What it does/);
  });

  it('has the same lines beyond the checklists in both languages', () => {
    const shape = (language: 'zh' | 'en') =>
      readGuide(beyondGuides(language)).map(({ names, under }) => [Boolean(names), Boolean(under)]);
    expect(shape('zh')).toEqual(shape('en'));
    expect(shape('zh')[0]).toEqual([true, false]);
  });
});

describe('writing from the answers', () => {
  it('builds the file with what the code has, and tells of no list', async () => {
    await answered();
    expect((await project.call({ op: 'next' })).text).not.toMatch(/\{\{table:|requirement list says/);
    expect((await submit('write-1', DISPLAY_TEXT)).error).toBeFalsy();
    expect((await submit('write-2', EVENTS_TEXT)).error).toBeFalsy();
    const { text } = await project.call({ op: 'next' });
    expect(text).not.toMatch(/differences|requirement list and/);
    const { built, list, differences } = (await project.service.view(root))!;
    expect({ list, differences }).toEqual({ list: '', differences: 0 });
    expect(built).toMatchObject({ draft: false, problems: [] });
    expect(built!.notes.join('\n')).not.toContain('需求列表');
  });

  it('leaves out a chapter the code has nothing for, and says so', async () => {
    await answered([nothing('Q4')]);
    await submit('write-1', DISPLAY_TEXT);
    await project.call({ op: 'next' });
    const { built } = (await project.service.view(root))!;
    expect(built!.notes.join('\n')).toContain('代码里没有找到这些章节要写的内容，所以手册里没有它们：Events');
    const { chapters } = await openWord(built!.file);
    expect(chapters.map(({ title }) => title)).not.toContain('Events');
  });

  it('writes no file at all when the code has nothing of what was asked for', async () => {
    order({ modules: ['Events'] });
    expect((await start({ modules: [EVENTS], not_covered: [] })).error).toBeFalsy();
    await submit('check-1-1', { answers: [nothing('Q1')] });
    await expect(project.service.step(root)).rejects.toThrow('manualRun.nothing');
    const { text, error } = await project.call({ op: 'next' });
    expect(error).toBe(true);
    expect(text).toContain('The code has nothing of what this manual was to be about');
  });

  it('lists what the code cannot answer, and writes the chapter again with the words of the user', async () => {
    await start({ modules: [DISPLAY], not_covered: [NO_CREDIT], only: ['Display'] });
    const open = { q: 'Q3', state: 'unclear', text: 'How long does the light stay on? A part of the lamp decides it.' };
    await submit('check-1-1', { answers: [DISPLAY_ANSWERS[0], DISPLAY_ANSWERS[1], open] });
    const told = { Q1: 'Modes', Q2: ['Modes'] };
    const markdown = '## Modes\nScrolling shows each screen for 8 seconds.';
    await submit('write-1', { markdown, told });
    await project.call({ op: 'next' });
    expect((await project.service.questions(root)).differences).toMatchObject([{ ref: 'Q3', kind: 'cannot_tell' }]);
    expect(await project.service.view(root)).toMatchObject({ questions: 1 });

    const decisions = { Q3: { choice: 'value' as const, value: 'The light stays on for 30 seconds' } };
    await project.service.decided(root, { decisions, chapters: {} });
    expect((await project.call({ op: 'next' })).text).toContain('The light stays on for 30 seconds');
  });
});

describe('what only the hardware decides', () => {
  const HARDWARE = { q: 'Q3', state: 'hardware' };
  const begun = () => start({ modules: [DISPLAY], not_covered: [NO_CREDIT], only: ['Display'] });
  const told = { Q1: 'Modes', Q2: ['Modes'] };
  const markdown = '## Modes\nScrolling shows each screen for 8 seconds.';

  it('is neither written nor asked of the user', async () => {
    await begun();
    const answers = [DISPLAY_ANSWERS[0], DISPLAY_ANSWERS[1], HARDWARE];
    expect((await submit('check-1-1', { answers })).text).toContain('is done');
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('Scrolling');
    expect(text).not.toContain('How long the light is on');
    await submit('write-1', { markdown, told });
    await project.call({ op: 'next' });
    expect((await project.service.questions(root)).differences).toEqual([]);
    expect(await project.service.view(root)).toMatchObject({ questions: 0 });
  });

  it('does not make a chapter when there is nothing else', async () => {
    order({ modules: ['Events'] });
    expect((await start({ modules: [EVENTS], not_covered: [] })).error).toBeFalsy();
    await submit('check-1-1', { answers: [{ q: 'Q1', state: 'hardware' }] });
    await expect(project.service.step(root)).rejects.toThrow('manualRun.nothing');
  });
});

it('asks the user once what is open in the same words for several', async () => {
  await start({ modules: [DISPLAY], not_covered: [NO_CREDIT], only: ['Display'] });
  const modes = { ...DISPLAY_ANSWERS[0], names: ['Scrolling', 'By key', 'Test'] };
  const open = { q: 'Q2', of: ['Scrolling', 'By key'], state: 'unclear', text: 'How long does a screen stay?' };
  const other = { q: 'Q2', of: 'Test', state: 'unclear', text: 'When does the test end?' };
  await submit('check-1-1', { answers: [modes, open, other, DISPLAY_ANSWERS[2]] });
  const [asked] = (await project.service.questions(root)).differences;
  expect(asked.actual).toBe('Scrolling, By key: How long does a screen stay?\nTest: When does the test end?');
});

describe('updating a manual without a requirement list', () => {
  const input = () => ({ list: '', output: output(), cover: [] });
  const finished = async () => {
    await answered();
    await submit('write-1', DISPLAY_TEXT);
    await submit('write-2', EVENTS_TEXT);
    await project.call({ op: 'next' });
  };

  it('looks again only at answers whose code changed', async () => {
    await finished();
    expect(await project.service.changes(root, input())).toMatchObject({ recheck: 0, unplaced: [] });
    const changed = SOURCES['src/display.c'].replace('BACKLIGHT_SECONDS 10', 'BACKLIGHT_SECONDS 20');
    await fs.writeFile(path.join(root, 'src/display.c'), changed);
    const { recheck, chapters } = await project.service.changes(root, input());
    expect(recheck).toBeGreaterThan(0);
    expect(chapters.join()).toContain('Display');
    expect(chapters.join()).not.toContain('Events');
  });

  it('goes on to other checklists when it only had some', async () => {
    await start({ modules: [DISPLAY], not_covered: [], only: ['Display'] });
    await submit('check-1-1', { answers: DISPLAY_ANSWERS });
    await submit('write-1', DISPLAY_TEXT);
    await project.call({ op: 'next' });
    await project.service.update(root, { ...input(), add: ['Events'] });
    expect((await project.service.step(root)).kind).toBe('place');
    const placed = await submit('place', { modules: [EVENTS] });
    expect(placed.error).toBeFalsy();
    expect((await run()).answers!.Q2).toMatchObject([{ of: 'Scrolling' }]);
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('What starts an event');
    expect(text).not.toContain('How long the light is on');
  });
});
