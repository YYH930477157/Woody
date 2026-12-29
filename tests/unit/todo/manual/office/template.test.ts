/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { textOf } from '@process/services/todo/docSample';
import { renumberReferences, withoutNumbers } from '@process/services/memory/manual/office/text/references';
import { openWord } from '@process/services/memory/manual/office/template';
import { readZip, writeZip } from '@process/services/memory/manual/office/zip';
import { makeXlsx } from '../../docLibrary/fixtures';
import {
  ANSWERS,
  DISPLAY_CHAPTER,
  EVENTS_CHAPTER,
  OPEN_DISPLAY_CHAPTER,
  decideInWorkbook,
  makeProject,
  planFor,
  submitAll,
  writeTemplate,
} from '../fixtures';

let root: string;
let project: Awaited<ReturnType<typeof makeProject>>;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-template-'));
  project = await makeProject(root);
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const toWriting = async (answers = ANSWERS) => {
  await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root), restart: true });
  await submitAll(project, answers);
  const confirm = /workbook: (.*\.xlsx)/.exec((await project.call({ op: 'next' })).text)![1];
  const file = await decideInWorkbook(confirm, { R2: ['按代码写'], 'T2:4': ['按代码写'], E1: ['不写'] });
  await project.call({ op: 'decide', file });
};

describe('what a manual takes over from the template', () => {
  it('lists the texts of the cover and the page headers for the plan', async () => {
    const { text } = await project.call({ op: 'survey', list: 'list.xlsx' });
    const cover = text.slice(text.indexOf('Texts on its cover'));
    for (const part of ['- Old Product\n', '- Version 0.9\n', '- Old Product User Manual\n'])
      expect(cover).toContain(part);
    expect(cover).not.toContain('Contents');
  });

  it('asks once for the cover texts, and does not start without an answer', async () => {
    const { cover: _cover, ...plan } = planFor(root);
    const without = await project.call({ op: 'start', list: 'list.xlsx', data: plan });
    expect(without).toMatchObject({
      error: true,
      text: expect.stringContaining('cover: the template has "Old Product"'),
    });
    const meant = await project.call({ op: 'start', list: 'list.xlsx', data: { ...plan, cover: [] } });
    expect(meant.text).toMatch(/^Started\./);
  });

  it.each([
    { cover: [], named: ['Old Product', 'Version 0.9', 'Old Product User Manual'] },
    // The product was replaced; a version nobody knew is still the old one.
    { cover: [{ from: 'Old Product', to: 'New Product' }], named: ['Version 0.9'] },
    {
      cover: [
        { from: 'Old Product', to: 'New Product' },
        { from: 'Version 0.9', to: 'Version 0.9' },
      ],
      named: [],
    },
  ])('tells which cover texts are still those of the template: $named', async ({ cover, named }) => {
    await project.call({ op: 'start', list: 'list.xlsx', data: { ...planFor(root), cover } });
    await submitAll(project);
    await project.call({ op: 'next' });
    await project.call({ op: 'decide', skip: true });
    await project.call({ op: 'submit', unit: 'write-1', data: OPEN_DISPLAY_CHAPTER });
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    const { text } = await project.call({ op: 'next' });
    const note = /封面和页眉页脚里这些文字还是模板的.*：(.*)/.exec(text)?.[1];
    expect(note?.split('; ') ?? []).toEqual(named);
    // The user can give them in the dialog of an update.
    const view = await project.service.view(root);
    expect(view!.cover).toEqual([...cover, ...named.map((from) => ({ from, to: from }))]);
  });

  it('corrects numbers of tables in chapters that stay, and tells what else to look at', async () => {
    await toWriting();
    await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER });
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('The check found nothing wrong');
    expect(text).toContain('引用了手册里已经没有的表或图：Table 2');
    expect(text).toContain('里有高亮文字，可能是给编辑的备注：Service');
    const word = await openWord(path.join(root, 'out', 'Demo.docx'));
    // One caption stands before it now, where the template had two.
    expect(word.elements.map(textOf)).toContain('Spare parts are listed in Table 2, the icons in Table 2.');
    // The captions show their numbers also where fields are not updated.
    expect(word.elements.map(textOf).filter((text) => text.startsWith('Table '))).toEqual([
      'Table 1 - Display list',
      'Table 2 - Spare parts',
    ]);
  });
});

describe('what the list has for a filled table', () => {
  beforeEach(async () => {
    const rows = [
      ['日志', '事件代码', 'Name', '负责人'],
      ...Array.from({ length: 11 }, (_, n) => ['Standard', n + 1, `Event ${n + 1}`, 'somebody']),
      ['Standard', 12, 'DOOR_OPEN', 'somebody'],
      ['Fraud', 40, null, 'somebody'],
    ];
    const main = [
      ['标题', '需求编号', '是否支持', '需求功能模块', '描述', '需求模版', '需求', '说明'],
      ['轮显', 'D-1', '是', '显示', '', '', '自动轮显，每屏 5 秒', ''],
      ['低电压', 'E-1', '是', '事件', '', '', '电压低于 180 V 时记录事件', ''],
    ];
    await fs.writeFile(
      path.join(root, 'list.xlsx'),
      makeXlsx([
        { name: '需求', rows: main },
        { name: '事件列表', rows },
      ])
    );
    const plan = {
      ...planFor(root),
      types: [],
      modules: [{ name: 'Events', from: ['事件'], tables: ['T1'], chapter: 'C5' }],
      not_covered: [{ from: ['显示'], why: 'this test is about the events only' }],
    };
    await project.call({ op: 'start', list: 'list.xlsx', data: plan });
    const evidence = [{ file: 'src/events.c', line: 2, seen: 'LOG_STANDARD, 1' }];
    await submitAll(project, {
      'check-1-1': { results: [{ refs: 'R3', verdict: 'match', details: {}, evidence }] },
      'check-1-2': { results: [{ refs: 'T1:2-14', verdict: 'match', evidence }] },
    });
    await project.call({ op: 'decide', skip: true });
  });
  const submit = (columns: object[]) =>
    project.call({
      op: 'submit',
      unit: 'write-1',
      data: { markdown: 'Text.\n\n{{table:e}}', tables: { e: { from: 'T1', columns } }, covers: ['R3'] },
    });

  it('names the cells the list left empty', async () => {
    expect((await project.call({ op: 'next' })).text).toContain(
      'Empty in the list, give values for them when you show the column: Name: T1:14'
    );
  });

  it('refuses names from the code and columns about the project, and takes words for single rows', async () => {
    const raw = await submit([{ title: 'Name', from: 'Name' }]);
    expect(raw.text).toContain('only has names from the code for T1:13 "Name" DOOR_OPEN');
    const internal = await submit([{ title: 'By', from: '负责人' }]);
    expect(internal.text).toContain('column 负责人: internal to the project');
    const values = { 'T1:13': 'Door opened', 'T1:14': 'Cover\nopened' };
    expect((await submit([{ title: 'Name', from: 'Name', values }])).text).toContain('write-1 is saved');
    // A line break in a cell reads back as the same text.
    expect((await project.call({ op: 'next' })).text).toContain('The check found nothing wrong');
  });
});

describe('the numbers captions show', () => {
  /** The template with its counting fields made of runs, the way Word itself saves them. */
  const captionsAfter = async (shown: string, instruction = 'SEQ Table \\* ARABIC') => {
    const file = path.join(root, 'runs.docx');
    await writeTemplate(file);
    const run = (xml: string) => `<w:r>${xml}</w:r>`;
    const mark = (type: string) => run(`<w:fldChar w:fldCharType="${type}"/>`);
    const field = [
      mark('begin'),
      run(`<w:instrText xml:space="preserve"> ${instruction} </w:instrText>`),
      mark('separate'),
      ...[...shown].map((char) => run(`<w:t>${char}</w:t>`)),
      mark('end'),
    ].join('');
    const entries = (await readZip(file)).map(({ name, data }) => ({
      name,
      data:
        name === 'word/document.xml'
          ? Buffer.from(
              data.toString('utf8').replace(/<w:fldSimple w:instr="SEQ Table"[^>]*>.*?<\/w:fldSimple>/g, () => field)
            )
          : data,
    }));
    await writeZip(file, entries);
    const word = await openWord(file);
    renumberReferences(word)();
    return word.elements.map(textOf).filter((text) => /^Table \d/.test(text));
  };

  it('counts fields made of runs, also when the old number had two digits', async () => {
    const captions = await captionsAfter('12');
    expect(captions.length).toBeGreaterThan(1);
    expect(captions.map((text) => /^Table (\d+) /.exec(text)?.[1])).toEqual(captions.map((_, at) => String(at + 1)));
  });

  it('leaves numbers alone that start again in each chapter', async () => {
    for (const text of await captionsAfter('7', 'SEQ Table \\* ARABIC \\s 1')) expect(text).toMatch(/^Table 7 /);
  });

  it.each([
    ['表格 1 备件', '表格 2 备件'],
    ['图片1 外观', '图片3 外观'],
    ['Fig 1 Overview', 'Fig 2 Overview'],
    ['Table1 Spare parts', 'Table2 Spare parts'],
    ['Tableau 1 Pieces', 'Tableau 12 Pieces'],
  ])('is no change to a chapter that stays: %s', (before, after) => {
    expect(withoutNumbers(after)).toBe(withoutNumbers(before));
  });

  it('is told from a value that changed', () => {
    expect(withoutNumbers('Adjustable 5 to 9 V')).not.toBe(withoutNumbers('Adjustable 6 to 9 V'));
  });
});
