/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { describedIn, documentText } from '@process/services/memory/manual/checks/overview/document';

const FILES = ['src/app/display.c', 'inc/display.h', 'src/app/billing.c', 'src/base/rtc.c', 'src/main.c'];
const said = (document: string, files = FILES): Record<string, string> =>
  Object.fromEntries(
    describedIn(document, files).entries.flatMap(({ files: names, text }) => names.map((n) => [n, text]))
  );

describe('the document on what every file is for', () => {
  it('says the same when it is read as when it was written', () => {
    const words = { title: '软件架构', origin: '自动写的', folder: (n: number) => `（${n} 个文件）`, separator: '、' };
    const text = documentText(words, '电能表的软件，分两层。', { 'src/app/': '应用层' }, [
      { id: 'src/app/billing.c', files: ['src/app/billing.c'], text: '负责结算，结果交给 display.c 显示。' },
      { id: 'src/app/display.c', files: ['src/app/display.c', 'inc/display.h'], text: '负责轮显和按键翻屏。' },
      { id: 'src/base/', files: ['src/base/rtc.c'], text: '芯片驱动。' },
    ]);
    expect(text).toContain('- `display.c`、`inc/display.h`: 负责轮显和按键翻屏。');
    expect(describedIn(text, FILES).about).toBe('电能表的软件，分两层。');
    expect(said(text)).toEqual({
      'src/app/billing.c': '负责结算，结果交给 display.c 显示。',
      'src/app/display.c': '负责轮显和按键翻屏。',
      'inc/display.h': '负责轮显和按键翻屏。',
      'src/base/rtc.c': '芯片驱动。',
    });
  });

  it.each([
    ['a table', '| 文件 | 说明 |\n| --- | --- |\n| display.c | 轮显和翻屏 |\n| billing.c | 月结算 |'],
    ['a table with the module first', '| 显示 | `src/app/display.c` | 轮显和翻屏 |\n| 结算 | `billing.c` | 月结算 |'],
    ['headings', '### display.c\n\n轮显和翻屏\n\n### billing.c\n月结算'],
    ['a tree', 'src\n├── app\n│   ├── display.c   # 轮显和翻屏\n│   └── billing.c   # 月结算'],
    ['titles', '1. 显示（display.c）：轮显和翻屏\n2. 结算（billing.c）：月结算'],
    ['paths of Windows', '* src\\app\\display.c - 轮显和翻屏\n* src\\app\\billing.c - 月结算'],
  ])('is understood as %s', (_, document) => {
    const texts = said(document);
    expect(texts['src/app/display.c']).toContain('轮显和翻屏');
    expect(texts['src/app/billing.c']).toContain('月结算');
  });

  it('takes a file for what a line is about only when the line begins with it', () => {
    const texts = said(
      '- `main.c`：上电后先调用 display.c 和 rtc.c 的初始化\n- 这一段很长，讲的是整个系统启动的先后顺序，也提到 billing.c'
    );
    expect(texts).toEqual({ 'src/main.c': '上电后先调用 display.c 和 rtc.c 的初始化' });
  });

  it('puts what is said about a folder down to its files, unless they have words of their own', () => {
    const texts = said('- `src/app/`：应用层\n- `display.c`：轮显和翻屏');
    expect(texts).toMatchObject({ 'src/app/display.c': '轮显和翻屏', 'src/app/billing.c': '应用层' });
  });

  it('does not guess which of many files of one name is meant', () => {
    const many = ['a', 'b', 'c', 'd'].map((folder) => `${folder}/port.c`);
    expect(said('- port.c：移植层', many)).toEqual({});
    expect(said('## `b/`\n\n- port.c：移植层', many)).toEqual({ 'b/port.c': '移植层' });
  });

  it('gets past a line without an end', () => {
    const begun = performance.now();
    expect(said(`${'iVBORw0KGgo/'.repeat(100_000)}\n- display.c：轮显`)).toMatchObject({ 'src/app/display.c': '轮显' });
    expect(performance.now() - begun).toBeLessThan(1000);
  });

  it('knows nothing by file from a text that names none', () => {
    const { about, entries } = describedIn('# 架构\n\n显示模块负责轮显，结算模块每月冻结一次。', FILES);
    expect(entries).toEqual([]);
    expect(about).toContain('显示模块负责轮显');
  });
});
