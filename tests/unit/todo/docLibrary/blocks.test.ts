/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  CHUNK_MAX,
  TABLE_ROWS_MAX,
  chunkBlocks,
  passageText,
  sectionCount,
  toMarkdown,
  type Block,
} from '@process/services/memory/docLibrary/blocks';

const para = (text: string, page?: number): Block => ({ kind: 'para', text, page });
const heading = (level: number, text: string): Block => ({ kind: 'heading', level, text });

describe('document passages', () => {
  it('starts a new passage at each heading and keeps the chapter path', () => {
    const chunks = chunkBlocks([
      heading(1, '5 数据冻结'),
      para('日冻结在每天零点保存电量。'),
      heading(2, '5.2 月冻结'),
      para('月冻结在每月1日零点保存电量。'),
      heading(1, '6 事件'),
      para('过压事件记录起止时间。'),
    ]);
    expect(chunks.map((chunk) => chunk.section)).toEqual([['5 数据冻结'], ['5 数据冻结', '5.2 月冻结'], ['6 事件']]);
  });

  it('cuts a long chapter into passages no longer than the maximum, overlapping at sentence ends', () => {
    const sentence = '电表在每个结算日零点把当前正反向有功电量写入冻结区。';
    const chunks = chunkBlocks([heading(1, '结算'), ...Array.from({ length: 60 }, () => para(sentence))]);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((chunk) => chunk.text.length <= CHUNK_MAX + sentence.length)).toBe(true);
    // The next passage starts with the end of the previous one.
    expect(chunks[1].text.startsWith(sentence)).toBe(true);
  });

  it('splits a single paragraph longer than the maximum instead of keeping it whole', () => {
    const chunks = chunkBlocks([para('冻'.repeat(CHUNK_MAX * 3))]);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...chunks.map((chunk) => chunk.text.length))).toBeLessThanOrEqual(CHUNK_MAX + 130);
  });

  it('cuts a long table by rows and repeats the header in every passage', () => {
    const rows = [
      ['OBIS', '名称'],
      ...Array.from({ length: 45 }, (_, index) => [`1.0.${index}.8.0.255`, `电量${index}`]),
    ];
    const chunks = chunkBlocks([heading(1, '对象表'), { kind: 'table', rows }]);
    expect(chunks).toHaveLength(Math.ceil(45 / TABLE_ROWS_MAX));
    expect(chunks.every((chunk) => chunk.text.includes('| OBIS | 名称 |'))).toBe(true);
  });

  it('keeps a short caption with the table that follows it', () => {
    const chunks = chunkBlocks([
      para('表3 冻结对象'),
      {
        kind: 'table',
        rows: [
          ['对象', '周期'],
          ['日冻结', '1天'],
        ],
      },
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text.startsWith('表3 冻结对象\n| 对象 | 周期 |')).toBe(true);
  });

  it('gives nothing for a document without text', () => {
    expect(chunkBlocks([heading(1, '空章节'), para('   ')])).toEqual([]);
  });

  it('remembers the page a passage starts on', () => {
    const chunks = chunkBlocks([heading(1, '附录'), para('第一页的文字。', 3), para('第二页的文字。', 4)]);
    expect(chunks[0].page).toBe(3);
  });

  it('updates the page number on later passages of a multi-page chapter', () => {
    const longPara = '电表在每个结算日零点把当前正反向有功电量写入冻结区并保存历史记录。'.repeat(20);
    const chunks = chunkBlocks([heading(1, '5 冻结'), para(longPara, 2), para(longPara, 5), para(longPara, 9)]);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks[0].page).toBe(2);
    expect(chunks.some((chunk) => chunk.page === 5)).toBe(true);
    expect(chunks.at(-1)?.page).toBe(9);
  });
});

describe('full text and passage text', () => {
  it('writes headings, page marks and tables as Markdown', () => {
    const markdown = toMarkdown('需求规格', [
      { kind: 'heading', level: 1, text: '1 范围', page: 1 },
      { kind: 'table', rows: [['a|b', 'c'], ['1']], page: 2 },
    ]);
    expect(markdown).toBe(
      '# 需求规格\n\n<!-- page 1 -->\n\n## 1 范围\n\n<!-- page 2 -->\n\n| a\\|b | c |\n| --- | --- |\n| 1 |  |\n'
    );
  });

  it('puts the document and chapter in front of the passage that is searched', () => {
    expect(passageText('规格书', { section: ['5 冻结', '5.1 日冻结'], text: '零点冻结' })).toBe(
      '规格书 > 5 冻结 > 5.1 日冻结\n零点冻结'
    );
    expect(sectionCount([heading(1, 'a'), para('b'), heading(2, 'c')])).toBe(2);
  });
});
