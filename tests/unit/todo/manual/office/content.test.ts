/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  formProblems,
  inlineRuns,
  parseChapter,
  plainText,
  refsIn,
  type Content,
} from '@process/services/memory/manual/office/text/content';

type Item = Extract<Content, { kind: 'item' }>;
const itemsOf = (markdown: string) =>
  parseChapter(markdown)
    .filter((part): part is Item => part.kind === 'item')
    .map((item) => [item.ordered ? 'step' : 'point', item.level, item.list, plainText(item)]);
const problemsOf = (markdown: string) => formProblems(markdown, parseChapter(markdown)).join('\n');

describe('lists in a chapter', () => {
  it('keeps steps, points and their levels', () => {
    const list = ['1. Press the key.', '   - The light comes on.', '     - It is white.', '2. Hold it.'].join('\n');
    expect(itemsOf(list)).toEqual([
      ['step', 0, 1, 'Press the key.'],
      ['point', 1, 0, 'The light comes on.'],
      ['point', 2, 0, 'It is white.'],
      ['step', 0, 1, 'Hold it.'],
    ]);
  });

  it('makes steps below a step a level of the same list', () => {
    const list = ['1. Open.', '   1. Turn.', '   2. Pull.', '2. Close.', '   1. Push.'].join('\n');
    expect(itemsOf(list).map(([, level, id]) => [level, id])).toEqual([
      [0, 1],
      [1, 1],
      [1, 1],
      [0, 1],
      [1, 1],
    ]);
  });

  it('starts a new list after a heading or a text, and goes on after a note', () => {
    const list = ['1. A', '2. B', '', '> **Note:** wait.', '', '3. C', '', 'Then:', '', '1. D', '## E', '1. F'].join(
      '\n'
    );
    expect(itemsOf(list).map(([, , id, text]) => [text, id])).toEqual([
      ['A', 1],
      ['B', 1],
      ['C', 1],
      ['D', 2],
      ['F', 3],
    ]);
  });

  it('takes the signs Chinese texts use for steps, and no value for one', () => {
    expect(itemsOf('1、按键\n2、松开').map(([kind, , , text]) => [kind, text])).toEqual([
      ['step', '按键'],
      ['step', '松开'],
    ]);
    expect(parseChapter('3.5 kW is the limit.').map(({ kind }) => kind)).toEqual(['para']);
  });

  it('joins the lines of a point that goes on, without a space in Chinese', () => {
    expect(itemsOf('- 第一行\n  第二行').map((item) => item[3])).toEqual(['第一行第二行']);
    expect(itemsOf('- one\n  two').map((item) => item[3])).toEqual(['one two']);
  });
});

describe('notes and marks in a chapter', () => {
  it.each([
    ['> **Note:** Wait.', false],
    ['> **警告：**有电。', true],
    ['> [!WARNING] Live parts.', true],
    ['**注意：** 等待。', false],
  ])('reads %s as a note', (markdown, urgent) => {
    expect(parseChapter(markdown)).toMatchObject([{ kind: 'note', urgent }]);
  });

  it('is an ordinary paragraph when the bold words are no label', () => {
    expect(parseChapter('**Display list** shows all values.')).toMatchObject([{ kind: 'para' }]);
  });

  it('keeps bold, italic and references, and leaves other stars alone', () => {
    expect(inlineRuns('a **b** *c* {{ref:Display list}} 2 * 3 * 4')).toEqual([
      { text: 'a ', bold: false },
      { text: 'b', bold: true },
      { text: ' ', bold: false },
      { text: 'c', bold: false, italic: true },
      { text: ' ', bold: false },
      { text: '', bold: false, ref: 'Display list' },
      { text: ' 2 * 3 * 4', bold: false },
    ]);
    expect(refsIn(parseChapter('See {{ref:A}}.\n\n- and {{ref: A }} and {{ref:B}}'))).toEqual(['A', 'B']);
  });

  it('keeps a place for a picture with its caption', () => {
    expect(parseChapter('{{new_figure:the keys}}\nFigure: Keys')).toEqual([
      { kind: 'new_figure', shows: 'the keys', caption: 'Keys' },
    ]);
  });
});

describe('what a chapter must not have', () => {
  it.each([
    ['```\nMain > Clock\n```', 'a code block'],
    ['![keys](keys.png)', 'a picture as'],
    ['See [Details](#list).', 'a link'],
    ['a<b>b</b>', 'HTML tags'],
    ['**open', '"**" without its other half'],
    ['See Table 5.', 'typed numbers of tables, figures or chapters (Table 5)'],
    ['详见第 2.3 节。', '第 2.3 节'],
    ['如图 3 所示', '图 3'],
    ['等待 5 分钟（300 秒）。', 'values in two units (5 分钟（300 秒)'],
  ])('refuses %s', (markdown, problem) => {
    expect(problemsOf(markdown)).toContain(problem);
  });

  it.each([
    '电表 1 和电表 2 并联。',
    'It meets section 7.3 of IEC 62053-21.',
    'Cells may hold<br>a break.',
    'The value is < 5 V and > 3 V.',
    'See {{ref:Display list}}.',
  ])('takes %s', (markdown) => {
    expect(problemsOf(markdown)).toBe('');
  });
});
