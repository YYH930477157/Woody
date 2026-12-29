/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codeIn, leaksIn } from '@process/services/memory/manual/checks/leaks';
import type { ManualRun } from '@process/services/memory/manual/types';
import { ANSWERS, DISPLAY_CHAPTER, EVENTS_CHAPTER, makeProject, planFor, submitAll } from '../fixtures';

const RUN = {
  plan: { output: 'C:/out/DM_100_Manual.docx', cover: [] },
  list: { items: [], tables: [] },
  results: {
    R1: {
      evidence: [
        {
          file: 'src/display.c',
          line: 120,
          seen: 'void DispNextItem(void) { if (disp_mode == 1) lcd("PowerOn"); } // uses LoRaWan',
        },
      ],
    },
  },
  extras: [],
} as unknown as ManualRun;

describe('what comes from the code', () => {
  it.each([
    ['a file and line', '每屏停留 8 秒（display.c:120）'],
    ['a line alone', '每屏停留 8 秒（第 120 行）'],
    ['a range of lines', '见第 120-135 行'],
    ['a low line of the code', '代码第 5 行'],
    ['a line number', '行号：45'],
    ['a line in English', 'Each screen stays for 8 s (line 120).'],
    ['lines in English', 'See lines 120-135.'],
    ['a function', '由 DispNextItem 切换'],
    ['a call', '由 next_item() 切换'],
    ['a variable of the evidence', 'disp_mode 为 1'],
    ['a variable never cited', 'item_index 为 1'],
    ['a macro', '时间由 DISP_TIME 决定'],
    ['a condition', '状态 == 1 时显示'],
    ['a definition', '#define TIME 8'],
    ['talk about the source', '根据源码，每屏停留 8 秒'],
    ['talk about it in English', 'According to the code, each screen stays for 8 s.'],
    ['talk about a function', '函数返回后切换'],
  ])('is %s', (_, text) => {
    expect(leaksIn(RUN, text, '')).toEqual([expect.stringContaining('names, places or words from the code')]);
  });

  it.each([
    '液晶屏第 2 行显示单位',
    '显示代码 10 在第 2 行，按事件代码 61 查找',
    '电压 230 V a.c.，电能单位 kW.h 或 kWh',
    'Phases L1, L2, L3 and L123; line 230 V; I_max 60 A',
    '屏幕显示“PowerOn”，用三角函数计算',
    '最多保存 1000 条记录，格式 XXXXXX.XX kWh',
    'Menu -> Settings, connected by LoRaWan',
    'DM_100 电能表',
  ])('is not in "%s"', (text) => {
    expect(codeIn(RUN, text)).toEqual([]);
  });

  it('is not a word that the list or the template uses', () => {
    const run = { ...RUN, list: { items: [{ title: 'capture_period', requirement: '' }], tables: [] } } as never;
    expect(codeIn(run, 'capture_period')).toEqual([]);
    expect(codeIn(RUN, 'see line 120', 'As before, see line 120.')).toEqual([]);
    expect(codeIn(RUN, 'capture_period')).toEqual(['capture_period']);
  });
});

describe('code in the answers and chapters of a manual', () => {
  let root: string;
  let project: Awaited<ReturnType<typeof makeProject>>;
  const runFile = () => path.join(root, '.woody', 'manual', 'run.json');
  const run = async (): Promise<ManualRun> => JSON.parse(await fs.readFile(runFile(), 'utf8'));
  const check = (data: object) => project.call({ op: 'submit', unit: 'check-1-1', data });
  const evidence = [{ file: 'src/display.c', line: 2, seen: 'BACKLIGHT_SECONDS 10' }];

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-leaks-'));
    project = await makeProject(root);
    await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('is refused in a detail, though the evidence names it', async () => {
    const light = { refs: 'R3', verdict: 'match', evidence };
    const refused = await check({ results: [{ ...light, details: { default: '10 s (display.c:2)' } }] });
    expect(refused.text).toContain('R3: "display.c:2": the manual is written from these words');
    expect((await run()).results.R3).toBeUndefined();
    await check({ results: [{ ...light, details: { default: '10 s' }, note: 'see display.c:2' }] });
    expect((await run()).results.R3).toMatchObject({ details: { default: '10 s' }, evidence: [{ line: 2 }] });
  });

  it('is refused in what the product does otherwise and in a feature the list lacks', async () => {
    const { text } = await check({
      results: [{ refs: 'R2', verdict: 'differs', value: '8 s，见第 11 行', details: {}, evidence }],
      extra: [{ title: 'Light', text: 'Set by BACKLIGHT_SECONDS', evidence }],
    });
    expect(text).toContain('R2: "第 11 行"');
    expect(text).toContain('extra "Light": "BACKLIGHT_SECONDS"');
    expect((await run()).extras).toEqual([]);
  });

  it('gives a chapter of a finished manual back in an update, when an earlier version let it through', async () => {
    await submitAll(project, ANSWERS);
    const { differences } = await project.service.questions(root);
    const decisions = Object.fromEntries(
      differences.map(({ ref, choices }) => [
        ref,
        { choice: choices.includes('code') && !ref.startsWith('E') ? 'code' : 'omit', value: '' },
      ])
    );
    await project.service.decided(root, { decisions, chapters: {} } as never);
    const given = await project.call({ op: 'next' });
    expect(given.text).toContain('for you to look up: src/display.c');
    await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER });
    await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
    expect((await project.call({ op: 'next' })).text).toContain('The check found nothing wrong');
    const saved = await run();
    const [id] = Object.keys(saved.written);
    saved.written[id].markdown += '\n\n每屏停留 8 秒（第 120 行）。';
    await fs.writeFile(runFile(), JSON.stringify(saved));
    await project.call({ op: 'update', list: 'list.xlsx' });
    const again = await project.call({ op: 'next' });
    expect(again.text).toContain('no longer fits');
    expect(again.text).toContain('names, places or words from the code: 第 120 行');
  });
});
