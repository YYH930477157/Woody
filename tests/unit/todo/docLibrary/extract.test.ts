/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  VerticalMergeType,
} from 'docx';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Block } from '@process/services/memory/docLibrary/blocks';
import { columnIndex, extractXlsx } from '@process/services/memory/docLibrary/excel';
import { docxBlocks, extractDocx, formatCounter } from '@process/services/memory/docLibrary/extractOoxml';
import {
  extractPdf,
  headingLevelOf,
  pageBlocks,
  pageLines,
  repeatedEdges,
  standInRenderingClasses,
} from '@process/services/memory/docLibrary/extractPdf';
import { makePdf, makeXlsx, storedZip } from './fixtures';

let dir: string;
beforeAll(async () => {
  dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'doc-library-extract-'));
});
afterAll(async () => {
  await fs.promises.rm(dir, { recursive: true, force: true });
});

const write = async (name: string, data: Buffer) => {
  const file = path.join(dir, name);
  await fs.promises.writeFile(file, data);
  return file;
};

const headings = (blocks: Block[]) =>
  blocks.flatMap((block) => (block.kind === 'heading' ? [`${block.level}:${block.text}`] : []));

describe('Word documents', () => {
  it('keeps heading levels and the numbers Word shows in front of numbered headings', async () => {
    const document = new Document({
      numbering: {
        config: [
          {
            reference: 'chapters',
            levels: [
              { level: 0, format: LevelFormat.DECIMAL, text: '%1', alignment: AlignmentType.LEFT },
              { level: 1, format: LevelFormat.DECIMAL, text: '%1.%2', alignment: AlignmentType.LEFT },
            ],
          },
        ],
      },
      sections: [
        {
          children: [
            new Paragraph({
              text: '冻结',
              heading: HeadingLevel.HEADING_1,
              numbering: { reference: 'chapters', level: 0 },
            }),
            new Paragraph({
              text: '日冻结',
              heading: HeadingLevel.HEADING_2,
              numbering: { reference: 'chapters', level: 1 },
            }),
            new Paragraph('每天零点冻结正向有功电量。'),
            new Paragraph({
              text: '月冻结',
              heading: HeadingLevel.HEADING_2,
              numbering: { reference: 'chapters', level: 1 },
            }),
            new Paragraph({
              text: '事件',
              heading: HeadingLevel.HEADING_1,
              numbering: { reference: 'chapters', level: 0 },
            }),
          ],
        },
      ],
    });
    const file = await write('spec.docx', await Packer.toBuffer(document));
    const { blocks } = await extractDocx(file);
    expect(headings(blocks)).toEqual(['1:1 冻结', '2:1.1 日冻结', '2:1.2 月冻结', '1:2 事件']);
  });

  it('reads tables row by row and repeats a vertically merged cell in the rows it spans', async () => {
    const cell = (text: string, merge?: (typeof VerticalMergeType)[keyof typeof VerticalMergeType]) =>
      new TableCell({ children: [new Paragraph(text)], ...(merge ? { verticalMerge: merge } : {}) });
    const document = new Document({
      sections: [
        {
          children: [
            new Table({
              rows: [
                new TableRow({ children: [cell('类别'), cell('对象')] }),
                new TableRow({ children: [cell('冻结', VerticalMergeType.RESTART), cell('日冻结')] }),
                new TableRow({ children: [cell('', VerticalMergeType.CONTINUE), cell('月冻结')] }),
              ],
            }),
          ],
        },
      ],
    });
    const file = await write('table.docx', await Packer.toBuffer(document));
    const { blocks } = await extractDocx(file);
    expect(blocks).toEqual([
      {
        kind: 'table',
        rows: [
          ['类别', '对象'],
          ['冻结', '日冻结'],
          ['冻结', '月冻结'],
        ],
      },
    ]);
  });

  it('refuses a file that is not a Word package', async () => {
    const file = await write('broken.docx', Buffer.from('not a zip'));
    await expect(extractDocx(file)).rejects.toThrow('unreadable');
  });

  it('writes counters the way Word shows them', () => {
    expect(formatCounter(14, 'upperRoman')).toBe('XIV');
    expect(formatCounter(28, 'lowerLetter')).toBe('bb');
    expect(formatCounter(23, 'chineseCounting')).toBe('二十三');
    expect(formatCounter(7, 'decimalZero')).toBe('07');
    expect(formatCounter(0, 'upperLetter')).toBe('0');
  });

  it('skips mc:Fallback duplicates in text boxes and counts blank numbered paragraphs like Word', () => {
    const numbering = `
      <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:abstractNum w:abstractNumId="0">
          <w:lvl w:ilvl="0">
            <w:start w:val="0"/>
            <w:numFmt w:val="decimal"/>
            <w:lvlText w:val="%1"/>
          </w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
      </w:numbering>`;
    const doc = `
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                  xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
                  xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
        <w:body>
          <w:p>
            <w:pPr><w:outlineLvl w:val="0"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
            <w:r><w:t>前言</w:t></w:r>
          </w:p>
          <w:p>
            <w:pPr><w:outlineLvl w:val="0"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
          </w:p>
          <w:p>
            <w:pPr><w:outlineLvl w:val="0"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
            <w:r><w:t>范围</w:t></w:r>
          </w:p>
          <w:p>
            <mc:AlternateContent>
              <mc:Choice Requires="wps"><wps:txbx><w:txbxContent><w:p><w:r><w:t>框内说明</w:t></w:r></w:p></w:txbxContent></wps:txbx></mc:Choice>
              <mc:Fallback><w:p><w:r><w:t>框内说明</w:t></w:r></w:p></mc:Fallback>
            </mc:AlternateContent>
          </w:p>
        </w:body>
      </w:document>`;
    const blocks = docxBlocks(doc, undefined, numbering);
    expect(blocks).toEqual([
      { kind: 'heading', level: 1, text: '0 前言' },
      { kind: 'heading', level: 1, text: '2 范围' },
      { kind: 'para', text: '框内说明' },
    ]);
  });
});

describe('Excel workbooks', () => {
  it('gives each visible sheet a chapter with its rows as a table', async () => {
    const file = await write(
      'objects.xlsx',
      makeXlsx([
        {
          name: '冻结对象',
          rows: [
            ['OBIS', '名称', '周期'],
            ['1.0.1.8.0.255', '正向有功', 1],
            [null, null, null],
            ['1.0.2.8.0.255', null, 30],
          ],
        },
        { name: '内部', rows: [['secret']], state: 'veryHidden' },
      ])
    );
    const { blocks } = await extractXlsx(file);
    expect(blocks).toEqual([
      { kind: 'heading', level: 1, text: '冻结对象' },
      {
        kind: 'table',
        rows: [
          ['OBIS', '名称', '周期'],
          ['1.0.1.8.0.255', '正向有功', '1'],
          ['1.0.2.8.0.255', '', '30'],
        ],
      },
    ]);
  });

  it('refuses a workbook without its workbook part', async () => {
    const file = await write('empty.xlsx', storedZip({ 'xl/styles.xml': '<styleSheet/>' }));
    await expect(extractXlsx(file)).rejects.toThrow('unreadable');
  });

  it('turns cell references into column numbers', () => {
    expect([columnIndex('A1'), columnIndex('Z9'), columnIndex('AB7')]).toEqual([0, 25, 27]);
  });
});

describe('PDF text', () => {
  const header = (page: number) => ({ text: `ACME meter specification  page ${page}`, x: 72, y: 760, size: 8 });

  it('rebuilds headings and paragraphs, drops repeated page headers and keeps the page numbers', async () => {
    const file = await write(
      'spec.pdf',
      makePdf([
        [
          header(1),
          { text: '5 Data model', x: 72, y: 700, size: 14 },
          { text: 'The meter keeps daily frozen energy', x: 72, y: 670 },
          { text: 'for sixty days.', x: 72, y: 658 },
        ],
        [
          header(2),
          { text: '5.2 Capture objects', x: 72, y: 700, size: 12 },
          { text: 'Profile 1.0.99.1.0.255 captures energy.', x: 72, y: 670 },
        ],
        [header(3), { text: 'Closing remarks of the appendix.', x: 72, y: 700 }],
      ])
    );
    const { blocks, pages } = await extractPdf(file);
    expect(pages).toBe(3);
    expect(blocks).toEqual([
      { kind: 'heading', level: 1, text: '5 Data model', page: 1 },
      { kind: 'para', text: 'The meter keeps daily frozen energy for sixty days.', page: 1 },
      { kind: 'heading', level: 2, text: '5.2 Capture objects', page: 2 },
      { kind: 'para', text: 'Profile 1.0.99.1.0.255 captures energy.', page: 2 },
      { kind: 'para', text: 'Closing remarks of the appendix.', page: 3 },
    ]);
  });

  it('fills in the drawing classes pdf.js builds at load, keeping real ones', () => {
    const real = class {};
    const scope: Record<string, unknown> = { DOMMatrix: real };
    standInRenderingClasses(scope);
    expect(scope.DOMMatrix).toBe(real);
    expect([typeof scope.ImageData, typeof scope.Path2D]).toEqual(['function', 'function']);
  });

  it('says a PDF without a text layer has no text', async () => {
    const file = await write('scan.pdf', makePdf([[]]));
    await expect(extractPdf(file)).rejects.toThrow('noText');
  });

  it('says a damaged PDF cannot be read', async () => {
    const file = await write('damaged.pdf', Buffer.from('%PDF-1.4\nnothing here'));
    await expect(extractPdf(file)).rejects.toThrow('unreadable');
  });

  it('joins pieces of a line and marks wide gaps as column breaks', () => {
    const lines = pageLines([
      { str: 'Value', x: 300, y: 500, width: 30, height: 10 },
      { str: 'Code', x: 72, y: 500.5, width: 25, height: 10 },
      { str: '冻结', x: 72, y: 480, width: 20, height: 10 },
      { str: '电量', x: 92, y: 480, width: 20, height: 10 },
    ]);
    expect(lines.map((line) => [line.text, line.columns])).toEqual([
      ['Code | Value', true],
      ['冻结电量', false],
    ]);
  });

  it('tells headings from numbered sentences', () => {
    expect(headingLevelOf('第三章 数据冻结', 10, 10)).toBe(1);
    expect(headingLevelOf('5.2.1 日冻结', 10, 10)).toBe(3);
    expect(headingLevelOf('3 phases are supported by this meter', 10, 10)).toBeNull();
    expect(headingLevelOf('5.2 捕获对象如下：', 10, 10)).toBeNull();
  });

  it('keeps a numbered line that continues a paragraph in the paragraph', () => {
    const blocks = pageBlocks(
      [
        { text: 'The insulation test applies', y: 500, height: 10, columns: false },
        { text: '2.5 kV for one minute', y: 488, height: 10, columns: false },
      ],
      1,
      10,
      new Set()
    );
    expect(blocks).toEqual([{ kind: 'para', text: 'The insulation test applies 2.5 kV for one minute', page: 1 }]);
  });

  it('finds header lines repeated on most pages, page numbers ignored', () => {
    const page = (n: number) => [
      { text: `Spec v1 page ${n}`, y: 760, height: 8, columns: false },
      { text: `body ${n * 7}x`, y: 500, height: 10, columns: false },
      { text: `unique ${'x'.repeat(n)}`, y: 400, height: 10, columns: false },
    ];
    const edges = repeatedEdges([page(1), page(2), page(3), page(4)]);
    expect(edges.has('Specv#page#')).toBe(true);
    expect(edges.has('uniquex')).toBe(false);
  });

  it('drops repeated page numbers at page edges without removing numeric body lines', () => {
    const lines = [
      { text: 'Header 1', y: 760, height: 8, columns: false },
      { text: 'Intro line', y: 720, height: 10, columns: false },
      { text: '2026', y: 600, height: 10, columns: false },
      { text: 'Trailing line', y: 140, height: 10, columns: false },
      { text: '12', y: 40, height: 8, columns: false },
    ];
    const blocks = pageBlocks(lines, 12, 10, new Set(['Header#', '#']));
    expect(blocks.map((block) => (block.kind === 'para' ? block.text : ''))).toEqual([
      'Intro line',
      '2026',
      'Trailing line',
    ]);
  });
});
