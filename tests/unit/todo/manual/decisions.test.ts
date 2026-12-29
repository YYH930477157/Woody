/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openWord } from '@process/services/memory/manual/office/template';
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
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-decisions-'));
  project = await makeProject(root);
  await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const DECIDED: Record<string, [string, string?]> = { R2: ['按代码写'], 'T2:4': ['按代码写'], E1: ['不写'] };
const decide = async (choices: Record<string, [string, string?]>) =>
  project.call({ op: 'decide', file: await decideInWorkbook(await makeWorkbook(root), choices) });

describe('what the user decides about a manual', () => {
  it('writes an entry struck out in the list when the user wants it all the same', async () => {
    await submitAll(project);
    await decide({ ...DECIDED, R7: ['按需求写'] });
    await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER });
    expect((await project.call({ op: 'next' })).text).toMatch(/R7 .*记录旧事件/);
    const without = await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    expect(without.text).toContain('not covered: R7');
  });

  describe('when the check left a remark for the user', () => {
    const remark = 'The list says 5 seconds; not verified on a device';
    const noted = structuredClone(ANSWERS) as Record<string, { results: Record<string, unknown>[] }>;
    noted['check-1-1'].results[0].note = remark;
    beforeEach(async () => {
      await submitAll(project, noted);
    });

    it('shows it to the user, but writes only what the code does', async () => {
      const [asked] = (await project.service.questions(root)).differences.filter(({ ref }) => ref === 'R2');
      expect(asked.actual).toContain(remark);
      expect(asked.note).toBe(remark);
      expect(asked.writes).toEqual({
        code: 'Each screen shows for 8 seconds',
        requirement: asked.requirement,
        omit: '',
      });
      await decide(DECIDED);
      const { text } = await project.call({ op: 'next' });
      expect(text).toContain('Each screen shows for 8 seconds');
      expect(text).not.toContain(remark);
    });

    it.each(['**To confirm:** The time is 8 seconds.', 'The time is 8 seconds (TBC).', '时间为 8 秒，待核实。'])(
      'refuses a remark for editors in a decided chapter: %s',
      async (line) => {
        await decide(DECIDED);
        const data = { ...DISPLAY_CHAPTER, markdown: `${DISPLAY_CHAPTER.markdown}\n\n${line}` };
        const reply = await project.call({ op: 'submit', unit: 'write-1', data });
        expect(reply).toMatchObject({ error: true, text: expect.stringContaining('state them as plain facts') });
      }
    );

    it('has nothing against a key that confirms, or a place marked on purpose', async () => {
      await decide(DECIDED);
      const markdown = `${DISPLAY_CHAPTER.markdown}\n\nPress SET to confirm the choice.\n\n【待确认】`;
      const reply = await project.call({ op: 'submit', unit: 'write-1', data: { ...DISPLAY_CHAPTER, markdown } });
      expect(reply.error).toBeFalsy();
    });
  });

  it('asks again for a text that stands beside another choice', async () => {
    await submitAll(project);
    const reply = await decide({ ...DECIDED, R6: ['不写', 'Only with the sensor'] });
    expect(reply.error).toBe(true);
    expect(reply.text).toContain('R6: a text is given, but the choice is "不写", not "自己填"');
  });

  it('asks again when the choice says nothing about the entry', async () => {
    await submitAll(project);
    // The build leaves R6 out, and the list does not know E1.
    const reply = await decide({ ...DECIDED, R6: ['按代码写'], E1: ['按需求写'] });
    expect(reply.text).toContain('R6: "按代码写" says nothing here (未启用); choose "按需求写", "不写", "自己填"');
    expect(reply.text).toContain('E1: "按需求写" says nothing here');
  });

  it('has a chapter of the finished manual written again when its entries are decided otherwise', async () => {
    await submitAll(project);
    await project.call({ op: 'submit', unit: 'write-1', data: FULL_DISPLAY_CHAPTER });
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    const done = (await project.call({ op: 'next' })).text;
    const workbook = /in (\S*Demo_不一致项\.xlsx)/.exec(done)![1];

    const file = await decideInWorkbook(workbook, { ...DECIDED, R2: ['按需求写'] });
    expect((await project.call({ op: 'decide', file })).error).toBeUndefined();
    const again = await project.call({ op: 'next' });
    expect(again.text).toContain('Unit write-1');
    expect(again.text).toMatch(/- R2\b.*: something else holds since this was written/);
    const before = /is in (.*write-1-before\.json)/.exec(again.text)![1];
    expect(JSON.parse(await fs.readFile(before, 'utf8'))).toMatchObject({ covers: ['R2', 'R3', 'E1'] });
    expect(again.text).not.toContain('Unit write-2');
  });

  it('is a draft while a place in the text is marked as open', async () => {
    await submitAll(project);
    await decide(DECIDED);
    const mark = '【待确认】';
    const open = { ...DISPLAY_CHAPTER, markdown: `${DISPLAY_CHAPTER.markdown}\n\nThe number of the hotline: ${mark}` };
    await project.call({ op: 'submit', unit: 'write-1', data: open });
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    expect((await project.call({ op: 'next' })).text).toContain(`1 places in the text are marked ${mark}`);
    await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER });
    expect((await project.call({ op: 'next' })).text).toContain(`Manual: ${path.join(root, 'out', 'Demo.docx')}`);
  });
});

describe('evidence for an answer', () => {
  const answer = (evidence: object[]) =>
    project.call({
      op: 'submit',
      unit: 'check-2-1',
      data: { results: [{ refs: 'R6', verdict: 'match', details: {}, evidence }] },
    });

  it('does not let a compiled line stand in for one that is left out', async () => {
    const reply = await answer([
      { file: 'src/events.c', line: 8, seen: 'voltage_now < 1800' },
      { file: 'src/events.c', line: 6, seen: 'magnet_event' },
    ]);
    expect(reply.text).toContain('src/events.c:6 is not compiled in this build');
  });

  it('looks at the line where a text over several lines begins, not at the one given', async () => {
    const reply = await answer([
      { file: 'src/events.c', line: 4, seen: 'void magnet_event(void) { record_event(50); } #endif' },
    ]);
    expect(reply.text).toContain('src/events.c:6 is not compiled in this build');
  });
});

describe('what a decision does to chapters', () => {
  const removing = (chapters: Record<string, 'keep' | 'delete'>) =>
    project.service.decided(root, {
      decisions: { 'T2:4': { choice: 'code', value: '' } },
      chapters,
    });

  it('does not write a chapter inside one that is removed', async () => {
    const plan = planFor(root);
    const inner = { ...plan, modules: [{ ...plan.modules[0], chapter: 'C3' }, plan.modules[1]] };
    await project.call({ op: 'start', list: 'list.xlsx', data: inner, restart: true });
    await submitAll(project);
    await removing({ C2: 'delete' });
    // What differs there is nothing to look at any more: R6 and T2:4 are left.
    expect(await project.service.view(root)).toMatchObject({ differences: 2, written: { done: 0, total: 1 } });
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('The check found nothing wrong');
    expect(text).toContain('Demo.docx');
  });

  it('is no draft any more once the chapter with an open place is removed', async () => {
    await submitAll(project);
    const open = { ...DISPLAY_CHAPTER, markdown: `${DISPLAY_CHAPTER.markdown}\n\n5 or 8 seconds 【待确认】` };
    await project.call({ op: 'submit', unit: 'write-1', data: open });
    await removing({ C2: 'delete' });
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    await project.call({ op: 'next' });
    expect((await project.service.view(root))!.built).toMatchObject({ draft: false, problems: [] });
  });

  it('refuses a text written with the facts before the decision', async () => {
    await submitAll(project);
    expect((await project.call({ op: 'next' })).text).toContain('Unit write-1');
    await project.service.decided(root, {
      decisions: { R2: { choice: 'requirement', value: '' }, E1: { choice: 'omit', value: '' } },
      chapters: {},
    });
    const late = await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER });
    expect(late.text).toContain('the user decided otherwise since you were given write-1');
    await project.call({ op: 'next' });
    const again = await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER });
    expect(again.text).not.toContain('something else holds');
    // It still tells the 8 seconds of the code, where the user wants the 5 of the list.
    expect(again.text).toMatch(/values from the facts are not in the text: R2 5 in ".*5/);
    const markdown = DISPLAY_CHAPTER.markdown.replaceAll('8', '5');
    const right = await project.call({ op: 'submit', unit: 'write-1', data: { ...DISPLAY_CHAPTER, markdown } });
    expect(right.text).toContain('write-1 is saved');
  });

  it('takes a field that is null for one that was not given', async () => {
    await submitAll(project);
    const { tables: _tables, ...chapter } = DISPLAY_CHAPTER;
    const data = { ...chapter, markdown: 'Each screen stays for 8 seconds.', tables: null, left_out: null };
    const { text } = await project.call({ op: 'submit', unit: 'write-1', data });
    expect(text).not.toContain('received null');
  });

  it('tells the writers of all chapters what the user keeps out of the manual', async () => {
    await submitAll(project);
    await project.service.decided(root, { decisions: { E1: { choice: 'omit', value: '' } }, chapters: {} });
    const wanted = /The user wants these nowhere in the manual[^\n]*\n- /;
    expect((await project.call({ op: 'next', unit: 'write-1' })).text).toMatch(wanted);
    expect((await project.call({ op: 'next', unit: 'write-2' })).text).toMatch(wanted);
  });

  it('refuses a text that tells the figure of the list where the code has another', async () => {
    await submitAll(project);
    const markdown = DISPLAY_CHAPTER.markdown.replaceAll('8', '5');
    const reply = await project.call({ op: 'submit', unit: 'write-1', data: { ...DISPLAY_CHAPTER, markdown } });
    expect(reply.text).toMatch(/values from the facts are not in the text: R2 8 in/);
  });
});

describe('what a manual must not show', () => {
  const submit = async (text: string) => {
    await submitAll(project, ANSWERS);
    await decide(DECIDED);
    return write(text);
  };
  const write = async (text: string) => {
    const markdown = `${DISPLAY_CHAPTER.markdown}\n\n${text}`;
    return (await project.call({ op: 'submit', unit: 'write-1', data: { ...DISPLAY_CHAPTER, markdown } })).text;
  };

  it.each([
    'GUEK: 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77',
    'The master key is 00 11 22 33 44 55 66 77 88 99 AA BB CC DD EE FF.',
    'The password is 12345678.',
  ])('refuses a key or password in the text: %s', async (text) => {
    const reply = await submit(text);
    expect(reply).toContain('a key or password, masked here: ');
    expect(reply).not.toMatch(/0x11|00 11|12345678/);
  });

  it('allows the name of a method beside the word password', async () => {
    expect(await submit('The password is checked with SHA256.')).toContain('write-1 is saved');
  });

  it('keeps the name of the product before away from the writer, and refuses it in a new chapter', async () => {
    await submitAll(project);
    await decide(DECIDED);
    const file = path.join(root, '.woody', 'manual', 'run.json');
    const run = JSON.parse(await fs.readFile(file, 'utf8'));
    run.plan.cover.push({ from: 'XM-1', to: 'YM-2', everywhere: true });
    await fs.writeFile(file, JSON.stringify(run));
    // The chapter that stays shows how the manual speaks, as it will read then.
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('Send the YM-2 back');
    expect(text).not.toContain('XM-1');
    expect(await write('The XM-1 shows its values.')).toContain('"XM-1" is the product the template was written for');
    expect(await write('The YM-2 shows its values. The XM-10 does too.')).toContain('write-1 is saved');
  });

  it('allows that name where the list itself speaks of it', async () => {
    await submitAll(project);
    await decide(DECIDED);
    const file = path.join(root, '.woody', 'manual', 'run.json');
    const run = JSON.parse(await fs.readFile(file, 'utf8'));
    run.plan.cover.push({ from: 'XM-1', to: 'YM-2', everywhere: true });
    run.list.items[0].requirement += ' Works with the reader of the XM-1.';
    await fs.writeFile(file, JSON.stringify(run));
    expect(await write('It works with the reader of the XM-1.')).toContain('write-1 is saved');
  });

  it('renames the product in chapters that stay, not in what comes from the list', async () => {
    await submitAll(project);
    await decide(DECIDED);
    const file = path.join(root, '.woody', 'manual', 'run.json');
    const run = JSON.parse(await fs.readFile(file, 'utf8'));
    run.plan.cover.push({ from: 'XM-1', to: 'YM-2', everywhere: true }, { from: 'Total', to: 'Sum', everywhere: true });
    await fs.writeFile(file, JSON.stringify(run));
    await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER });
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    expect((await project.call({ op: 'next' })).text).toContain('The check found nothing wrong');
    const words = (await openWord(path.join(root, 'out', 'Demo.docx'))).elements.map((el) => el.textContent).join('\n');
    expect(words).toContain('Send the YM-2 back');
    expect(words).toContain('Total energy');
  });
});
