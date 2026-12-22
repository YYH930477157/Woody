/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Requirement workbooks as people keep them: merged cells, several tables a sheet, keys. All made up. */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chunkBlocks } from '@process/services/memory/docLibrary/blocks';
import { extractXlsx, readWorkbook, type SheetTable } from '@process/services/memory/docLibrary/excel';
import { MASK, maskSecrets } from '@process/services/memory/docLibrary/excel/secrets';
import { makeXlsx, type XlsxCell, type XlsxSheet } from './fixtures';

let dir: string;
let count = 0;
beforeAll(async () => {
  dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'doc-library-excel-'));
});
afterAll(async () => {
  await fs.promises.rm(dir, { recursive: true, force: true });
});

const save = async (...sheets: XlsxSheet[]) => {
  const file = path.join(dir, `book-${++count}.xlsx`);
  await fs.promises.writeFile(file, makeXlsx(sheets));
  return file;
};
const tablesOf = async (sheet: Omit<XlsxSheet, 'name'>): Promise<SheetTable[]> => {
  const [found] = await readWorkbook(await save({ name: 'List', ...sheet }));
  return found.parts.filter((part): part is SheetTable => part.kind === 'table');
};
const bold = (...texts: string[]): XlsxCell[] => texts.map((text) => ({ text, style: 'bold' }));

const KEY = '3F9A0C5577E1B2D4486A9C0E1D2B7F63';

describe('merged cells', () => {
  it('gives every row of a merged area the value Excel shows, not what the covered cells still hold', async () => {
    const [table] = await tablesOf({
      rows: [
        ['Title', 'Supported', 'Text'],
        ['Clock', 'yes', '1. drift'],
        ['#REF!', 'no', '2. battery'],
        [null, null, '3. DST'],
      ],
      merges: ['A2:A4', 'B2:B4'],
    });
    expect(table.rows.map((row) => row.cells)).toEqual([
      ['Clock', 'yes', '1. drift'],
      ['Clock', 'yes', '2. battery'],
      ['Clock', 'yes', '3. DST'],
    ]);
  });

  it('leaves out a row that shows nothing of its own', async () => {
    const [table] = await tablesOf({
      rows: [['Title', 'Text'], ['Clock', '1. drift'], ['old']],
      merges: ['A2:A3'],
    });
    expect(table.rows.map((row) => row.n)).toEqual([2]);
  });

  it('shows the text of an area merged across columns once', async () => {
    const [table] = await tablesOf({
      rows: [
        ['A', 'B', 'C'],
        ['wide', 'covered', 'x'],
      ],
      merges: ['A2:B2'],
    });
    expect(table.rows[0].cells).toEqual(['wide', '', 'x']);
  });
});

describe('several tables in one sheet', () => {
  it('starts a table at a title row and keeps the row numbers of the sheet', async () => {
    const tables = await tablesOf({
      rows: [
        bold('Table: Profiles'),
        bold('No.', 'OBIS', 'Period'),
        [1, '1.0.99.1.0.255', 15],
        [],
        bold('Table: Daily'),
        bold('No.', 'Class', 'Item'),
        [1, 3, 'energy'],
      ],
    });
    expect(tables.map((table) => [table.title, table.header.n, table.rows.map((row) => row.n)])).toEqual([
      ['Table: Profiles', 2, [3]],
      ['Table: Daily', 6, [7]],
    ]);
  });

  it('starts a table where the header is repeated and names it by its first cell', async () => {
    const tables = await tablesOf({
      rows: [
        ['Auto list', 'OBIS', 'Name'],
        [1, '0.9.1', 'time'],
        ['Button list', 'OBIS', 'Name'],
        [1, '1.8.0', 'energy'],
      ],
    });
    expect(tables.map((table) => [table.title, table.rows.length])).toEqual([
      ['Auto list', 1],
      ['Button list', 1],
    ]);
  });

  it('starts a table at a header that only its look tells apart', async () => {
    const tables = await tablesOf({
      rows: [bold('Event', 'Code'), ['reboot', 'one'], [], bold('Group', 'Size', 'Remark'), ['standard', 100, 'ring']],
    });
    expect(tables.map((table) => table.header.cells)).toEqual([
      ['Event', 'Code'],
      ['Group', 'Size', 'Remark'],
    ]);
  });

  it('does not take a row of plain texts after a blank line for a header', async () => {
    const tables = await tablesOf({
      rows: [bold('Event', 'Text'), ['reboot', 'power lost'], [], ['tamper', 'cover opened']],
    });
    expect(tables).toHaveLength(1);
    expect(tables[0].rows).toHaveLength(2);
  });

  it('drops the copies of a header filled too far to the right', async () => {
    const [table] = await tablesOf({
      rows: [
        ['No.', 'Name', 'No.', 'Name', 'No.'],
        [1, 'energy'],
      ],
    });
    expect(table.header.cells).toEqual(['No.', 'Name']);
  });

  it('gives each table its own section, so a passage carries the right header', async () => {
    const { blocks } = await extractXlsx(
      await save({
        name: 'Profiles',
        rows: [
          bold('Table: Load'),
          bold('No.', 'Item'),
          [1, 'power'],
          [],
          bold('Table: Daily'),
          bold('No.', 'Item'),
          [1, 'energy'],
        ],
      })
    );
    const passage = chunkBlocks(blocks).find((chunk) => chunk.text.includes('energy'));
    expect(passage?.section).toEqual(['Profiles', 'Table: Daily']);
    expect(passage?.text.startsWith('| No. | Item |')).toBe(true);
  });
});

describe('what a cell shows', () => {
  it('marks struck-out text', async () => {
    const [table] = await tablesOf({
      rows: [
        ['Item', 'Name'],
        [{ text: 'old', style: 'struck' }, 'kept'],
      ],
    });
    expect(table.rows[0].cells).toEqual(['~~old~~', 'kept']);
  });

  it('shows a number the way Excel does', async () => {
    const [table] = await tablesOf({
      rows: [
        ['Name', 'Value'],
        ['step', 0.1 + 0.2],
      ],
    });
    expect(table.rows[0].cells[1]).toBe('0.3');
  });
});

describe('keys and passwords', () => {
  it('masks a key column and leaves the rest of the row', async () => {
    const [table] = await tablesOf({
      rows: [
        ['Client', 'SAP', 'ekey'],
        ['reader', 2, '00112233 44556677 8899AABB CCDDEEFF'],
      ],
    });
    expect(table.rows[0].cells).toEqual(['reader', '2', MASK]);
  });

  it('masks a full-length key whatever its column is called', () => {
    expect(maskSecrets(`default ${KEY}`, 'Remark', [])).toBe(`default ${MASK}`);
  });

  it('masks a password that a neighbouring cell names, but not the codes beside it', () => {
    const row = ['LLS key', '12345678', '0-0:40.0.0.255'];
    expect(row.map((cell) => maskSecrets(cell, '', row))).toEqual(['LLS key', MASK, '0-0:40.0.0.255']);
  });

  it('masks a key written as a C array, and a password of letters only in its own column', () => {
    const bytes = Array.from({ length: 16 }, (_, n) => `0x${n.toString(16).padStart(2, '0')}`).join(', ');
    expect(maskSecrets(`{ ${bytes} }`, 'Master key', [])).toBe(`{ ${MASK} }`);
    expect(maskSecrets('SecretPass', 'Password', [])).toBe(MASK);
    expect(maskSecrets('set by the customer', 'Password', [])).toBe('set by the customer');
  });

  it('masks names and values that were taken for a header', async () => {
    const [table] = await tablesOf({
      rows: [
        ['GUEK', '00112233 44556677 8899AABB CCDDEEFF'],
        ['mode', 'high'],
      ],
    });
    expect(table.header.cells).toEqual(['GUEK', MASK]);
  });

  it('keeps bit masks, OBIS codes and buttons called keys', () => {
    expect(maskSecrets('F'.repeat(32), 'Filter', [])).toBe('F'.repeat(32));
    expect(maskSecrets('01'.repeat(16), 'Filter', [])).toBe('01'.repeat(16));
    expect(maskSecrets('Button1 short press', 'Key', [])).toBe('Button1 short press');
  });
});
