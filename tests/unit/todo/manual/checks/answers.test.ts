/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ModuleGuideView } from '@/common/types/todo/docStandards';
import { readSheets } from '@process/services/memory/docLibrary/excel';
import type { ManualRun } from '@process/services/memory/manual/types';
import { ANSWERS, DISPLAY_CHAPTER, EVENTS_CHAPTER, SOURCES, makeProject, planFor, submitAll } from '../fixtures';

const GUIDE: ModuleGuideView = {
  id: 'display',
  name: 'Display',
  words: ['display'],
  text: 'For each mode:\n- How long each screen stays\nWhat happens without power',
  origin: 'changed',
};
let root: string;
let guides: ModuleGuideView[];
let project: Awaited<ReturnType<typeof makeProject>>;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-answers-'));
  guides = [GUIDE];
  project = await makeProject(root, [], { guides: () => guides });
  await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const run = async (): Promise<ManualRun> =>
  JSON.parse(await fs.readFile(path.join(root, '.woody', 'manual', 'run.json'), 'utf8'));
const scroll = [{ file: 'src/display.c', line: 1, seen: 'SCROLL_SECONDS 8' }];
const light = [{ file: 'src/display.c', line: 2, seen: 'BACKLIGHT_SECONDS 10' }];
/** The unit of the checklist, after those of the entries. */
const UNIT = 'check-1-4';
const answer = (...answers: object[]) => project.call({ op: 'submit', unit: UNIT, data: { answers } });

const MODES = { q: 'Q1', names: ['Scrolling', 'By key'], evidence: scroll };
const STAYS = { q: 'Q2', of: 'Scrolling', text: 'Each screen stays for 8 seconds', refs: 'R2', evidence: scroll };
const LIGHT = { q: 'Q2', of: ['By key'], text: 'Goes back after 25 seconds', evidence: light };
const DARK = { q: 'Q3', state: 'none', searched: ['battery', 'power_down'] };
const ALL = [MODES, STAYS, LIGHT, DARK];

/** Everything checked and decided, with these answers to the checklist. */
const toWriting = async (answers: object[] = ALL, decisions: object = {}) => {
  await submitAll(project, { ...ANSWERS, [UNIT]: { answers } });
  const { differences } = await project.service.questions(root);
  const standard = Object.fromEntries(
    differences.map(({ ref, choices }) => [ref, { choice: choices.includes('code') ? 'code' : 'omit', value: '' }])
  );
  await project.service.decided(root, { decisions: { ...standard, ...decisions }, chapters: {} } as never);
  return (await project.call({ op: 'next' })).text;
};
const TOLD = { Q1: 'Modes', Q2: ['Modes'] };
const MARKDOWN = DISPLAY_CHAPTER.markdown.replace(
  '## Display list',
  '## Modes\nScrolling shows each screen for 8 seconds. By key it goes back after 25 seconds. {{L2}}\n\n## Display list'
);
const chapterWith = (over: object = {}) => ({
  ...DISPLAY_CHAPTER,
  markdown: MARKDOWN.replace(' {{L2}}', ''),
  covers: ['R2', 'R3', 'E1'],
  told: TOLD,
  ...over,
});
const write = (over?: object) => project.call({ op: 'submit', unit: 'write-1', data: chapterWith(over) });

describe('the checklist of a chapter', () => {
  it('is asked after the entries, with what they say already', async () => {
    const entries = Object.fromEntries(Object.entries(ANSWERS).filter(([unit]) => unit.startsWith('check-1')));
    await submitAll(project, entries);
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('Q1 [name what there is] For each mode');
    expect(text).toContain('Q2 [for each of Q1] How long each screen stays');
    expect(text).toContain('R3 轮显');
    expect(text).toContain('E1 Voltage of L2: Shows the voltage of phase 2');
    expect(text).toContain('T1:3 | 02 | XXXXXX.XX | Total energy');
  });

  it('is kept bit by bit, and done when every line is answered for everything it is asked of', async () => {
    expect((await answer(MODES, STAYS)).text).toContain('Q2 of By key');
    expect((await run()).units_done).not.toContain(UNIT);
    expect((await answer(LIGHT, DARK)).text).toContain('is done');
    const { answers } = await run();
    expect(answers!.Q2).toMatchObject([
      { of: 'Scrolling', refs: ['R2'], state: 'told' },
      { of: 'By key', refs: [] },
    ]);
  });

  it('takes one answer for all, and settles the points below something the product does not have', async () => {
    await answer(MODES, { q: 'Q2', text: 'The same for all', evidence: scroll });
    expect((await run()).answers!.Q2.map(({ of }) => of)).toEqual(['Scrolling', 'By key']);
    expect((await answer({ q: 'Q1', state: 'none', searched: ['mode', 'scroll'] }, DARK)).text).toContain('is done');
    expect((await run()).answers!.Q2).toEqual([]);
  });

  it.each([
    ['points before their group', [STAYS], 'answer Q1 first'],
    ['a thing nobody named', [MODES, { ...STAYS, of: 'Test' }], 'Test: Q1 names Scrolling, By key'],
    ['an answer without a source', [{ q: 'Q3', text: 'Stays dark' }], 'Q3: give evidence'],
    ['text that is not in the code', [{ ...MODES, evidence: [{ ...scroll[0], seen: 'SCROLL 9' }] }], 'src/display.c'],
    ['"none" without a search', [{ q: 'Q3', state: 'none' }], 'at least two names'],
    ['a group without names', [{ ...MODES, names: [] }], 'give names'],
    ['an entry of another module', [{ q: 'Q3', text: 'Dark', refs: ['R5'] }], 'R5: no such entries'],
    ['a line of another chapter', [{ q: 'Q9', text: 'x', evidence: scroll }], 'Q9: not in this unit'],
    [
      'code this build leaves out',
      [{ q: 'Q3', text: 'x', evidence: [{ file: 'src/events.c', line: 6, seen: 'magnet_event' }] }],
      'not compiled',
    ],
    ['an answer that is not sure', [{ q: 'Q3', text: '停电后可查看，时长需确认', evidence: scroll }], '"需确认"'],
    ['a shape that does not fit', [{ text: 'x' }], 'answers[0]'],
  ])('refuses %s', async (_, answers, problem) => {
    expect((await answer(...answers)).text).toContain(problem);
    expect((await run()).units_done).not.toContain(UNIT);
  });

  it('reads line breaks that came as two characters', async () => {
    await answer({ q: 'Q3', text: 'Code | Meaning\\n01 | Date', evidence: scroll });
    expect((await run()).answers!.Q3[0].text).toBe('Code | Meaning\n01 | Date');
  });

  it('refuses a submission without answers', async () => {
    expect((await project.call({ op: 'submit', unit: UNIT, data: { results: [] } })).text).toContain('"answers"');
  });

  it('asks the user what neither code nor list can tell, and gives the writer their words', async () => {
    const unclear = { q: 'Q3', state: 'unclear', text: 'Depends on the battery that is fitted' };
    const text = await toWriting([MODES, STAYS, LIGHT, unclear], {
      Q3: { choice: 'value', value: 'Readable for 48 hours' },
    });
    const asked = (await project.service.questions(root)).differences.find(({ ref }) => ref === 'Q3');
    expect(asked).toMatchObject({
      kind: 'cannot_tell',
      title: 'What happens without power',
      choices: ['omit', 'value'],
    });
    expect(text).toContain('Readable for 48 hours');
    expect((await write({ told: { ...TOLD, Q3: '' } })).text).toContain('Q3: 48');
  });
});

describe('writing by the checklist', () => {
  it('begins the facts with the answers, and names what is missing apart', async () => {
    const text = await toWriting();
    expect(text).toContain('Q1 For each mode: Scrolling; By key');
    expect(text).toContain('Scrolling: Each screen stays for 8 seconds (R2)');
    expect(text).toMatch(/has nothing of these.*Q3 What happens without power/);
    expect(text).toContain('Its order is the order of the chapter');
  });

  it('names what the same answer holds for once', async () => {
    const both = { q: 'Q2', text: 'Stays for 8 seconds', evidence: scroll };
    expect(await toWriting([MODES, both, DARK])).toContain('Scrolling, By key: Stays for 8 seconds');
  });

  it('takes a chapter that tells every line under the heading it names', async () => {
    await toWriting();
    expect((await write()).text).not.toContain('Not saved');
    expect((await run()).written.C2.told).toEqual({ Q1: ['Modes'], Q2: ['Modes'] });
  });

  it.each([
    ['a line that is not told', { told: { Q1: 'Modes' } }, 'not told: Q2'],
    ['a heading that is not there', { told: { ...TOLD, Q2: 'Times' } }, 'no heading of this text is called Q2 "Times"'],
    ['a value that is missing', { markdown: MARKDOWN.replace('25 seconds. {{L2}}', 'a while.') }, 'Q2 (By key): 25'],
  ])('refuses %s', async (_, over, problem) => {
    await toWriting();
    expect(await write(over)).toMatchObject({ error: true, text: expect.stringContaining(problem) });
  });

  it('does not take the count of the lines of an answer for values, only what they say', async () => {
    const screens = Array.from({ length: 40 }, (_, at) => `${at + 1} | screen | 8 s`);
    const listed = { ...STAYS, text: ['No. | Screen | Time', ...screens, '41 | last screen | 77 s'].join('\n') };
    await toWriting([MODES, listed, LIGHT, DARK]);
    const { text } = await write();
    expect(text).toMatch(/Q2 \(Scrolling\): 77\D/);
    // Numbers at the start of a line that do not count it are values.
    expect(text).not.toMatch(/\b39\b/);
  });

  it('lets a line go that is left out with a reason', async () => {
    await toWriting();
    const reply = await write({
      markdown: MARKDOWN.replace('25 seconds. {{L2}}', 'a while.'),
      told: { Q1: 'Modes' },
      left_out: [{ ref: 'Q2', why: 'only for the service' }],
    });
    expect(reply.text).not.toContain('Not saved');
  });

  it('does not ask for the values of a line that is left to another chapter, but told in a sentence', async () => {
    await toWriting();
    const reply = await write({
      markdown: MARKDOWN.replace('25 seconds. {{L2}}', 'a while, see chapter {{ref:Events}}.'),
      left_out: [{ ref: 'Q2', why: 'told in Events' }],
    });
    expect(reply.text).not.toContain('Not saved');
  });

  it('asks for the order of the list', async () => {
    const dark = { q: 'Q3', text: 'Stays dark', evidence: light };
    await toWriting([MODES, STAYS, LIGHT, dark]);
    const markdown = MARKDOWN.replace(' {{L2}}', '').replace('## Modes', '## Without power\nStays dark.\n\n## Modes');
    const reply = await write({ markdown, told: { ...TOLD, Q3: 'Without power' } });
    expect(reply).toMatchObject({ error: true, text: expect.stringContaining('Q1 comes before Q3') });
    const after = MARKDOWN.replace(' {{L2}}', '').replace(
      '## Display list',
      '## Without power\nStays dark.\n\n## Display list'
    );
    expect((await write({ markdown: after, told: { ...TOLD, Q3: 'Without power' } })).text).not.toContain('Not saved');
  });

  it('puts the answers and their evidence into the internal table', async () => {
    await toWriting();
    await write();
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    await project.call({ op: 'next' });
    const { built } = (await project.service.view(root))!;
    const [sheet] = await readSheets(built!.trace!);
    const rows = sheet.rows.map(({ cells }) => cells.join(' | '));
    expect(rows.find((row) => row.startsWith('Q2 '))).toMatch(/By key: Goes back after 25 seconds.*src\/display\.c:2/s);
    expect(rows.find((row) => row.startsWith('Q3 '))).toContain('产品没有');
  });
});

describe('an update of a manual with checklists', () => {
  const input = () => ({
    list: path.join(root, 'list.xlsx'),
    output: path.join(root, 'out', 'Demo.docx'),
    cover: planFor(root).cover,
  });
  const finish = async () => {
    await toWriting();
    expect((await write()).text).not.toContain('Not saved');
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    await project.call({ op: 'next' });
  };

  it('keeps the answers when nothing changed', async () => {
    await finish();
    await project.service.update(root, input());
    const { answers, update } = await run();
    expect(update!.questions).toEqual({});
    expect(answers!.Q2).toHaveLength(2);
    expect(await project.service.step(root)).toEqual({ kind: 'build' });
  });

  it('asks again what rests on code that changed', async () => {
    await finish();
    const changed = SOURCES['src/display.c'].replace('BACKLIGHT_SECONDS 10', 'BACKLIGHT_SECONDS 30');
    await fs.writeFile(path.join(root, 'src/display.c'), changed);
    await project.service.update(root, input());
    const { answers, update } = await run();
    expect(Object.keys(update!.questions!)).toEqual(['Q2']);
    expect(answers!.Q1).toHaveLength(1);
  });

  it('asks only the line the user added to the list, and writes the chapter again', async () => {
    await finish();
    guides = [{ ...GUIDE, text: `${GUIDE.text}\nHow bright it is` }];
    await project.service.update(root, input());
    expect(Object.keys((await run()).update!.questions!)).toEqual(['Q4']);
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('Q4 How bright it is');
    expect(text).not.toContain('Q3 What happens');
    const bright = { q: 'Q4', text: 'Has 3 steps', evidence: light };
    const unit = /unit "(check-[\d-]+)"/.exec(text)![1];
    expect((await project.call({ op: 'submit', unit, data: { answers: [bright] } })).text).toContain('is done');
    expect((await project.call({ op: 'next' })).text).toContain('Q4 How bright it is: Has 3 steps');
  });

  it('gives no checklist to a manual that was begun without one', async () => {
    const old = await run();
    delete old.guides;
    await fs.writeFile(path.join(root, '.woody', 'manual', 'run.json'), JSON.stringify(old));
    await submitAll(project);
    expect((await run()).guides).toBeUndefined();
    expect((await project.call({ op: 'next' })).text).not.toContain('Q1');
  });
});
