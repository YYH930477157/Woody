/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSheets } from '@process/services/memory/docLibrary/excel';
import type { Chapter } from '@process/services/memory/manual/office/template';
import { otherChapters } from '@process/services/memory/manual/texts';
import type { ManualRun } from '@process/services/memory/manual/types';
import { ANSWERS, DISPLAY_CHAPTER, EVENTS_CHAPTER, makeProject, planFor, submitAll } from '../fixtures';

let root: string;
let project: Awaited<ReturnType<typeof makeProject>>;
let rules = '';

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-details-'));
  rules = '';
  project = await makeProject(root, [], { rules: () => rules });
  await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const run = async (): Promise<ManualRun> =>
  JSON.parse(await fs.readFile(path.join(root, '.woody', 'manual', 'run.json'), 'utf8'));
const seen = [{ file: 'src/display.c', line: 2, seen: 'BACKLIGHT_SECONDS 10' }];
/** Everything checked, with these details for the backlight, and what the code does decided on. */
const toWriting = async (details: object = {}) => {
  const [first] = (ANSWERS['check-1-1'] as { results: object[] }).results;
  const light = { refs: 'R3', verdict: 'match', details, evidence: seen };
  await submitAll(project, { ...ANSWERS, 'check-1-1': { results: [first, light] } });
  const { differences } = await project.service.questions(root);
  const decisions = Object.fromEntries(
    differences.map(({ ref, choices }) => [ref, { choice: choices.includes('code') ? 'code' : 'omit', value: '' }])
  );
  await project.service.decided(root, { decisions, chapters: {} } as never);
  return (await project.call({ op: 'next' })).text;
};
const write = (over: object) => project.call({ op: 'submit', unit: 'write-1', data: { ...DISPLAY_CHAPTER, ...over } });

describe('details for the reader', () => {
  it('are asked for with entries, not with rows of a table', async () => {
    expect((await project.call({ op: 'next' })).text).toContain('operation: how the user does or sets it');
    const bare = { results: [{ refs: 'R3', verdict: 'match', evidence: seen }] };
    const refused = await project.call({ op: 'submit', unit: 'check-1-1', data: bare });
    expect(refused).toMatchObject({ error: true, text: expect.stringContaining('R3: give details for the reader') });
    await project.call({ op: 'submit', unit: 'check-1-1', data: ANSWERS['check-1-1'] });
    expect((await project.call({ op: 'next' })).text).not.toContain('operation:');
  });

  it('are kept as text, without empty and unknown ones', async () => {
    const details = { default: 10, range: ['5 s', '60 s'], operation: ' ', other: 'x' };
    await project.call({
      op: 'submit',
      unit: 'check-1-1',
      data: { results: [{ refs: 'R3', verdict: 'match', details, evidence: seen }] },
    });
    expect((await run()).results.R3.details).toEqual({ default: '10', range: '5 s; 60 s' });
  });

  it('come with a place in each file that proves them', async () => {
    const proof = (line: number, file = 'src/display.c') => ({ file, line, seen: '' });
    await toWriting({ default: '10 s' });
    const saved = await run();
    saved.results.R3.evidence = [proof(2), proof(9), proof(4, 'src/key.c')];
    await fs.writeFile(path.join(root, '.woody', 'manual', 'run.json'), JSON.stringify(saved));
    expect((await project.call({ op: 'next' })).text).toMatch(
      /R3 .*\| for you to look up: src\/display\.c:2, src\/key\.c:4\n/
    );
  });

  it('reach the writer and the trace table', async () => {
    const text = await toWriting({ default: '10 s', operation: 'Press any key' });
    expect(text).toMatch(/R3 .*\| default: 10 s \| operation: Press any key \| for you to look up: src\/display\.c:2/);
    await write({});
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    await project.call({ op: 'next' });
    const [trace] = await readSheets((await run()).built!.trace);
    const column = trace.rows[0].cells.indexOf('写进手册的细节');
    expect(trace.rows.find(({ cells }) => cells[0] === 'R3')!.cells[column]).toBe('默认值: 10 s\n操作: Press any key');
  });

  it('change nothing about chapters of a manual that never had them', async () => {
    await toWriting();
    await write({});
    const { written, results } = await run();
    expect(results.R3).not.toHaveProperty('details');
    // What Woody 2.2.24 computed for this entry, before there were details.
    expect(written.C2.facts!.R3).toBe('Stkv95J9rLrG');
  });
});

describe('what a handed-in chapter has to tell', () => {
  it('needs the defaults and ranges it covers, unless it says why not', async () => {
    await toWriting({ default: '10 s', range: '5 to 60 s, step 0x01' });
    const { text, error } = await write({});
    expect(error).toBe(true);
    expect(text).toContain('values from the facts are not in the text: R3 range "5 to 60 s, step 0x01"');
    const why = [{ ref: 'R3', why: 'only the maker sets it' }];
    expect((await write({ left_out: why })).text).toContain('write-1 is saved');
    const told = `${DISPLAY_CHAPTER.markdown}\n\n| Setting | Range |\n| --- | --- |\n| Light | 5 s to 60 s |`;
    expect((await write({ markdown: told })).text).toContain('write-1 is saved');
  });

  it('may give a value in another unit than the code', async () => {
    await toWriting({ default: 'delay 0 s, off after 5 minutes (300 s)', range: '60 to 3600 s' });
    const row = (range: string) =>
      `${DISPLAY_CHAPTER.markdown}\n\nThe light goes off after 5 minutes.\n\n| Setting | Range |\n| --- | --- |\n| Light | ${range} |`;
    expect((await write({ markdown: row('1 minute to 2 hours') })).text).toContain('R3 range "60 to 3600 s"');
    expect((await write({ markdown: row('1 minute to 1 hour') })).text).toContain('write-1 is saved');
  });

  it('does not take the code of a row for a value that is missing', async () => {
    // The display list of the chapter has a row with the code 01.
    await toWriting({ default: '01 s' });
    expect((await write({})).text).toContain('R3 default "01 s"');
  });

  it('refuses references to nothing and headings that skip a level', async () => {
    await toWriting();
    const markdown = `${DISPLAY_CHAPTER.markdown}\n\nSee {{ref:No such table}} and {{ref:Events}}.\n\n#### Deep\n\nText.`;
    const { text } = await write({ markdown });
    expect(text).toContain('{{ref:No such table}}: no table, figure or heading');
    expect(text).not.toContain('{{ref:Events}}');
    expect(text).toContain('heading "Deep" is more than one level below');
  });

  it('does not take back a chapter that was saved before a rule existed', async () => {
    await toWriting();
    await write({});
    const saved = await run();
    saved.written.C2.markdown += '\n\nSee Table 9.';
    await fs.writeFile(path.join(root, '.woody', 'manual', 'run.json'), JSON.stringify(saved));
    expect((await project.call({ op: 'next' })).text).toContain('Unit write-2');
  });
});

describe("the user's rules", () => {
  it('reach the writer and the second reader, in a file when they are long', async () => {
    rules = 'Call the product "the device".';
    expect(await toWriting()).toContain('What the user asks of every manual');
    await write({});
    const review = await project.call({ op: 'next', unit: 'review-1' });
    expect(review.text).toContain(rules);
    rules = 'A long rule. '.repeat(600);
    const { text } = await project.call({ op: 'next' });
    expect(text).not.toContain(rules);
    const file = /They are in (.*?rules\.md)\./.exec(text)![1];
    expect(await fs.readFile(file, 'utf8')).toBe(rules.trim());
  });

  it('are not mentioned when there are none', async () => {
    expect(await toWriting()).not.toContain('What the user asks');
  });
});

describe('what other chapters are about', () => {
  const OTHERS = 'Other chapters of this manual';

  it('is shown to the writer: the modules of a chapter first, its sections once it is written', async () => {
    expect(await toWriting()).toMatch(/Other chapters of this manual.*\n- .*Events: /);
    await write({});
    const next = (await project.call({ op: 'next' })).text;
    expect(next).toContain('Unit write-2');
    expect(next).toMatch(/- .*Display: Display list/);
  });

  it('is shown to the second reader, without the chapter itself', async () => {
    await toWriting();
    await write({});
    const { text } = await project.call({ op: 'next', unit: 'review-1' });
    const list = text!.slice(text!.indexOf(OTHERS)).split('\n\n')[0];
    expect(list).toContain('Events');
    expect(list).not.toContain('Display');
  });

  it('is not mentioned in a manual with one chapter to write', async () => {
    const run = { plan: { modules: [{ name: 'M', from: [], tables: [], chapter: 'C2' }] }, written: {} };
    const chapter = { id: 'C2', number: '2', title: 'Display' } as Chapter;
    expect(otherChapters(run as never, run.plan.modules[0], new Map([['C2', chapter]]))).toEqual([]);
  });
});

describe('the words of a manual', () => {
  it('go from one chapter to the next, with the chapters that stay', async () => {
    expect(await toWriting()).not.toContain('Words the other chapters use');
    await write({ markdown: `The display key\n\n${DISPLAY_CHAPTER.markdown}`, terms: ['display key', 'not in it'] });
    const { text } = await project.call({ op: 'next' });
    expect(text).toMatch(/call the same things exactly so: display key\n/);
    expect(text).toMatch(/From the chapters that stay as they are[^\n]*\n# /);
    expect((await run()).written.C2.terms).toEqual(['display key']);
  });

  const eventsIn = (markdown: string, column: object = {}) => {
    const [log, code, name] = EVENTS_CHAPTER.tables.events.columns;
    const columns = [{ ...log, ...column }, code, { ...name, ...column }];
    return project.call({
      op: 'submit',
      unit: 'write-2',
      data: { ...EVENTS_CHAPTER, markdown, tables: { events: { from: 'T2', columns } } },
    });
  };
  const CHINESE = '电压低于 180 V 时，设备记录一次事件。\n\n{{table:events}}';

  it('are those of its language, in tables from the list too', async () => {
    await toWriting();
    await write({});
    const reply = await eventsIn(CHINESE);
    expect(reply).toMatchObject({ error: true, text: expect.stringContaining('T2:2 "Name" Power down') });
    expect(reply.text).toContain('"as_listed": true');
    const values = Object.fromEntries(['T2:2', 'T2:3', 'T2:4'].map((ref) => [ref, '译文']));
    expect((await eventsIn(CHINESE, { values })).text).toContain('write-2 is saved');
  });

  it('are taken for refs in quotes too, and rows the list lacks are named', async () => {
    await toWriting();
    await write({});
    const values = Object.fromEntries(['"T2:2"', ' t2:3', '`T2:4`'].map((ref) => [ref, '译文']));
    const strange = await eventsIn(CHINESE, { values: { ...values, 'T2:99': '译文' } });
    expect(strange.text).toContain('values for rows that T2 does not have, in column "Log": T2:99');
    expect((await eventsIn(CHINESE, { values })).text).toContain('write-2 is saved');
  });

  it('are read by the second reader in the filled tables too', async () => {
    await toWriting();
    await write({});
    await eventsIn(CHINESE, { as_listed: true });
    const { text } = await project.call({ op: 'next', unit: 'review-2' });
    expect(text).toMatch(
      /\{\{table:events\}\} in the manual:\n\| Log \| Code \| Name \|\n\| Standard \| 1 \| Power down \|/
    );
  });

  it('may stay as the list has them when the writer says so', async () => {
    await toWriting();
    await write({});
    expect((await eventsIn(CHINESE, { as_listed: true })).text).toContain('write-2 is saved');
  });
});

describe('what the second reader reports', () => {
  it('may be something the chapter does not tell', async () => {
    await toWriting();
    await write({});
    const problems = [{ missing: 'how to switch the light on', why: 'R3 says so' }];
    expect((await project.call({ op: 'submit', unit: 'review-1', data: { problems } })).text).toContain('Saved 1');
    expect((await project.call({ op: 'next' })).text).toContain(
      'a second reader: missing: how to switch the light on (R3 says so)'
    );
  });

  it.each([[{ why: 'thin' }], [{ quote: 'x', missing: 'y', why: 'both' }], [{ quote: 'not there', why: 'wrong' }]])(
    'is refused without exactly one place: %o',
    async (problem) => {
      await toWriting();
      await write({});
      const reply = await project.call({ op: 'submit', unit: 'review-1', data: { problems: [problem] } });
      expect(reply).toMatchObject({ error: true, text: expect.stringContaining('Not saved') });
    }
  );
});
