/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  amountsIn,
  closeRuns,
  doubledValues,
  foreignCells,
  isChinese,
} from '@process/services/memory/manual/office/text/wording';

describe('the language of a chapter', () => {
  it.each([
    ['电能表有光口和 RS485 两个通信接口。', true],
    ['The LocK message means 锁定.', false],
    ['12 34', false],
  ])('%s', (text, chinese) => {
    expect(isChinese(text)).toBe(chinese);
  });
});

describe('cells in another language', () => {
  it('are all with Chinese characters in an English manual', () => {
    expect(foreignCells(['Power down', '上电', '40', '电压 (V)'], false)).toEqual(['上电', '电压 (V)']);
  });

  it('are the words of an English list in a Chinese manual, single ones where the column is full of them', () => {
    expect(foreignCells(['Power down', 'Load locked, overload', '过压'], true)).toEqual([
      'Power down',
      'Load locked, overload',
    ]);
    expect(foreignCells(['Standard', 'Fraud', 'Relay', ''], true)).toEqual(['Standard', 'Fraud', 'Relay']);
  });

  it('are not names, codes, formats and units', () => {
    expect(foreignCells(['Modbus', '光口', 'RS485', '载波'], true)).toEqual([]);
    expect(foreignCells(['XXXXXX.XX kWh', 'YY-MM-DD', 'rEAdy', '1.8.0', 'Modbus RTU'], true)).toEqual([]);
  });
});

describe('a value in two units', () => {
  it.each([
    ['等待 5 分钟（300 秒）后', '5 分钟（300 秒'],
    ['after 300 s (5 minutes)', '300 s (5 minutes'],
    ['低于 2.8 V（2800 mV）', '2.8 V（2800 mV'],
    ['up to 9,200 W / 9.2 kW', '9,200 W / 9.2 kW'],
  ])('is found in "%s"', (text, value) => {
    expect(doubledValues(text)).toEqual([value]);
  });

  it.each([
    'It takes 5 minutes (at most 10 minutes).',
    '停留 8 秒，30 秒后返回',
    '15 分钟（45 天）',
    '30 minutes (90 days)',
    '1 小时（1 小时）',
    'at 230 V (5 A)',
  ])('is not seen in "%s"', (text) => {
    expect(doubledValues(text)).toEqual([]);
  });
});

describe('the same value in another unit', () => {
  const amounts = (text: string) => amountsIn(text).map(({ amount }) => amount);

  it.each([
    ['2800 mV', '2.8 V'],
    ['9200 W', '9.2 kW'],
    ['300 秒', '5 分钟'],
    ['3600 s', '1 hour'],
    ['1000 至 18400 W', '1.0 kW 至 18.4 kW'],
  ])('%s is %s', (one, other) => {
    expect(amounts(one)).toEqual(amounts(other));
  });

  it('is not a like number of something else', () => {
    expect(amounts('300 V')).not.toEqual(amounts('300 W'));
    expect(amounts('300 records')).toEqual([]);
  });
});

describe('the words around a reference and bold words', () => {
  type Part = { text: string; ref?: string };
  const joined = (...runs: Part[]) =>
    closeRuns(runs, (run) => (run.ref === 'list' ? 'table' : run.ref === 'front' ? 'figure' : null))
      .map(({ text, ref }) => (ref ? `<${ref}>` : text))
      .join('');
  const list = { text: '', ref: 'list' };

  it('lose the label the reference brings itself', () => {
    expect(joined({ text: '条件见表 ' }, list, { text: '）。' })).toBe('条件见<list>）。');
    expect(joined({ text: 'See Table ' }, list, { text: '.' })).toBe('See <list>.');
    expect(joined({ text: '见图' }, { text: '', ref: 'front' })).toBe('见<front>');
  });

  it('keep a word that only ends like one', () => {
    expect(joined({ text: '电能表' }, list)).toBe('电能表<list>');
    expect(joined({ text: '见表 ' }, { text: '', ref: 'front' })).toBe('见表<front>');
  });

  it('have no spaces between Chinese words, and those they need elsewhere', () => {
    expect(joined({ text: '等待 ' }, { text: '5 分钟' }, { text: ' 后合闸' })).toBe('等待 5 分钟后合闸');
    expect(joined({ text: 'Wait ' }, { text: '5 minutes' }, { text: ' first.' })).toBe('Wait 5 minutes first.');
    expect(joined({ text: '见第 ' }, { text: '', ref: 'chapter' }, { text: ' 章' })).toBe('见第 <chapter> 章');
  });
});
