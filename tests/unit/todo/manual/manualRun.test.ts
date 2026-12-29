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
import { openWord, tableTexts, type WordFile } from '@process/services/memory/manual/office/template';
import { workbookEntries } from '@process/services/memory/manual/office/workbook';
import { readZip, writeZip } from '@process/services/memory/manual/office/zip';
import {
  ANSWERS,
  DISPLAY_CHAPTER,
  EVENTS_CHAPTER,
  FULL_DISPLAY_CHAPTER,
  decideInWorkbook,
  makeProject,
  makeWorkbook,
  planFor,
  submitAll,
} from './fixtures';

let root: string;
let project: Awaited<ReturnType<typeof makeProject>>;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-run-'));
  project = await makeProject(root);
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const start = () => project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
const answerAll = () => submitAll(project);
const wordText = (word: WordFile) => word.elements.map((el) => el.textContent).join('\n');

describe('a manual from list and code', () => {
  it('surveys the list, the template and the build', async () => {
    const { text, error } = await project.call({ op: 'survey', list: 'list.xlsx' });
    expect(error).toBeUndefined();
    expect(text).toContain('- 显示: 2 / 1 / 0');
    expect(text).toContain(
      'T1 显示列表: 3 rows; columns 代码 | 格式 | Description | 单相 | 三相; ticked for the types of the product that have the row: 单相, 三相'
    );
    expect(text).toContain('- C5 Events');
    expect(text).toContain('Configured build: product=a1');
  });

  it('refuses a plan that does not fit the list and the template', async () => {
    const plan = planFor(root);
    plan.modules[1] = { name: 'Events', from: ['事项'], tables: ['T9'], chapter: 'C50' };
    const { text, error } = await project.call({ op: 'start', list: 'list.xlsx', data: plan });
    expect(error).toBe(true);
    for (const part of ['"事项"', 'T9', 'C50']) expect(text).toContain(part);
    expect((await project.call({ op: 'next' })).text).toContain('No manual is started');
  });

  it('asks about the rows of all types, and tells what the list calls not supported', async () => {
    await start();
    await project.call({ op: 'submit', unit: 'check-1-1', data: ANSWERS['check-1-1'] });
    const rows = (await project.call({ op: 'next' })).text;
    expect(rows).toContain('T1:3 | 02 | XXXXXX.XX');
    expect(rows).toContain('T1:4 | 31 | XXX.X | Voltage L2 | × | √');
    await project.call({ op: 'submit', unit: 'check-1-2', data: ANSWERS['check-1-2'] });
    expect((await project.call({ op: 'next' })).text).toMatch(/NOT supported[\s\S]*R4 D-2 背光颜色/);
  });

  it('takes what a table row says as columns also when it is given in value', async () => {
    await start();
    const evidence = [{ file: 'src/events.c', line: 3, seen: 'LOG_FRAUD, 41' }];
    const answer = (value: unknown) => ({ results: [{ refs: ['T2:4'], verdict: 'differs', value, evidence }] });
    const odd = await project.call({ op: 'submit', unit: 'check-2-2', data: answer({ 代号: '41' }) });
    expect(odd).toMatchObject({ error: true, text: expect.stringContaining('T2:4: cells: no column 代号') });
    const saved = await project.call({ op: 'submit', unit: 'check-2-2', data: answer({ 事件代码: '41' }) });
    expect(saved.text).toContain('Saved 1 entries');
    const run = JSON.parse(await fs.readFile(path.join(root, '.woody', 'manual', 'run.json'), 'utf8'));
    expect(run.results['T2:4']).toMatchObject({ value: '', cells: { 事件代码: '41' } });
  });

  it('keeps what holds and refuses evidence that is not there or not compiled', async () => {
    await start();
    const reply = await project.call({
      op: 'submit',
      unit: 'check-2-1',
      data: {
        results: [
          {
            refs: ['R5'],
            verdict: 'match',
            details: {},
            evidence: [{ file: 'src/events.c', line: 7, seen: 'voltage_now < 1800' }],
          },
          {
            refs: ['R6'],
            verdict: 'match',
            details: {},
            evidence: [{ file: 'src/events.c', line: 6, seen: 'magnet_event' }],
          },
        ],
      },
    });
    expect(reply.error).toBe(true);
    expect(reply.text).toContain('Saved 1 entries');
    expect(reply.text).toContain('R6: src/events.c:6 is not compiled in this build (#if defined(MAGNET_SENSOR))');
    const wrong = await project.call({
      op: 'submit',
      unit: 'check-2-1',
      data: {
        results: [
          {
            refs: 'R6',
            verdict: 'match',
            details: {},
            evidence: [
              { file: '../x.c', line: 1, seen: 'abc' },
              { file: 'src/events.c', line: 1, seen: 'no such text' },
            ],
          },
        ],
      },
    });
    expect(wrong.text).toContain('../x.c is not a file of the project');
    expect(wrong.text).toContain('does not have "no such text"');
  });

  it('does not ask about something that is absent as required, and does not write it', async () => {
    await start();
    const absent = { refs: ['R6'], verdict: 'absent' };
    const answers = {
      ...ANSWERS,
      'check-2-1': { results: [(ANSWERS['check-2-1'] as { results: unknown[] }).results[0]] },
    };
    for (const [unit, data] of Object.entries(answers)) {
      // oxlint-disable-next-line no-await-in-loop -- in the order an agent works
      await project.call({ op: 'submit', unit, data });
    }
    const bare = await project.call({ op: 'submit', unit: 'check-2-1', data: { results: [absent] } });
    expect(bare.text).toContain('R6: give evidence of what switches it off');
    const evidence = [{ file: 'src/events.c', line: 6, seen: 'magnet_event' }];
    await project.call({ op: 'submit', unit: 'check-2-1', data: { results: [{ ...absent, evidence }] } });
    // R2, E1 and T2:4; what is struck out in the list is no news to the user.
    expect((await project.service.view(root))!.differences).toBe(3);
    const refused = { ...EVENTS_CHAPTER, covers: ['R5', 'R6'] };
    expect((await project.call({ op: 'submit', unit: 'write-2', data: refused })).text).toContain(
      'R6: decided not to be'
    );
  });

  it('writes the manual the user decided on', async () => {
    await start();
    await answerAll();
    const filled = await decideInWorkbook(
      await makeWorkbook(root),
      { R2: ['按代码写'], 'T2:4': ['按代码写'], E1: ['不写'] },
      { C4: '删除' }
    );
    expect((await project.call({ op: 'decide', file: filled })).text).toContain(
      'Decisions read: 5 differences, 1 chapters.'
    );

    const write = (await project.call({ op: 'next' })).text;
    expect(write).toContain('Unit write-1');
    expect(write).toContain('R2 D-1 轮显: Each screen shows for 8 seconds');
    expect(write).toContain('## Old mode');
    await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER });
    expect(await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER })).toEqual({
      text: 'write-2 is saved; it covers 4 entries. Call next.',
    });

    const done = await project.call({ op: 'next' });
    expect(done.text).toContain('The check found nothing wrong');
    expect(done.error).toBe(false);
    const word = await openWord(path.join(root, 'out', 'Demo.docx'));
    expect(word.chapters.map(({ title }) => title)).toEqual(['Safety', 'Display', 'Display list', 'Events', 'Service']);
    const all = wordText(word);
    expect(all).not.toMatch(/Old|Version 0\.9|草稿/);
    for (const part of ['New Product', 'Figure 1 - Display layout', 'Table 1 - Display list'])
      expect(all).toContain(part);
    const tables = word.elements.filter((el) => el.localName === 'tbl').map(tableTexts);
    expect(tables[1]).toEqual([
      ['Code', 'Format', 'Description', 'Model'],
      ['01', 'YY-MM-DD', 'Date', 'All'],
      ['02', 'XXXXXX.XX', 'Total energy', 'All'],
      ['31', 'XXX.X', 'Voltage L2', 'Three-phase'],
    ]);
    expect(tables[2].at(-1)).toEqual(['Fraud', '41', 'Cover opened']);
  });

  it('goes from the checks to a finished manual without asking: the code wins, and the user is told', async () => {
    await start();
    await answerAll();
    const first = (await project.call({ op: 'next' })).text;
    expect(first).toContain('Unit write-1');
    expect(first).toContain('R2 D-1 轮显: Each screen shows for 8 seconds');
    expect(first).not.toContain('自动轮显，每屏 5 秒');
    // What the code has beyond the list is in, what it lacks is not.
    expect(first).toContain('E1 Voltage of L2: Shows the voltage of phase 2');
    await project.call({ op: 'submit', unit: 'write-1', data: FULL_DISPLAY_CHAPTER });
    expect((await project.call({ op: 'next' })).text).not.toMatch(/^R6 /m);
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });

    const done = await project.call({ op: 'next' });
    expect(done.text).toContain('4 points where list and code do not agree');
    expect(done.text).toContain('Demo_不一致项.xlsx');
    const word = await openWord(path.join(root, 'out', 'Demo.docx'));
    expect(
      word.elements
        .filter((el) => el.localName === 'tbl')
        .map(tableTexts)[2]
        .at(-1)
    ).toEqual(['Fraud', '41', 'Cover opened']);
    expect(await project.service.view(root)).toMatchObject({ differences: 4, fresh: 4, built: { draft: false } });
  });

  it('writes what the code cannot tell as the list has it', async () => {
    await start();
    const [differs, ...others] = (ANSWERS['check-1-1'] as { results: object[] }).results;
    const { value: _value, details: _details, ...rest } = differs as Record<string, unknown>;
    const unknown = { ...rest, verdict: 'cannot_tell', note: 'set by the display module' };
    await submitAll(project, { ...ANSWERS, 'check-1-1': { results: [unknown, ...others] } });
    expect((await project.call({ op: 'next' })).text).toMatch(/R2 D-1 轮显: .*每屏 5 秒/);
    const { differences } = await project.service.questions(root);
    expect(differences.find(({ ref }) => ref === 'R2')).toMatchObject({ suggested: 'requirement', isNew: true });
  });

  it('refuses a chapter that leaves entries out or shows names from the code', async () => {
    await start();
    await answerAll();
    const { text, error } = await project.call({
      op: 'submit',
      unit: 'write-2',
      data: {
        ...EVENTS_CHAPTER,
        markdown: '# Events\n{{table:events}} here\n\nSee src/events.c and LOG_FRAUD.',
        covers: ['R6'],
      },
    });
    expect(error).toBe(true);
    for (const part of [
      'heading "Events"',
      'must stand alone',
      'not covered: R5',
      'R6: decided not to be',
      'src/events.c, LOG_FRAUD',
    ]) {
      expect(text).toContain(part);
    }
  });

  it('never writes over a manual or a workbook somebody worked in', async () => {
    await start();
    await answerAll();
    await project.call({ op: 'submit', unit: 'write-1', data: FULL_DISPLAY_CHAPTER });
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    const [file, workbook] = ['Demo.docx', 'Demo_不一致项.xlsx'].map((name) => path.join(root, 'out', name));
    for (let time = 0; time < 2; time++) {
      // oxlint-disable-next-line no-await-in-loop -- the second time its own files are renewed
      const { text } = await project.call({ op: 'next' });
      expect([text.includes(`Manual: ${file}`), text.includes(`in ${workbook};`)]).toEqual([true, true]);
    }
    await Promise.all([fs.appendFile(file, 'edited'), fs.appendFile(workbook, 'edited')]);
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('Demo-2.docx');
    expect(text).toContain('Demo_不一致项-2.xlsx');
  });

  it('keeps a table of icons, joins equal cells, and renames the product in the chapters that stay', async () => {
    const plan = planFor(root);
    const cover = [...plan.cover, { from: 'XM-1', to: 'ZX-22', everywhere: true }];
    await project.call({ op: 'start', list: 'list.xlsx', data: { ...plan, cover } });
    await answerAll();
    const icons = `${FULL_DISPLAY_CHAPTER.markdown}\n\nTable: Icons\n{{keep_table:2}}`;
    const missing = { ...FULL_DISPLAY_CHAPTER, markdown: icons.replace('keep_table:2', 'keep_table:3') };
    expect((await project.call({ op: 'submit', unit: 'write-1', data: missing })).text).toContain('has 2 tables');
    await project.call({ op: 'submit', unit: 'write-1', data: { ...FULL_DISPLAY_CHAPTER, markdown: icons } });
    const [log, ...others] = EVENTS_CHAPTER.tables.events.columns;
    const merged = { from: 'T2', columns: [{ ...log, merge: true }, ...others] };
    await project.call({ op: 'submit', unit: 'write-2', data: { ...EVENTS_CHAPTER, tables: { events: merged } } });
    expect((await project.call({ op: 'next' })).text).toContain('The check found nothing wrong');

    const file = path.join(root, 'out', 'Demo.docx');
    const word = await openWord(file);
    expect(wordText(word)).toContain('Send the ZX-22 back to the maker when the ZX-22 is broken.');
    const tables = word.elements.filter((el) => el.localName === 'tbl');
    expect(tableTexts(tables[2])).toEqual([
      ['Icon', 'Meaning'],
      ['', 'Battery low'],
    ]);
    expect(tables[2].getElementsByTagName('w:drawing')).toHaveLength(1);
    expect(tableTexts(tables[3]).map(([first]) => first)).toEqual(['Log', 'Standard', '', 'Fraud']);
    const joins = Array.from(tables[3].getElementsByTagName('w:vMerge')).map((el) => el.getAttribute('w:val'));
    expect(joins).toEqual(['restart', '', 'restart']);
  });

  it('shows rows the list lacks and the values the user wrote in the filled table', async () => {
    await start();
    const evidence = [{ file: 'src/events.c', line: 3, seen: 'LOG_FRAUD, 41' }];
    const closed = { title: 'Cover closed', text: 'Recorded when the cover is closed', evidence };
    const row = { after: 'T2:4', cells: { 事件代码: '42', Name: 'Cover closed' } };
    const rejected = await project.call({
      op: 'submit',
      unit: 'check-2-2',
      data: { extra: [{ ...closed, row: { after: 'T2:99', cells: { 代号: '42' } } }] },
    });
    expect(rejected.text).toContain("T2:99 is no row of this module's detail tables; row.cells: no column 代号");
    await answerAll();
    await project.call({ op: 'submit', unit: 'check-2-2', data: { extra: [{ ...closed, row }] } });
    const filled = await decideInWorkbook(await makeWorkbook(root), {
      R2: ['按代码写'],
      'T2:4': ['自己填', '40/41'],
      E1: ['不写'],
      E2: ['按代码写'],
    });
    expect((await project.call({ op: 'decide', file: filled })).error).toBeUndefined();
    await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER });
    expect((await project.call({ op: 'next' })).text).toContain('E2 (new row after T2:4): Recorded when the cover');

    const [log, code, name] = EVENTS_CHAPTER.tables.events.columns;
    const chapter = (columns: object[]) => ({ ...EVENTS_CHAPTER, tables: { events: { from: 'T2', columns } } });
    const gap = await project.call({ op: 'submit', unit: 'write-2', data: chapter([log, code, name]) });
    expect(gap.text).toContain('values are missing for E2 "Log"');
    const hidden = await project.call({
      op: 'submit',
      unit: 'write-2',
      data: chapter([{ ...log, merge: true }, name]),
    });
    expect(hidden.text).toContain('T2:4: the user wrote "40/41"');
    await project.call({ op: 'submit', unit: 'write-2', data: chapter([{ ...log, merge: true }, code, name]) });
    await project.call({ op: 'next' });
    const word = await openWord(path.join(root, 'out', 'Demo.docx'));
    const tables = word.elements.filter((el) => el.localName === 'tbl').map(tableTexts);
    expect(tables.at(-2)!.slice(-2)).toEqual([
      ['Fraud', '40/41', 'Cover opened'],
      ['', '42', 'Cover closed'],
    ]);
  });

  it('names the chapters that stay and still speak of the old product', async () => {
    const plan = planFor(root);
    const cover = [...plan.cover, { from: 'XM-1', to: 'ZX-22' }];
    await project.call({ op: 'start', list: 'list.xlsx', data: { ...plan, cover } });
    await answerAll();
    await project.call({ op: 'submit', unit: 'write-1', data: FULL_DISPLAY_CHAPTER });
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    expect((await project.call({ op: 'next' })).text).toMatch(/沿用模板原文，里面还写着模板的产品名.*：Service\n/);
  });

  it('goes on in a new session and does not start over by accident', async () => {
    await start();
    await project.call({ op: 'submit', unit: 'check-1-1', data: ANSWERS['check-1-1'] });
    const again = await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
    expect(again).toMatchObject({ error: true, text: expect.stringContaining('already in work') });
    expect((await project.call({ op: 'status' })).text).toContain(
      'Checked: 1 of 5 units (match 1, absent 0, differs 1'
    );
  });
});
