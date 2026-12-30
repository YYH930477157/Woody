/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCodeOverview, OVERVIEW_FILE, piecesOf } from '@process/services/memory/manual/checks/overview';
import { codeItems, type CodeItem } from '@process/services/memory/manual/checks/overview/digest';
import { filesText, softwareText } from '@process/services/memory/manual/checks/overview/texts';

const words = { title: '软件架构', origin: '自动写的', folder: (n: number) => `（${n} 个文件）`, separator: '、' };
const NO_BUILD = { label: null, inputs: null };
const picking = (taken: string[] = [], unit: string | null = null) => ({ taken, unit, group: null });
const fileName = (index: number) => `src/part${String(index).padStart(2, '0')}.c`;

let root = '';
const put = (file: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8');
const overviewFor = (chats = 3) => createCodeOverview({ language: () => 'zh', words: () => words, chats: () => chats });
type Overview = ReturnType<typeof overviewFor>;

/** Reads everything as chats would, one after another; answers what each was given. */
async function readAll(overview: Overview, textFor = (file: string) => `负责 ${file} 的事`): Promise<string[]> {
  const given: string[] = [];
  for (;;) {
    const step = overview.step(root, picking());
    if (!step || step === 'wait') return given;
    // oxlint-disable-next-line no-await-in-loop -- one after another
    given.push((await overview.next(root, step.unit)) ?? '');
    const files = step.points.map((file) => ({ path: file, text: textFor(file) }));
    // oxlint-disable-next-line no-await-in-loop -- one after another
    const problems = await overview.submit(root, step.unit, { files, about: '一个电能表的软件', folders: [] });
    expect(problems).toEqual([]);
  }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'overview-'));
  put(
    'src/display.c',
    '/* Copyright X */\n/** @brief 显示轮显和翻屏 */\nstatic int step;\n/* 前进一屏 */\nvoid display_next(void) { step++; }\n'
  );
  put('inc/display.h', 'void display_next(void);\n');
  put('src/billing.c', 'void billing_close(void) { }\n');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('what a program takes from the files', () => {
  it('is what they say about themselves and what they have, a header with its source', async () => {
    const items = await codeItems(root, NO_BUILD);
    expect(items.map(({ files }) => files)).toEqual([['src/billing.c'], ['src/display.c', 'inc/display.h']]);
    expect(items[1].digest).toContain('says: 显示轮显和翻屏');
    expect(items[1].digest).toContain('display_next (前进一屏)');
    expect(items[1].digest).not.toContain('Copyright');
  });

  it('tells a library as one folder, but not a small folder of drivers', async () => {
    for (let index = 0; index < 12; index++) put(`thirdparty/tls/t${index}.c`, 'int t;\n');
    put('drivers/rtc.c', 'int rtc;\n');
    const ids = (await codeItems(root, NO_BUILD)).map(({ id }) => id);
    expect(ids).toContain('thirdparty/');
    expect(ids).toContain('drivers/rtc.c');
    expect(ids).toHaveLength(4);
  });

  it('tells the largest folders as one when there are too many files to go through', async () => {
    for (let index = 0; index < 401; index++) put(`gen/g${index}.c`, `int g${index};\n`);
    const items = await codeItems(root, NO_BUILD);
    expect(items.map(({ id }) => id)).toEqual(['gen/', 'src/billing.c', 'src/display.c']);
    expect(items[0].files).toHaveLength(401);
    expect(items[0].digest.length).toBeLessThan(700);
  });

  it('is cut so that every chat has a piece worth its while', () => {
    const items = (count: number): CodeItem[] =>
      Array.from({ length: count }, (_, index) => ({ id: fileName(index), files: [], digest: 'x', mark: '' }));
    expect(piecesOf(items(8), 3).map(({ length }) => length)).toEqual([8]);
    expect(piecesOf(items(33), 3).map(({ length }) => length)).toEqual([11, 11, 11]);
    expect(piecesOf(items(33), 1).map(({ length }) => length)).toEqual([17, 16]);
    expect(piecesOf(items(100), 3).every(({ length }) => length <= 30)).toBe(true);
  });
});

describe('reading the code through', () => {
  it('ends in a document that says what every file is for', async () => {
    const overview = overviewFor();
    expect(await overview.view(root)).toBeNull();
    await overview.begin(root, NO_BUILD);
    expect(await overview.view(root)).toMatchObject({
      source: 'generated',
      described: 0,
      total: 3,
      reading: { done: 0, total: 2 },
    });
    await readAll(overview);
    expect(await overview.view(root)).toMatchObject({ source: 'generated', described: 3, total: 3, reading: null });
    expect(read(OVERVIEW_FILE)).toContain('- `display.c`、`inc/display.h`: 负责 src/display.c 的事');
    expect(read(OVERVIEW_FILE)).toContain('一个电能表的软件');
  });

  it('names a piece after the folder most of its files are in', async () => {
    for (const name of ['adjust', 'button', 'screen']) put(`src/app/${name}.c`, `int ${name};\n`);
    const overview = overviewFor();
    await overview.begin(root, NO_BUILD);
    expect(overview.step(root, picking())).toMatchObject({ title: 'src/app', left: 5 });
  });

  it('sums up only when all files are known, and lets others wait for that', async () => {
    for (let index = 0; index < 22; index++) put(fileName(index), `int part${index};\n`);
    const overview = overviewFor(2);
    await overview.begin(root, NO_BUILD);
    expect(overview.step(root, picking(['read-1']))).toMatchObject({ unit: 'read-2', total: 3 });
    expect(overview.step(root, picking(['read-1', 'read-2']))).toBe('wait');
    const given = await readAll(overview);
    expect(given).toHaveLength(3);
    expect(given[2]).toContain('src/billing.c: 负责 src/billing.c 的事');
  });

  it('keeps what fits and names what is missing', async () => {
    const overview = overviewFor();
    await overview.begin(root, NO_BUILD);
    const files = [
      { path: 'inc\\display.h', text: '负责显示' },
      { path: 'src/none.c', text: '没有这个文件' },
      { path: 'src/billing.c', text: '长'.repeat(500) },
    ];
    const problems = (await overview.submit(root, 'read-1', { files, about: '电能表' })).join('\n');
    expect(problems).toMatch(/src\/none\.c is none of the files/);
    expect(problems).toMatch(/one or two sentences, not 500/);
    expect(problems).toMatch(/Not told yet: src\/billing\.c$/m);
    expect(await overview.submit(root, 'read-1', { files: [{ path: 'src/billing.c', text: '负责结算' }] })).toEqual([]);
    expect(overview.step(root, picking())).toBeNull();
  });

  it('only reads files again that are for something else now', async () => {
    await (async () => {
      const first = overviewFor();
      await first.begin(root, NO_BUILD);
      await readAll(first);
    })();
    const overview = overviewFor();
    // Another line inside of a function changes nothing about what the file is for.
    put('src/billing.c', 'void billing_close(void) { int x = 1; }\n');
    await overview.begin(root, NO_BUILD);
    expect(overview.step(root, picking())).toBeNull();

    for (let index = 0; index < 4; index++) put(fileName(index), 'int a;\n');
    await overview.begin(root, NO_BUILD);
    await readAll(overview);
    put('src/display.c', 'void display_next(void) { }\nvoid display_alarm(void) { }\n');
    fs.rmSync(path.join(root, 'src/billing.c'));
    await overview.begin(root, NO_BUILD);
    expect(overview.step(root, picking())).toMatchObject({ points: ['src/display.c'], total: 1 });
    expect(await readAll(overview, () => '显示和告警')).toEqual([
      expect.stringContaining('[before it changed: 负责 src/display.c 的事]'),
    ]);
    expect(read(OVERVIEW_FILE)).toContain('显示和告警');
    expect(read(OVERVIEW_FILE)).not.toContain('billing');
  });

  it('goes on without a piece that nobody can do, and keeps what is known of it', async () => {
    const overview = overviewFor();
    await overview.begin(root, NO_BUILD);
    await overview.submit(root, 'read-1', { files: [{ path: 'src/billing.c', text: '负责结算' }] });
    overview.skip(root, 'read-1');
    expect(overview.step(root, picking())).toBeNull();
    expect(await overview.view(root)).toMatchObject({ described: 1, total: 3, reading: null });
    // The next manual reads what is left.
    await overview.begin(root, NO_BUILD);
    expect(overview.step(root, picking())).toMatchObject({ points: ['src/display.c'] });
  });
});

describe('a document of the user', () => {
  it('is used as it is, and the code is not read through', async () => {
    const source = path.join(root, '架构.md');
    fs.writeFileSync(source, '# 我们的软件\n\n- display.c：负责显示\n');
    const overview = overviewFor();
    await overview.import(root, source);
    await overview.begin(root, NO_BUILD);
    expect(overview.isReading(root)).toBe(false);
    expect(await overview.view(root)).toMatchObject({ source: 'imported', name: '架构.md', described: 1, total: 3 });
    expect(await overview.known(root)).toMatchObject({ entries: [{ files: ['src/display.c'], text: '负责显示' }] });
    expect(await overview.isKept(root)).toBe(false);
  });

  it('is what a generated one becomes when somebody changes it, and it is put aside, not thrown away', async () => {
    const overview = overviewFor();
    await overview.begin(root, NO_BUILD);
    await readAll(overview);
    put(OVERVIEW_FILE, read(OVERVIEW_FILE).replace('负责 src/billing.c 的事', '每月冻结一次'));
    expect(await overview.view(root)).toMatchObject({ source: 'edited', described: 3 });
    await overview.begin(root, NO_BUILD);
    expect(overview.isReading(root)).toBe(false);
    expect(read(OVERVIEW_FILE)).toContain('每月冻结一次');

    await overview.forget(root);
    expect(await overview.view(root)).toBeNull();
    expect(read('.woody/code-overview.bak.md')).toContain('每月冻结一次');
  });

  it('is refused when it is no text', async () => {
    const source = path.join(root, 'a.md');
    fs.writeFileSync(source, Buffer.from([80, 75, 3, 4, 0, 0]));
    const overview = overviewFor();
    await expect(overview.import(root, source)).rejects.toThrow('manualRun.overviewUnreadable');
    await expect(overview.import(root, path.join(root, 'none.md'))).rejects.toThrow('manualRun.overviewUnreadable');
    expect(await overview.view(root)).toBeNull();
  });

  it('comes without the pictures written into it', async () => {
    const source = path.join(root, 'pictures.md');
    const data = `data:image/png;base64,${Buffer.alloc(1_500_000, 7).toString('base64')}`;
    const pictures = [`![分层](${data} "图")`, `<img alt="a" src="${data}">`, '![][i]', `[i]: <${data}>`];
    fs.writeFileSync(source, ['# 架构', ...pictures, '- display.c：显示', '![](images/a.png)'].join('\n'));
    const overview = overviewFor();
    await overview.import(root, source);
    const { text, entries } = await overview.text(root);
    expect(text.split('\n')).toEqual(['# 架构', '分层', '', '![][i]', '', '- display.c：显示', '![](images/a.png)']);
    expect(entries).toEqual([{ files: ['src/display.c'], text: '显示' }]);
  });

  it('may be in the encoding of older projects', async () => {
    const source = path.join(root, 'gbk.md');
    // "display.c：显示" in GB 18030.
    fs.writeFileSync(
      source,
      Buffer.concat([Buffer.from('display.c'), Buffer.from([0xa3, 0xba, 0xcf, 0xd4, 0xca, 0xbe])])
    );
    const overview = overviewFor();
    await overview.import(root, source);
    expect((await overview.text(root)).entries).toEqual([{ files: ['src/display.c'], text: '显示' }]);
  });
});

describe('what a chat hears of it', () => {
  const entries = Array.from({ length: 40 }, (_, index) => ({ files: [fileName(index)], text: `第 ${index} 件事` }));
  entries[39].text = '负责轮显';
  const known = { file: OVERVIEW_FILE, about: '电能表', entries };
  const isAbout = (text: string) => text.includes('显');

  it('is the files about its subject first, then those a program found, and where the rest is', () => {
    const lines = filesText(known, isAbout, [fileName(5)]);
    expect(lines.slice(2)).toEqual([`${fileName(39)}: 负责轮显`, `${fileName(5)}: 第 5 件事`]);
    expect(lines[1]).toContain(OVERVIEW_FILE);
  });

  it('is all of it when that is little, and the document itself when no file can be told from it', () => {
    expect(filesText({ ...known, entries: entries.slice(0, 5) }, isAbout, [])).toHaveLength(7);
    expect(filesText({ ...known, entries: [] }, isAbout, []).join()).toContain('read it first');
    expect(filesText(null, isAbout, [])).toEqual([]);
  });

  it('tells the one who plans that nothing has to be looked through again', () => {
    expect(softwareText(known).join('\n')).toContain('do not look through it again');
    const long = entries.map((entry) => ({ ...entry, text: '长'.repeat(400) }));
    expect(softwareText({ ...known, entries: [...long, ...long] }).at(-1)).toBe(`All 80 are in ${OVERVIEW_FILE}.`);
    expect(softwareText(null)).toEqual([]);
  });
});
