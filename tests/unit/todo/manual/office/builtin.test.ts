/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUILTIN_LANGUAGES, type BuiltinLanguage } from '@/common/types/todo/docStandards';
import { attr, descendants, describeDocSample, parseXml, textOf } from '@process/services/todo/docSample';
import {
  builtinChapters,
  builtinHeadings,
  builtinTemplateFile,
  chaptersOfBuiltin,
} from '@process/services/memory/manual/office/builtin';
import { chapterSources } from '@process/services/memory/manual/office/sources';
import type { ManualRun } from '@process/services/memory/manual/types';
import { inChapters } from '@process/services/memory/manual/update/rebase';
import { chapterText, isGuide, looksOf, openWord } from '@process/services/memory/manual/office/template';
import {
  DISPLAY_CHAPTER,
  EVENTS_CHAPTER,
  FULL_DISPLAY_CHAPTER,
  makeProject,
  planFor,
  submitAll,
  writeTemplate,
} from '../fixtures';

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-builtin-'));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe.each(BUILTIN_LANGUAGES)('the built-in template (%s)', (language) => {
  it('is a document the program and Word can read, with every kind of text to copy the look of', async () => {
    const file = await builtinTemplateFile(root, language);
    const word = await openWord(file);
    for (const { name, data } of word.entries) expect(() => parseXml(data.toString()), name).not.toThrow();
    const looks = looksOf(word);
    expect([looks.step, looks.bullet, looks.note(true), looks.note(false)]).not.toContain(null);
    expect(looks.note(true)).not.toEqual(looks.note(false));
    expect(looks.caption('table')?.position).toBe('above');
    const facts = await describeDocSample(file);
    expect(facts.headings.map(({ numbering }) => numbering)).toEqual(['1', '1.1']);
    expect(facts.front.toc).toBe(true);
    // Of the text, not of the notes to the writer, which are smaller.
    expect(facts.body).toMatchObject({ style: 'Body Text', size_pt: 10.5 });
  });

  it('says of every chapter that is written what belongs in it', async () => {
    const word = await openWord(await builtinTemplateFile(root, language));
    const sources = chapterSources(word.chapters, builtinChapters(language));
    const written = word.chapters.filter((_, index) => sources[index].source === 'generated');
    expect(written.length).toBeGreaterThan(8);
    for (const chapter of written) expect(chapterText(word, chapter)).toMatch(/\(Guide for you/);
    expect(sources.filter(({ source }) => source === 'by_hand')).toHaveLength(1);
  });

  it('leaves out what is about the hardware', async () => {
    const titles = (await openWord(await builtinTemplateFile(root, language))).chapters.map(({ title }) => title);
    expect(titles.join('\n')).not.toMatch(/外观|铭牌|接线|安装|Appearance|Nameplate|Wiring|Installation/i);
  });

  it('knows its chapters without opening the file', async () => {
    const { chapters } = await openWord(await builtinTemplateFile(root, language));
    expect(builtinHeadings(language)).toEqual(chapters.map(({ id, level, title }) => ({ id, level, title })));
  });

  it('counts every group of steps from 1', async () => {
    const word = await openWord(await builtinTemplateFile(root, language));
    const groups = word.elements.flatMap((el, at) => {
      const list = (node: Element) => attr(descendants(node, 'numId')[0], 'val');
      const isStep = (node?: Element) => node && attr(descendants(node, 'pStyle')[0], 'val') === 'ListNumber';
      return isStep(el) && !isStep(word.elements[at - 1]) ? [list(el)] : [];
    });
    expect(groups.length).toBeGreaterThan(0);
    expect(new Set(groups).size).toBe(groups.length);
  });

  it('is only written again when it changed', async () => {
    const file = await builtinTemplateFile(root, language);
    const { mtimeMs } = await fs.stat(file);
    await builtinTemplateFile(root, language);
    expect((await fs.stat(file)).mtimeMs).toBe(mtimeMs);
    await fs.writeFile(file, 'edited');
    await builtinTemplateFile(root, language);
    expect((await openWord(file)).chapters.length).toBeGreaterThan(10);
  });
});

describe('the language of a manual', () => {
  const idIn = async (language: BuiltinLanguage, title: string) =>
    (await openWord(await builtinTemplateFile(root, language))).chapters.find((chapter) => chapter.title === title)!.id;
  /** A manual of the display alone, ordered in the workbench. */
  const order = async (language: BuiltinLanguage | undefined, standard: { language?: BuiltinLanguage }) => {
    const project = await makeProject(root, [], {
      template: (own) =>
        standard.language ? builtinTemplateFile(root, own ?? standard.language) : path.join(root, 'template.docx'),
      chapters: (own) => (standard.language ? builtinChapters(own ?? standard.language) : []),
      language: () => standard.language,
    });
    const { output } = planFor(root);
    const list = path.join(root, 'list.xlsx');
    project.service.order(root, { list, types: [], output, modules: ['显示'], review: false, language });
    project.service.setDriven(root, true);
    return project;
  };
  const start = async (project: Awaited<ReturnType<typeof order>>, chapter: string) => {
    const modules = [{ name: 'Display', from: ['显示'], tables: ['T1'], chapter }];
    const not_covered = [{ from: [], tables: ['T2'], why: 'belongs to the events' }];
    return project.call({ op: 'start', data: { modules, not_covered, cover: [] } });
  };

  it('is the one chosen for it, whatever is chosen for others later', async () => {
    const standard: { language: BuiltinLanguage } = { language: 'zh' };
    const project = await order('en', standard);
    expect((await project.call({ op: 'survey' })).text).toContain('Safety');
    expect((await start(project, await idIn('en', 'Display and keys'))).text).toMatch(/^Started/);
    expect((await project.service.view(root))!.language).toBe('en');
    // Another workbench writes in Chinese now; this one goes on, also through an update.
    standard.language = 'zh';
    expect((await project.call({ op: 'next', unit: 'check-1-1' })).error).toBeFalsy();
    const { output } = planFor(root);
    await project.service.update(root, { list: path.join(root, 'list.xlsx'), output, cover: [] });
    expect((await project.service.view(root))!.language).toBe('en');
  });

  it('is that of the document standards when none is chosen, and stays that', async () => {
    const standard: { language: BuiltinLanguage } = { language: 'zh' };
    const project = await order(undefined, standard);
    expect((await start(project, await idIn('zh', '显示与按键'))).text).toMatch(/^Started/);
    standard.language = 'en';
    expect((await project.call({ op: 'next', unit: 'check-1-1' })).error).toBeFalsy();
    expect((await project.service.view(root))!.language).toBe('zh');
  });

  it('is none for a template of the user', async () => {
    const project = await order(undefined, {});
    expect((await start(project, 'C2')).text).toMatch(/^Started/);
    expect((await project.service.view(root))!.language).toBeNull();
  });
});

describe('the chapters of the built-in template', () => {
  it('follow the user where they chose, and are not touched by those of another template', () => {
    const own = builtinChapters('zh');
    const other = { title: 'Relay', level: 1, nth: 0, source: 'generated' as const };
    expect(chaptersOfBuiltin('zh', [other])).toEqual(own);
    expect(chaptersOfBuiltin('zh', [other, own[1]])).toEqual(own);
    expect(chaptersOfBuiltin('zh', [own[1]])).toEqual([own[1]]);
    // Made when the template still had a chapter that is gone now.
    const gone = { title: '安装与接线', level: 1, nth: 0, source: 'by_hand' as const };
    expect(chaptersOfBuiltin('zh', [own[1], gone])).toEqual([own[1]]);
    expect(chaptersOfBuiltin('zh', [gone])).toEqual(own);
  });
});

describe('a manual from the built-in template', () => {
  const start = async (template: () => Promise<string>, cover: object[], language?: BuiltinLanguage) => {
    const project = await makeProject(root, builtinChapters('zh'), { template, language: () => language });
    const word = await openWord(await builtinTemplateFile(root, 'zh'));
    const idOf = (title: string) => word.chapters.find((chapter) => chapter.title === title)!.id;
    const plan = planFor(root);
    [plan.modules[0].chapter, plan.modules[1].chapter] = [idOf('显示与按键'), idOf('事件与告警')];
    const used = plan.modules.map(({ chapter }) => chapter);
    const sources = chapterSources(word.chapters, builtinChapters('zh'));
    const no_entries = sources
      .filter(({ id, source }) => source === 'generated' && !used.includes(id))
      .map(({ id }) => ({ chapter: id, why: '列表里没有' }));
    const reply = await project.call({ op: 'start', list: 'list.xlsx', data: { ...plan, cover, no_entries } });
    expect(reply.text).toMatch(/^Started/);
    await submitAll(project);
    return project;
  };
  const cover = [
    { from: '【产品名称】', to: 'DM-1 电能表' },
    { from: '【型号】', to: 'DM-1' },
  ];

  it('fills in the blanks, leaves out the guides and the chapters nothing is written for', async () => {
    const project = await start(() => builtinTemplateFile(root, 'zh'), cover);
    const markdown = `${FULL_DISPLAY_CHAPTER.markdown.replace(/\{\{figure:1\}\}\nFigure: .*\n/, '')}\n\n【产品名称】`;
    const tables = { list: { ...DISPLAY_CHAPTER.tables.list, like: undefined } };
    const saved = await project.call({
      op: 'submit',
      unit: 'write-1',
      data: { ...FULL_DISPLAY_CHAPTER, markdown, tables },
    });
    expect(saved.text).toContain('is saved');
    const picture = '{{new_figure:the event list}}\n图：事件列表';
    const events = {
      ...EVENTS_CHAPTER,
      markdown: `见第 {{ref:显示与按键}} 章。\n\n${EVENTS_CHAPTER.markdown}\n\n${picture}`,
    };
    await project.call({ op: 'submit', unit: 'write-2', data: events });
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('The check found nothing wrong');
    // One line for all chapters left out, and nothing that a reference did not find.
    expect(text.match(/列表里没有\)/g)).toHaveLength(1);
    expect(text).not.toContain('引用了手册里已经没有');
    // Those nobody gave are named for the user.
    expect(text).toMatch(/还是模板的.*【版本】.*【公司名称】/);
    // The day needs nobody.
    expect(text).not.toContain('【日期】');
    // The blank, not each line it stands in.
    expect(text.match(/【版本】/g)).toHaveLength(1);

    const out = await openWord(path.join(root, 'out', 'Demo.docx'));
    expect(out.chapters.filter(({ level }) => level === 1).map(({ title }) => title)).toEqual([
      '关于本手册',
      '安全须知',
      '产品概述',
      '显示与按键',
      '事件与告警',
      '故障处理',
      '维护与贮存',
    ]);
    const all = out.elements.map(textOf).join('\n');
    expect(all).toContain('本手册说明DM-1 电能表的功能');
    expect(all).not.toMatch(/【产品名称】|【型号】/);
    expect(all).toContain('见第 4 章。');
    // The template has no picture to copy the caption of; its own style for captions does.
    const caption = out.elements.findIndex((el) => /^图 1 事件列表$/.test(textOf(el)));
    expect(attr(descendants(out.elements[caption], 'pStyle')[0], 'val')).toBe('Caption');
    expect(textOf(out.elements[caption - 1])).toContain('the event list');
    // In the look of a text, not of the place for a picture below it.
    const todo = out.elements.filter((el) => textOf(el) === '【待人工填写】');
    expect(todo.map((el) => attr(descendants(el, 'pStyle')[0], 'val'))).toEqual(['BodyText']);
    // Only where a person still has to write.
    const guided = out.chapters.filter(({ start: from, end }) =>
      out.elements.slice(from, end).some((el) => isGuide(out, el))
    );
    expect(new Set(guided.map(({ title }) => title))).toEqual(new Set(['产品概述']));
  });

  it('is not mixed up with another template chosen in between', async () => {
    let template = () => builtinTemplateFile(root, 'zh');
    const project = await start(() => template(), cover);
    const other = path.join(root, 'other.docx');
    await writeTemplate(other);
    template = async () => other;
    expect(await project.call({ op: 'next' })).toMatchObject({
      error: true,
      text: expect.stringContaining('The template is another one'),
    });
    await expect(project.service.questions(root)).rejects.toThrow('manualRun.otherTemplate');
    template = () => builtinTemplateFile(root, 'zh');
    expect((await project.call({ op: 'next' })).error).toBeUndefined();
  });

  it('goes on where it was when a newer Woody has fewer chapters in the template', async () => {
    const project = await start(() => builtinTemplateFile(root, 'zh'), cover, 'zh');
    const file = path.join(root, '.woody', 'manual', 'run.json');
    const now: ManualRun = JSON.parse(await fs.readFile(file, 'utf8'));
    // As the version before left it, with a chapter between the others.
    const [first, second, ...others] = builtinHeadings('zh');
    const headings = [first, second, { level: 1, title: '安装与接线' }, ...others];
    const before = inChapters(
      now,
      headings.map((heading, at) => ({ ...heading, id: `C${at + 1}` }))
    );
    expect(before.plan.modules[0].chapter).not.toBe(now.plan.modules[0].chapter);
    before.chapters = { C3: 'delete', [before.plan.no_entries![0].chapter]: 'delete' };
    await fs.writeFile(file, JSON.stringify(before));

    await expect(project.service.questions(root)).resolves.toBeTruthy();
    expect((await project.call({ op: 'next' })).error).toBeUndefined();
    const after: ManualRun = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(after.plan).toEqual(now.plan);
    expect(after.chapters).toEqual({ [now.plan.no_entries![0].chapter]: 'delete' });
  });

  it('stays as it is when a chapter it writes is gone', async () => {
    await start(() => builtinTemplateFile(root, 'zh'), cover, 'zh');
    const run: ManualRun = JSON.parse(await fs.readFile(path.join(root, '.woody', 'manual', 'run.json'), 'utf8'));
    const without = builtinHeadings('zh').filter(({ title }) => title !== '事件与告警');
    expect(inChapters(run, without)).toBe(run);
  });
});
