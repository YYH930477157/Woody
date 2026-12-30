/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import type { ManualState } from '@/common/types/todo/manualRun';
import common from '@renderer/services/i18n/locales/zh-CN/common.json';
import settings from '@renderer/services/i18n/locales/zh-CN/settings.json';
import team from '@renderer/services/i18n/locales/zh-CN/team.json';
import { mergedTexts, OWN, resourcesOf } from '../../../packages/manual-app/src/locales';
import { piecesOf } from '../../../packages/manual-app/src/renderer/components/Rows';
import { paceOf, scenesOf, type Scene } from '../../../packages/manual-app/src/renderer/hooks/usePlayback';
import { actionOf, chatInFront, partInFront, phaseOf } from '../../../packages/manual-app/src/renderer/pages/Work/view';
import { percentOf } from '../../../packages/manual-app/src/shared/percent';
import type { Working } from '../../../packages/manual-app/src/shared/types';
import { chapterName, questionText } from '../../../packages/manual-app/src/shared/words';
import { detail, drive, paragraph, part, point } from './fixtures';

const state = (over: Partial<ManualState> = {}): ManualState => ({
  template: { builtin: 'zh' },
  run: { built: null } as ManualState['run'],
  drive: drive(),
  ...over,
});

describe('the progress in percent', () => {
  it('never goes back on the way of a chapter, also when the second reader finds something', () => {
    const points = [point('Q1', 'told'), point('Q2', 'none')];
    const way = [
      part('C7'),
      part('C7', { points: [points[0], point('Q2')] }),
      part('C7', { points, needs: 'write' }),
      part('C7', { points, needs: 'review' }),
      part('C7', { points, needs: 'write', remarks: ['unclear'] }),
      part('C7', { points, needs: 'nothing' }),
    ].map((step) => percentOf(state(), detail('1', step)));

    expect(way).toEqual(way.toSorted((a, b) => a - b));
    expect(new Set(way).size).toBe(way.length);
  });

  it('is 100 only when the file is there and nothing is being written', () => {
    const all = detail('1', part('C7', { needs: 'nothing' }));
    const run = { built: { file: 'a.docx' } } as unknown as ManualState['run'];

    expect(percentOf(state(), all)).toBeLessThan(100);
    expect(percentOf(state({ run, drive: drive() }), all)).toBeLessThan(100);
    expect(percentOf(state({ run, drive: null }), all)).toBe(100);
  });

  it('begins with the reading of the code, whatever there is of a manual before', () => {
    const step = { kind: 'read' as const, title: '', position: 1, total: 1, part: '', points: [] };
    const overview = (done: number) =>
      ({ described: 900, total: 1500, reading: { done, total: 10 } }) as ManualState['overview'];
    const before = detail('1', part('C7', { needs: 'nothing' }));
    const at = (done: number) => percentOf(state({ drive: drive({ step }), overview: overview(done) }), before);

    expect([at(0), at(5), at(10)]).toEqual([1, 3, 5]);
    const plan = { ...step, kind: 'plan' as const };
    expect(percentOf(state({ drive: drive({ step: plan }), overview: overview(10) }), before)).toBe(5);
  });

  it('is none without a manual', () => {
    expect(percentOf(null, null)).toBe(0);
    expect(percentOf(state(), null)).toBe(1);
  });
});

describe('what the page plays', () => {
  it('shows new answers, then the new text, chapter by chapter', () => {
    const before = detail('1', part('C7'), part('C8'));
    const after = detail(
      '2',
      part('C7', { points: [point('Q1', 'told'), point('Q2')], blocks: [paragraph('a')] }),
      part('C8', { points: [point('Q1', 'none'), point('Q2')] })
    );

    expect(scenesOf(before, after)).toEqual([
      { kind: 'answer', part: 'C7', point: 'Q1' },
      { kind: 'block', part: 'C7', index: 0 },
      { kind: 'answer', part: 'C8', point: 'Q1' },
    ]);
  });

  it('shows only what is new in a corrected chapter', () => {
    const at = (...texts: string[]) => detail('1', part('C7', { needs: 'review', blocks: texts.map(paragraph) }));

    expect(scenesOf(at('a', 'b'), at('a', 'c'))).toEqual([{ kind: 'block', part: 'C7', index: 1 }]);
  });

  it('ticks a chapter off only after the second reader agreed', () => {
    const at = (needs: 'write' | 'review' | 'nothing') =>
      detail(needs, part('C7', { needs, blocks: [paragraph('a')] }));

    expect(scenesOf(at('review'), at('nothing'))).toEqual([{ kind: 'tick', part: 'C7', index: 0 }]);
    expect(scenesOf(at('write'), at('nothing'))).toEqual([]);
  });

  it('goes faster when much is waiting', () => {
    const scene = { kind: 'answer', part: 'C7', point: 'Q1' } as const;

    expect(paceOf(scene, 40)).toBeLessThan(paceOf(scene, 3));
  });
});

describe('the line about what is going on', () => {
  const t = ((key: string, values: object) => `${key} ${JSON.stringify(values)}`) as unknown as TFunction;
  const answered = part('C7', { points: [point('Q1', 'told'), point('Q2', 'unclear')] });
  const about = (id: string) => ({ kind: 'answer', part: 'C7', point: id }) as const;

  it('names the place of an answer, but not for a question the code leaves open', () => {
    const line = (id: string) => actionOf(t, { scene: about(id), doing: null, part: answered, phase: 'check' });

    expect(line('Q1')).toBe('manualApp.scene.place {"file":"src/a.c","line":7,"question":"Q1 问题"}');
    expect(line('Q2')).toBe('manualApp.scene.unclear {"question":"Q2 问题"}');
  });

  it('does not say that a finished chapter is still being read', () => {
    const doing = { kind: 'review', values: { title: 'x' }, code: null } as const;
    const line = (needs: 'review' | 'nothing') =>
      actionOf(t, { scene: null, doing, part: part('C7', { needs }), phase: 'review' });

    expect(line('review')).toContain('manualApp.doing.review');
    expect(line('nothing')).toContain('manualApp.scene.tick');
  });

  it('names what belongs to no chapter as the work calls it', () => {
    const line = actionOf(t, { scene: null, doing: null, part: null, phase: 'check', name: '清单以外的功能' });

    expect(line).toBe('manualApp.phase.check {"title":"清单以外的功能"}');
  });

  it('is about what is played, before what is done', () => {
    const both = detail('1', part('C7'), part('C8'));

    expect(partInFront(both, { ...about('Q1'), part: 'C8' }, null)?.id).toBe('C8');
    expect(phaseOf(about('Q1'), drive({ step: { kind: 'write', title: '', position: 1, total: 1 } }), null)).toBe(
      'check'
    );
    expect(partInFront(detail('1'), null, null)).toBeNull();
  });

  it('keeps to one chat while several work, unless the user or what is played wants another', () => {
    const chat = (id: number, about: string): Working => ({
      id,
      part: about,
      title: '',
      points: [],
      doing: { kind: 'think', values: {}, code: null },
    });
    const working = [chat(1, 'C7'), chat(2, 'C8')];
    const front = (scene: Scene | null, chosen: number | null = null, before: number | null = null) =>
      chatInFront(working, scene, { chosen, before })?.id;
    expect(front(null)).toBe(1);
    expect(front(null, null, 2)).toBe(2);
    expect(front(null, 1, 2)).toBe(1);
    expect(front({ ...about('Q1'), part: 'C8' }, 1)).toBe(2);
    // The answers of a chapter are still played when its chat is at another one.
    expect(front({ ...about('Q1'), part: 'C9' }, 1, 2)).toBeUndefined();
    expect(front(null, 8, 9)).toBe(1);
  });
});

describe('words for the window', () => {
  it.each([
    ['7 计量功能', '计量功能'],
    ['16.1 Care', 'Care'],
    ['3G network', '3G network'],
  ])('%s is called %s', (label, name) => {
    expect(chapterName(label)).toBe(name);
  });

  it.each([
    ['有哪些瞬时量（表格）\n更多', '有哪些瞬时量'],
    ['Which units (as a table)', 'Which units'],
    ['每种显示模式（如轮显）', '每种显示模式（如轮显）'],
  ])('%j is asked as %s', (text, question) => {
    expect(questionText(text)).toBe(question);
  });

  it('shows lines of cells as a table, and a single one as text', () => {
    expect(piecesOf('前面\n名称 | 单位\n电压 | V\n后面\n更后')).toEqual([
      '前面',
      [
        ['名称', '单位'],
        ['电压', 'V'],
      ],
      '后面\n更后',
    ]);
    expect(piecesOf('短按 | 长按')).toEqual(['短按 | 长按']);
  });
});

describe('the texts', () => {
  type Texts = { [key: string]: string | Texts };
  const keysOf = (texts: Texts, at = ''): string[] =>
    Object.entries(texts).flatMap(([key, value]) =>
      typeof value === 'string' ? [`${at}${key}`] : keysOf(value, `${at}${key}.`)
    );
  const valueOf = (texts: Texts, key: string): unknown =>
    key.split('.').reduce<unknown>((at, name) => (at as Texts | undefined)?.[name], texts);

  it('are the same in both languages, with the same blanks', () => {
    const [zh, en] = [OWN['zh-CN'], OWN['en-US']] as Texts[];
    expect(keysOf(zh).toSorted()).toEqual(keysOf(en).toSorted());

    const blanks = (text: unknown) => (String(text).match(/\{\{\w+\}\}/g) ?? []).toSorted();
    const other = keysOf(zh).filter((key) => blanks(valueOf(zh, key)).join() !== blanks(valueOf(en, key)).join());
    expect(other).toEqual([]);
  });

  it('take the place of texts Woody really has', () => {
    const woody = { common, settings, team } as Texts;
    const missing = keysOf(OWN['zh-CN'].instead as Texts).filter((key) => typeof valueOf(woody, key) !== 'string');

    expect(missing).toEqual([]);
    expect(mergedTexts({ a: { b: '1', c: '2' } }, { a: { b: '3' } })).toEqual({ a: { b: '3', c: '2' } });
  });

  it('know why the model service refused', () => {
    expect(valueOf(resourcesOf('zh-CN'), 'conversation.agentError.codes.USER_LLM_PROVIDER_AUTH_FAILED.body')).toMatch(
      /API Key/
    );
  });
});
