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
import { textOf } from '@process/services/todo/docSample';
import { chapterSources } from '@process/services/memory/manual/office/sources';
import { openWord, type Chapter } from '@process/services/memory/manual/office/template';
import { makeXlsx } from '../../docLibrary/fixtures';
import { EVENTS_CHAPTER, OPEN_DISPLAY_CHAPTER, makeProject, planFor, submitAll } from '../fixtures';

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-sources-'));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const label = (title: string, source: ChapterLabel['source'], level = 1, nth = 0): ChapterLabel => ({
  title,
  level,
  nth,
  source,
});
const LABELS = [label('Display', 'generated'), label('Events', 'generated'), label('Service', 'by_hand')];

describe('the sources of the template chapters', () => {
  const chapter = (id: string, level: number, title: string, start: number, end: number): Chapter => ({
    id,
    level,
    number: '',
    title,
    start,
    end,
  });
  const chapters = [
    chapter('C1', 1, 'Display', 0, 10),
    chapter('C2', 2, 'Overview', 2, 5),
    chapter('C3', 1, 'Events', 10, 20),
    chapter('C4', 2, 'Overview', 12, 15),
  ];

  it('gives a chapter below a written one the same source and marks it so', () => {
    const [, below, , other] = chapterSources(chapters, [label('Display', 'generated')]);
    expect(below).toMatchObject({ source: 'generated', inherited: true });
    expect(other).toMatchObject({ source: 'fixed', inherited: false });
  });

  it('tells equal titles apart', () => {
    const sources = chapterSources(chapters, [label('Overview', 'by_hand', 2, 1)]).map(({ source }) => source);
    expect(sources).toEqual(['fixed', 'fixed', 'fixed', 'by_hand']);
  });

  it('keeps everything when the labels belong to another template', () => {
    expect(chapterSources(chapters, [label('Tariffs', 'generated')]).every(({ source }) => source === 'fixed')).toBe(
      true
    );
  });
});

describe('a plan for a template with sources', () => {
  const start = async (change: object = {}, labels = LABELS) => {
    const project = await makeProject(root, labels);
    const data = { ...planFor(root), ...change };
    return { project, reply: await project.call({ op: 'start', list: 'list.xlsx', data }) };
  };

  it('shows the agent which chapters to write', async () => {
    const project = await makeProject(root, LABELS);
    const { text } = await project.call({ op: 'survey', list: 'list.xlsx' });
    expect(text).toContain('Display: WRITE');
    expect(text).toContain('Service: a person fills it in');
    expect(text).toContain('Safety: stays');
  });

  it('refuses a module on a chapter that stays or that a person fills in', async () => {
    const [display, events] = planFor(root).modules;
    const kept = await start({ modules: [{ ...display, chapter: 'C1' }, events] });
    expect(kept.reply.text).toContain('do not mark C1 Safety to be written');
    const byHand = await start({ modules: [{ ...display, chapter: 'C6' }, events] });
    expect(byHand.reply.text).toContain('a person fills in C6 Service');
  });

  it('wants every marked chapter, unless the list has nothing for it', async () => {
    const labels = [...LABELS, label('Relay', 'generated')];
    expect((await start({}, labels)).reply.text).toContain('C4 Relay is to be written');
    const { reply } = await start({ no_entries: [{ chapter: 'C4', why: 'no entry about a relay' }] }, labels);
    expect(reply.error).toBeUndefined();
  });

  it('refuses to leave out a module of the list without a word', async () => {
    const [display] = planFor(root).modules;
    const [missing, named] = [
      await start({ modules: [display] }, []),
      await start(
        { modules: [display], not_covered: [{ from: ['事件'], tables: ['T2'], why: 'has its own document' }] },
        []
      ),
    ];
    expect(missing.reply.text).toContain('module "事件" (2 entries) is in no module');
    expect(missing.reply.text).toContain('detail table T2 "事件列表" is in no module');
    expect(named.reply.error).toBeUndefined();
    expect(await named.project.service.view(root)).toMatchObject({
      not_covered: [{ modules: ['事件', '事件列表'], why: 'has its own document' }],
    });
  });

  it('tells the user which entries of the list have no module', async () => {
    const project = await makeProject(root, LABELS);
    await fs.writeFile(
      path.join(root, 'list.xlsx'),
      makeXlsx([
        {
          name: '需求',
          rows: [
            ['标题', '需求编号', '是否支持', '需求功能模块', '描述', '需求', '说明'],
            ['轮显', 'D-1', '是', '显示', '', '每屏 5 秒', ''],
            ['低电压', 'E-1', '是', '事件', '', '低于 180 V', ''],
            ['时钟', 'C-1', '是', '', '', '误差每天 1 秒', ''],
            ['红外', 'C-2', '否', '', '', '没有红外口', ''],
          ],
        },
      ])
    );
    const plan = planFor(root);
    const data = { ...plan, types: [], modules: plan.modules.map((module) => ({ ...module, tables: [] })) };
    expect((await project.call({ op: 'start', list: 'list.xlsx', data })).error).toBeUndefined();
    expect((await project.service.view(root))!.nameless).toEqual(['R4 时钟']);
  });

  it('marks chapters for a person in the finished manual and tells the user', async () => {
    const { project } = await start();
    await submitAll(project);
    await project.call({ op: 'decide', skip: true });
    await project.call({ op: 'submit', unit: 'write-1', data: OPEN_DISPLAY_CHAPTER });
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('The check found nothing wrong');
    expect(text).toContain('这些章节要人工填写，已在标题下标明：Service');
    const word = await openWord(path.join(root, 'out', 'Demo_草稿.docx'));
    const words = word.elements.map(textOf);
    expect(words[words.indexOf('Service') + 1]).toBe('【待人工填写】');
    // What the template says there stays for the person to start from.
    expect(words).toContain('Send the XM-1 back to the maker when the XM-1 is broken.');
  });
});
