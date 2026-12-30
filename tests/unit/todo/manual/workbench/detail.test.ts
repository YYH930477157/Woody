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
import type { ManualDetail } from '@/common/types/todo/manualRun';
import { parseChapter } from '@process/services/memory/manual/office/text/content';
import { blocksOf } from '@process/services/memory/manual/workbench/detail';
import { makeProject } from '../fixtures';

const guide = (id: string, name: string, words: string[], text: string): ModuleGuideView => ({
  id,
  name,
  words,
  text,
  origin: 'own',
});
const GUIDES = [
  guide('g1', 'Display', ['display'], 'For each mode:\n- How long each screen stays'),
  guide('g2', 'Events', ['event'], 'What starts an event'),
];
const label = (title: string): ChapterLabel => ({ title, level: 1, nth: 0, source: 'generated' });
const scroll = [{ file: 'src/display.c', line: 1, seen: 'SCROLL_SECONDS 8' }];
const DISPLAY_ANSWERS = [
  { q: 'Q1', names: ['Scrolling'], evidence: scroll },
  { q: 'Q2', of: 'Scrolling', text: 'Each screen stays for 8 seconds', evidence: scroll },
];
const NOTHING = [{ q: 'Q3', state: 'none', searched: ['first name', 'second name'] }];
const DISPLAY_TEXT = {
  markdown: '## Modes\nScrolling shows each screen for 8 seconds, see {{ref:Modes}}.',
  told: { Q1: 'Modes', Q2: ['Modes'] },
};

let root: string;
let project: Awaited<ReturnType<typeof makeProject>>;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-detail-'));
  project = await makeProject(root, [label('Display'), label('Events')], { guides: () => GUIDES });
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const start = (over: object = {}) =>
  project.call({
    op: 'start',
    data: {
      output: path.join(root, 'out', 'Demo.docx'),
      modules: [
        { name: 'Display', from: ['Display'], chapter: 'C2' },
        { name: 'Events', from: ['Events'], chapter: 'C5' },
      ],
      cover: [],
      ...over,
    },
  });
const submit = (unit: string, data: object) => project.call({ op: 'submit', unit, data });
const detail = async (): Promise<ManualDetail> => (await project.service.detail(root))!;

describe('the parts of a manual in work', () => {
  it('are not there before it is planned, nor after a new one is ordered', async () => {
    expect(await project.service.detail(root)).toBeNull();
    await start();
    project.service.order(root, { list: '', types: [], output: path.join(root, 'x.docx'), review: false });
    expect(await project.service.detail(root)).toBeNull();
  });

  it('start with open points, and name those that are looked for now', async () => {
    await start();
    const { parts, now } = await detail();
    expect(parts.map(({ id, module, needs }) => [id, module, needs])).toEqual([
      ['C2', 'Display', 'check'],
      ['C5', 'Events', 'check'],
    ]);
    expect(parts[0].points.map(({ id, state }) => [id, state])).toEqual([
      ['Q1', 'open'],
      ['Q2', 'open'],
    ]);
    expect(now).toEqual({ part: 'C2', points: ['Q1', 'Q2'] });
  });

  it('show each answer with the place in the code that proves it', async () => {
    await start();
    await submit('check-1-1', { answers: DISPLAY_ANSWERS });
    const { parts, now } = await detail();
    const [names, stays] = parts[0].points;
    expect(names).toMatchObject({ state: 'told', answers: [{ of: '', text: 'Scrolling' }] });
    expect(stays.answers).toEqual([
      {
        of: 'Scrolling',
        text: 'Each screen stays for 8 seconds',
        places: [{ file: 'src/display.c', line: 1, seen: expect.stringContaining('SCROLL_SECONDS 8') }],
      },
    ]);
    expect(now?.part).toBe('C5');
  });

  it('leave out what is asked of each of something the product has none of', async () => {
    await start();
    await submit('check-1-1', { answers: [{ q: 'Q1', state: 'none', searched: ['first name', 'second name'] }] });
    const { parts } = await detail();
    expect(parts[0].points.map(({ id, state }) => [id, state])).toEqual([['Q1', 'none']]);
  });

  it('go on to writing and reviewing, without a part the code has nothing of', async () => {
    await start({ review: true });
    project.service.order(root, null);
    await submit('check-1-1', { answers: DISPLAY_ANSWERS });
    await submit('check-2-1', { answers: NOTHING });
    const before = await detail();
    expect(before.parts.map(({ needs }) => needs)).toEqual(['write', 'empty']);
    expect(before.now).toEqual({ part: 'C2', points: [] });
    expect((await submit('write-1', DISPLAY_TEXT)).error).toBeFalsy();
    const { parts } = await detail();
    expect(parts[0].blocks).toEqual([
      { kind: 'heading', level: 2, text: 'Modes' },
      {
        kind: 'para',
        runs: [{ text: 'Scrolling shows each screen for 8 seconds, see ' }, { text: '“Modes”' }, { text: '.' }],
      },
    ]);
  });

  it('are only sent again when something changed', async () => {
    await start();
    const { stamp } = await detail();
    expect(await project.service.detail(root, stamp)).toBeNull();
    await submit('check-1-1', { answers: DISPLAY_ANSWERS });
    expect((await project.service.detail(root, stamp))?.stamp).not.toBe(stamp);
  });
});

describe('a written chapter on the screen', () => {
  it('counts the steps of a list and keeps its tables', () => {
    const text = '1. Press **A**\n2. Press B\n\nTable: Keys\n| Key | Use |\n| --- | --- |\n| A | See {{ref:Modes}} |';
    expect(blocksOf(parseChapter(text), {})).toEqual([
      { kind: 'item', level: 0, mark: '1.', runs: [{ text: 'Press ' }, { text: 'A', bold: true }] },
      { kind: 'item', level: 0, mark: '2.', runs: [{ text: 'Press B' }] },
      { kind: 'table', caption: 'Keys', columns: ['Key', 'Use'], rows: [['A', 'See “Modes”']] },
    ]);
  });

  it('leaves out a table it has no rows for', () => {
    expect(blocksOf(parseChapter('{{table:events}}'), {})).toEqual([]);
  });
});
