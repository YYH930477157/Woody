/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { ModuleGuideView } from '@/common/types/todo/docStandards';
import {
  builtinGuides,
  guidesFor,
  guidesText,
  matchGuides,
  planGuides,
  readGuide,
} from '@process/services/memory/manual/checks/guides';
import { builtinChapters } from '@process/services/memory/manual/office/builtin';
import type { Chapter } from '@process/services/memory/manual/office/template';

const own = (over: Partial<ModuleGuideView> = {}): ModuleGuideView => ({
  id: 'own-1',
  name: 'Valve',
  words: ['valve'],
  text: 'For each valve:\n- What it closes\nWhat happens without power',
  origin: 'own',
  ...over,
});
const chapter = (id: string, title: string, start = 1, end = 9): Chapter =>
  ({ id, title, level: 1, start, end }) as Chapter;
const module = (id: string, name = 'M') => ({ name, from: [name], tables: [], chapter: id });
const names = (title: string, ...from: string[]) => matchGuides(guidesFor('zh'), title, from).map(({ id }) => id);

describe('the lines of a checklist', () => {
  it('are asked of each thing a heading such as "每条负荷曲线：" names', () => {
    const lines = readGuide('每条负荷曲线：\n- 捕获对象\n- 曲线空间\n\n掉电时怎样处理');
    expect(lines).toMatchObject([
      { text: '每条负荷曲线', names: true },
      { text: '捕获对象', under: { text: '每条负荷曲线' } },
      { text: '曲线空间', under: { text: '每条负荷曲线' } },
      { text: '掉电时怎样处理' },
    ]);
    expect(lines[3].under).toBeUndefined();
  });

  it('take the words of any other heading along', () => {
    expect(readGuide('屏幕：\r\n- 背光\r\n- 图标')).toEqual([{ text: '屏幕：背光' }, { text: '屏幕：图标' }]);
  });

  it('are plain lines when nothing stands below the heading', () => {
    expect(readGuide('每个按键：\n背光多久')).toEqual([{ text: '每个按键' }, { text: '背光多久' }]);
    expect(readGuide(' \n\n- ')).toEqual([]);
  });

  it('are the same in both languages Woody brings along', () => {
    const shape = (text: string) =>
      readGuide(text).map(({ names: isGroup, under }) => [Boolean(isGroup), Boolean(under)]);
    const [zh, en] = [builtinGuides('zh'), builtinGuides('en')];
    expect(en.map(({ id, text }) => [id, shape(text)])).toEqual(zh.map(({ id, text }) => [id, shape(text)]));
  });
});

describe('the checklists for a chapter', () => {
  it('are found by its title first, then by the names of its module', () => {
    expect(names('负荷曲线', '显示')).toEqual(['profile']);
    expect(names('事件与告警')).toEqual(['event', 'alarm']);
    expect(names('第 5 章', '显示')).toEqual(['display']);
    expect(names('Load profile')).toEqual(['profile']);
  });

  it('are not found by a part of another word', () => {
    expect(names('Prevention of accidents')).toEqual([]);
    expect(names('Clockwise rotation', '安全')).toEqual(['clock']);
    expect(names('安装与接线')).toEqual([]);
  });

  it.each(['zh', 'en'] as const)('cover the chapters the built-in template has about functions (%s)', (language) => {
    const written = builtinChapters(language).filter(({ level, source }) => level === 1 && source === 'generated');
    const without = written.filter(({ title }) => matchGuides(guidesFor(language), title, []).length === 0);
    expect(written.length).toBeGreaterThan(8);
    // Other functions, and the list of data objects at the end.
    expect(without).toHaveLength(2);
  });

  it('are those of the user where they changed one, and none where they emptied it', () => {
    const changed = { ...own(), id: 'display', name: '显示', words: ['显示'], text: '' };
    const guides = guidesFor('zh', [changed, own()]);
    expect(guides.find(({ id }) => id === 'display')).toMatchObject({ origin: 'changed', text: '' });
    expect(guides.at(-1)).toMatchObject({ id: 'own-1', origin: 'own' });
    expect(matchGuides(guides, '显示', [])).toEqual([]);
    expect(guidesText(guides)).toContain('## Valve (valve)\n\nFor each valve:');
    expect(guidesText(guides)).not.toContain('## 显示 ');
  });

  it('count as built in again when they say the same', () => {
    const [first] = builtinGuides('zh');
    expect(guidesFor('zh', [{ ...first, words: [...first.words] }])[0].origin).toBe('builtin');
  });
});

describe('the questions of a manual', () => {
  const chapters = [chapter('C1', 'Valves'), chapter('C2', 'Pump valve', 9, 20), chapter('C3', 'Parts', 12, 15)];

  it('are numbered on from chapter to chapter, and points name the line above them', () => {
    const guides = planGuides([own()], [module('C1'), module('C2')], chapters);
    expect(guides.C1.questions).toEqual([
      { id: 'Q1', text: 'For each valve', names: true },
      { id: 'Q2', text: 'What it closes', each: 'Q1' },
      { id: 'Q3', text: 'What happens without power' },
    ]);
    expect(guides.C2.questions.map(({ id }) => id)).toEqual(['Q4', 'Q5', 'Q6']);
  });

  it('keep the order of a template with sections of its own, unless the user wrote the list', () => {
    const builtin = own({ origin: 'builtin' });
    expect(planGuides([builtin], [module('C1'), module('C2')], chapters)).toMatchObject({
      C1: { ordered: true },
      C2: { ordered: false },
    });
    expect(planGuides([own()], [module('C2')], chapters).C2.ordered).toBe(true);
  });

  it('keep their numbers when a line is added, and never use one twice', () => {
    const before = planGuides([own()], [module('C1'), module('C2')], chapters);
    const more = own({ text: `How many there are\n${own().text}` });
    const after = planGuides([more], [module('C1')], chapters, before);
    expect(after.C1.questions.map(({ id, text }) => [id, text])).toEqual([
      ['Q7', 'How many there are'],
      ['Q1', 'For each valve'],
      ['Q2', 'What it closes'],
      ['Q3', 'What happens without power'],
    ]);
  });

  it('stay as they were for a built-in list that a newer Woody words differently', () => {
    const builtin = own({ origin: 'builtin' });
    const before = planGuides([builtin], [module('C1')], chapters);
    const after = planGuides([{ ...builtin, text: 'Something else' }], [module('C1')], chapters, before);
    expect(after).toEqual(before);
  });

  it('are none for chapters without a checklist', () => {
    expect(planGuides([own()], [module('C3'), module('C9')], chapters)).toEqual({});
  });
});
