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
import type { ManualRun } from '@process/services/memory/manual/types';
import { ANSWERS, makeProject, planFor, SOURCES } from '../fixtures';

/** What a piece of the check is told about where to look, and the one piece that asks what else there is. */

const guide = (id: string, name: string, words: string[], text: string): ModuleGuideView => ({
  id,
  name,
  words,
  text,
  origin: 'own',
});
const LINES = Array.from({ length: 9 }, (_, index) => `Line ${index + 1}`).join('\n');
const GUIDES = [
  guide('g1', 'Display', ['display', '显示', 'lcd', 'backlight', 'scroll'], LINES),
  guide('g2', 'Events', ['event', '事件'], 'What starts an event'),
];
const LABELS: ChapterLabel[] = ['Display', 'Events'].map((title) => ({ title, level: 1, nth: 0, source: 'generated' }));
const DISPLAY = { name: 'Display', from: ['Display'], chapter: 'C2' };
const EVENTS = { name: 'Events', from: ['Events'], chapter: 'C5' };
const BEYOND = 'For each function not asked about above:\n- What it does';

let root: string;
let project: Awaited<ReturnType<typeof makeProject>>;
const open = async (deps: Parameters<typeof makeProject>[2] = {}) => {
  project = await makeProject(root, LABELS, { guides: () => GUIDES, beyond: () => BEYOND, ...deps });
};
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-where-'));
  await open();
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const runFile = () => path.join(root, '.woody', 'manual', 'run.json');
const read = async (): Promise<ManualRun> => JSON.parse(await fs.readFile(runFile(), 'utf8'));
const output = () => path.join(root, 'out', 'Demo.docx');
const start = async (over: object = {}) => {
  const data = { output: output(), modules: [DISPLAY, EVENTS], not_covered: [], cover: [], ...over };
  const { text, error } = await project.call({ op: 'start', data });
  if (error) throw new Error(text);
};
const next = async () => (await project.call({ op: 'next' })).text;
const submit = (unit: string, data: object) => project.call({ op: 'submit', unit, data });
const card = async (name: string, text: string) => {
  const dir = path.join(root, '.woody', 'features');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, name), text);
};

const scroll = [{ file: 'src/display.c', line: 1, seen: 'SCROLL_SECONDS 8' }];
const low = [{ file: 'src/events.c', line: 8, seen: 'voltage_now < 1800' }];
const nothing = (q: string) => ({ q, state: 'none', searched: ['first name', 'second name'] });
const told = { q: 'Q1', text: 'Each screen stays for 8 seconds', evidence: scroll };
const FIRST = { answers: [told, ...[2, 3, 4, 5, 6, 7, 8].map((n) => nothing(`Q${n}`))] };
const checked = async () => {
  await start();
  for (const [unit, data] of Object.entries({
    'check-1-1': FIRST,
    'check-1-2': { answers: [nothing('Q9')] },
    'check-2-1': { answers: [{ q: 'Q10', text: 'The voltage is below 180 V', evidence: low }] },
  })) {
    // oxlint-disable-next-line no-await-in-loop -- in the order an agent works
    const { text } = await submit(unit, data);
    if (!text.includes('is done')) throw new Error(text);
  }
};

describe('where to look', () => {
  it('names the places the program found when it read the code', async () => {
    await start();
    const text = await next();
    expect(text).toContain('SCROLL_SECONDS = 8 1');
    expect(text).toContain('lcd_items 3-7');
    expect(text).not.toContain('event_list');
  });

  it('shows the folders and what the build compiles, so that nobody has to list them', async () => {
    await fs.mkdir(path.join(root, 'old'));
    await fs.writeFile(path.join(root, 'old', 'gone.c'), 'int gone;');
    const sources = Object.keys(SOURCES).map((file) => path.join(root, file));
    await open({ inputs: async () => ({ defines: {}, sources, includes: [] }) });
    await start();
    const text = await next();
    expect(text).toContain('they have: old 1 (none in the build), src 2.');
    expect(text).toContain('The build compiles src/display.c, src/events.c.');
    expect(text).toContain('Do not list folders or files');
  });

  it('tells which words of the subject no source has, also not inside a name', async () => {
    const lcd = { ...guide('display', 'Display', ['display', 'LCD'], LINES), origin: 'builtin' as const };
    await open({ guides: () => [lcd, GUIDES[1]] });
    await fs.writeFile(path.join(root, 'src', 'more.c'), 'int mylcdscreens;');
    await start();
    const [, absent] = /No source of the build has any of these[^:]*: ([^.]*)\./.exec(await next())!;
    expect(absent.split(', ')).toEqual(expect.arrayContaining(['button', 'segment']));
    // One of them is only a part of a longer name.
    expect(absent.split(', ')).not.toContain('screen');
  });

  it('gives the notes about the module by their path, and what the user says about the code', async () => {
    await open({ codeGuide: () => 'Defaults are in inc/config.h' });
    await card('display.md', '# LCD and keys\n');
    await card('billing.md', '# Billing\n');
    await start();
    const text = await next();
    expect(text).toContain('Notes about this module, to be read first: .woody/features/display.md.');
    expect(text).toContain('What the user says about the code: Defaults are in inc/config.h');
    expect(text).not.toContain('billing.md');
  });

  it('names the other notes when none is about the module', async () => {
    await card('billing.md', '# Billing\n');
    await start();
    expect(await next()).toContain('should one touch this: .woody/features/billing.md (Billing).');
  });

  it('tells the next chat what was answered and cited before', async () => {
    await start();
    await submit('check-1-1', FIRST);
    const text = await next();
    expect(text).toContain('Unit check-1-2');
    expect(text).toContain('Q1 Line 1: Each screen stays for 8 seconds');
    expect(text).toMatch(/cited for this module before:\nsrc\/display\.c: 1\n/);
  });

  it('reads the code again for a manual that knows no places yet', async () => {
    await start();
    const { places, ...before } = await read();
    expect(places?.C2.length).toBeGreaterThan(0);
    await fs.writeFile(runFile(), JSON.stringify(before));
    expect(await next()).toContain('lcd_items 3-7');
    expect((await read()).places).toEqual(places);
  });

  it('is told with a requirement list too', async () => {
    await open();
    await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
    expect(await next()).toContain('lcd_items 3-7');
    await submit('check-1-1', ANSWERS['check-1-1'] as object);
    expect(await next()).toMatch(/cited for this module before:\nsrc\/display\.c: 1, 2/);
  });
});

describe('what else there is', () => {
  const magnet = { title: 'Magnet', text: 'A magnet is recorded', evidence: low };
  const light = { ...magnet, title: 'Light' };

  describe('of a manual with a few chapters', () => {
    it('comes along with the last lines of each, not in a piece of its own', async () => {
      await start();
      expect(await next()).not.toContain('"extra"');
      await submit('check-1-1', FIRST);
      expect(await next()).toContain('Do not start another search for it');
      expect((await submit('check-1-2', { answers: [nothing('Q9')], extra: [magnet] })).text).toContain('is done');
      expect(await next()).toContain('Do not start another search for it');
      const started = { q: 'Q10', text: 'The voltage is below 180 V', evidence: low };
      expect((await submit('check-2-1', { answers: [started], extra: [light] })).text).toContain('is done');
      expect((await read()).extras).toMatchObject([
        { id: 'E1', module: 'Display', title: 'Magnet' },
        { id: 'E2', module: 'Events', title: 'Light' },
      ]);
      expect(await project.service.step(root)).toMatchObject({ kind: 'write' });
    });

    it('does not end the piece while a line is open', async () => {
      await start();
      await submit('check-1-1', FIRST);
      expect((await submit('check-1-2', { extra: [light] })).text).toContain('Still open in check-1-2: Q9');
      expect((await submit('check-1-2', { answers: [nothing('Q9')] })).text).toContain('is done');
      expect((await read()).extras).toHaveLength(1);
    });

    it('is sent back when its evidence does not hold, and the answers stay', async () => {
      await start();
      await submit('check-1-1', FIRST);
      const wrong = { ...magnet, evidence: [{ file: 'src/events.c', line: 1, seen: 'no such text' }] };
      const { text, error } = await submit('check-1-2', { answers: [nothing('Q9')], extra: [wrong] });
      expect(error).toBe(true);
      expect(text).toContain('extra "Magnet"');
      expect((await read()).answers!.Q9).toHaveLength(1);
      expect((await read()).units_done).not.toContain('check-1-2');
      expect((await submit('check-1-2', { answers: [] })).text).toContain('is done');
    });

    it('goes in the chapter it was reported for', async () => {
      await start();
      await submit('check-1-1', FIRST);
      await submit('check-1-2', { answers: [nothing('Q9')], extra: [magnet] });
      await submit('check-2-1', { answers: [nothing('Q10')] });
      expect((await project.call({ op: 'next' })).text).toContain('A magnet is recorded');
    });
  });

  describe('of a manual with many chapters', () => {
    const NAMES = { C1: 'Safety', C2: 'Display', C4: 'Relay', C5: 'Events', C6: 'Service' };
    const extra = (over: object = {}) => ({ extra: [{ module: 'Events', ...magnet, ...over }] });
    /** All lines of all five are answered. */
    const allChecked = async (deps: Parameters<typeof makeProject>[2] = {}) => {
      const guides = Object.values(NAMES).map((name) =>
        guide(name, name, [name.toLowerCase(), ...(name === 'Display' ? ['lcd'] : [])], `About ${name}`)
      );
      const labels: ChapterLabel[] = Object.values(NAMES).map((title) => ({
        title,
        level: 1,
        nth: 0,
        source: 'generated',
      }));
      project = await makeProject(root, labels, { guides: () => guides, beyond: () => BEYOND, ...deps });
      await start({ modules: Object.entries(NAMES).map(([chapter, name]) => ({ name, from: [name], chapter })) });
      for (let at = 1; at <= 5; at++) {
        const answer = at === 4 ? { q: 'Q4', text: 'Below 180 V', evidence: low } : nothing(`Q${at}`);
        // oxlint-disable-next-line no-await-in-loop -- in the order an agent works
        const { text } = await submit(`check-${at}-1`, { answers: [answer] });
        if (!text.includes('is done')) throw new Error(text);
      }
    };

    it('is asked once, after all of them, with what nobody cited', async () => {
      await allChecked();
      const text = await next();
      expect(text).toContain('Unit check-0-0 (check 6 of 6): what else there is');
      expect(text).toContain('- Display: About Display');
      expect(text).toMatch(/no answer cites[\s\S]*lcd_items 3-7/);
      expect(await project.service.step(root)).toMatchObject({ unit: 'check-0-0', title: '清单以外的功能' });
    });

    it('names the files of the build that no answer is from', async () => {
      await fs.writeFile(path.join(root, 'src', 'other.c'), 'int counter;');
      const sources = [...Object.keys(SOURCES), 'src/other.c'].map((file) => path.join(root, file));
      await allChecked({ inputs: async () => ({ defines: {}, sources, includes: [] }) });
      expect(await next()).toMatch(/no answer is from: [^\n]*src\/other\.c\n/);
    });

    it('goes in the chapter of the module it is reported for', async () => {
      await allChecked();
      expect((await submit('check-0-0', extra())).text).toContain('is done');
      expect((await read()).extras).toMatchObject([{ id: 'E1', module: 'Events' }]);
    });

    it('is only taken for a chapter of the manual', async () => {
      await allChecked();
      const { text, error } = await submit('check-0-0', extra({ module: 'Valve' }));
      expect(error).toBe(true);
      expect(text).toContain('give module: one of Safety, Display, Relay, Events, Service');
      expect((await submit('check-0-0', {})).error).toBe(true);
    });
  });

  it('is not asked with a requirement list, where every piece reports it', async () => {
    await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
    expect((await read()).rest).toEqual([]);
  });
});

describe('what else there is, when a manual is updated', () => {
  const input = () => ({ list: '', output: output(), cover: [] });

  it('is not asked again for the same code', async () => {
    await checked();
    await project.service.update(root, input());
    expect((await read()).rest).toEqual([]);
  });

  it('is asked for the chapters nobody has answered it for yet', async () => {
    await start();
    await submit('check-1-1', FIRST);
    await submit('check-1-2', { answers: [nothing('Q9')] });
    await project.service.update(root, input());
    expect((await read()).rest).toEqual(['C5']);
  });

  it('is asked for the chapters that are new', async () => {
    await start({ modules: [DISPLAY], only: ['Display'] });
    await submit('check-1-1', FIRST);
    await submit('check-1-2', { answers: [nothing('Q9')] });
    await project.service.update(root, { ...input(), add: ['Events'] });
    expect((await submit('place', { modules: [EVENTS] })).error).toBeFalsy();
    expect((await read()).rest).toEqual(['C5']);
    expect(await next()).toContain('What starts an event');
  });

  it('stays with the lines of a manual whose chapters were each asked', async () => {
    await checked();
    const before = await read();
    delete before.rest;
    const group = { id: 'Q11', text: 'For each function not asked about above', names: true as const };
    before.guides!.C5.from.push('beyond');
    before.guides!.C5.questions.push(group, { id: 'Q12', text: 'What it does', each: 'Q11' });
    before.answers!.Q11 = [
      { state: 'none', text: '', evidence: [], refs: [], searched: ['first name', 'second name'] },
    ];
    await fs.writeFile(runFile(), JSON.stringify(before));
    await project.service.update(root, input());
    const { guides, answers, rest } = await read();
    expect(guides!.C5.questions.map(({ id }) => id)).toEqual(['Q10', 'Q11', 'Q12']);
    expect(answers!.Q11).toHaveLength(1);
    expect(rest).toEqual([]);
  });
});
