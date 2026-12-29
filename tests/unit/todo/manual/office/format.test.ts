/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from 'docx';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatFromFacts, type DocFormat } from '@/common/types/todo/docFormat';
import {
  attr,
  cellsOf,
  descendants,
  describeDocSample,
  elementChildren,
  firstChild,
  parseXml,
  rowsOf,
  textOf,
} from '@process/services/todo/docSample';
import { applyFormat } from '@process/services/memory/manual/office/format';
import { openWord, xmlOf } from '@process/services/memory/manual/office/template';
import { DISPLAY_CHAPTER, EVENTS_CHAPTER, makeProject, planFor, submitAll } from '../fixtures';

const FORMAT: DocFormat = {
  body: { latin: 'Calibri', east_asian: '仿宋', size_pt: 12, align: 'both', first_line_chars: 2 },
  heading1: { latin: 'Calibri', east_asian: '黑体', size_pt: 18, align: 'left', bold: true },
  caption: { latin: 'Calibri', size_pt: 9, bold: true, align: 'right', table_position: 'below' },
  table: {
    width: 'full',
    place: 'center',
    border_pt: 1,
    border_color: '7F7F7F',
    row_height_cm: 0.6,
    vertical: 'center',
    margin_side_cm: 0.3,
    margin_top_cm: 0.05,
    repeat_header: true,
    rows_split: false,
  },
  table_header: { fill: 'DEEAF6', align: 'center', bold: false },
  table_cell: { latin: 'Calibri', size_pt: 8, align: 'left' },
};

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-format-'));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

type Project = Awaited<ReturnType<typeof makeProject>>;
const built = async (project: Project) => (await project.service.view(root))!.built!;

/** A finished manual in the format `format` gives, with chapters removed as chosen. */
async function finished(format: () => DocFormat | undefined, chapters: Record<string, 'delete'> = {}) {
  const project = await makeProject(root, [], { format });
  await project.call({ op: 'survey', list: 'list.xlsx' });
  await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
  await submitAll(project);
  const code = { choice: 'code' as const, value: '' };
  await project.service.decided(root, {
    decisions: { R2: code, 'T2:4': code, E1: { choice: 'omit', value: '' } },
    chapters,
  });
  await project.call({ op: 'submit', unit: 'write-1', data: DISPLAY_CHAPTER });
  await project.call({ op: 'submit', unit: 'write-2', data: EVENTS_CHAPTER });
  await project.call({ op: 'next' });
  return project;
}

const withText = (elements: Element[], text: string) => elements.find((el) => textOf(el).startsWith(text))!;
const run = (paragraph: Element) => firstChild(descendants(paragraph, 'r')[0], 'rPr');
const fontOf = (paragraph: Element) => attr(firstChild(run(paragraph), 'rFonts'), 'ascii');
const sizeOf = (paragraph: Element) => attr(firstChild(run(paragraph), 'sz'), 'val');
const fillsOf = (table: Element) =>
  cellsOf(rowsOf(table)[0]).map((cell) => attr(firstChild(firstChild(cell, 'tcPr'), 'shd'), 'fill'));

describe('a manual in the format ticked in the document standards', () => {
  it('reads back as it was ticked, and passes its own check', async () => {
    const { file, problems } = await built(await finished(() => FORMAT));
    expect(problems).toEqual([]);
    const { body, heading1 } = formatFromFacts(await describeDocSample(file));
    expect(body).toMatchObject(FORMAT.body!);
    expect(heading1).toMatchObject(FORMAT.heading1!);
  });

  it('formats kept chapters like written ones, but neither the cover nor what was set apart', async () => {
    const { file } = await built(await finished(() => FORMAT));
    const { elements } = await openWord(file);
    for (const text of ['The display shows', 'Only trained staff', 'Send the XM-1'])
      expect([text, sizeOf(withText(elements, text))]).toEqual([text, '24']);
    expect(xmlOf(withText(elements, 'New Product'))).not.toContain('Calibri');
    expect(xmlOf(withText(elements, 'Version 1.0'))).not.toContain('Calibri');
    // A point of a list is not indented like the first line of a paragraph.
    expect(xmlOf(withText(elements, '• Values'))).not.toContain('firstLine');
  });

  it('gives the tables it fills the ticked header, text and lines, and leaves those of kept chapters', async () => {
    const { file } = await built(await finished(() => FORMAT));
    const { elements } = await openWord(file);
    const tables = elements.filter((el) => el.localName === 'tbl');
    const [sign, list] = [withText(tables, 'Sign'), withText(tables, 'Code')];
    expect(new Set(fillsOf(list))).toEqual(new Set(['DEEAF6']));
    expect(new Set(fillsOf(sign))).toEqual(new Set(['D9D9D9']));
    const [text] = elementChildren(cellsOf(rowsOf(list)[1])[0], 'p');
    expect([fontOf(text), sizeOf(text)]).toEqual(['Calibri', '16']);
    const lines = elementChildren(firstChild(firstChild(list, 'tblPr'), 'tblBorders'));
    expect(lines.map((line) => [attr(line, 'sz'), attr(line, 'color')])).toEqual(Array(6).fill(['8', '7F7F7F']));
  });

  it('gives them the ticked table, row and cell properties', async () => {
    const { file } = await built(await finished(() => FORMAT));
    const { elements } = await openWord(file);
    const list = withText(
      elements.filter((el) => el.localName === 'tbl'),
      'Code'
    );
    const tblPr = firstChild(list, 'tblPr');
    expect(attr(firstChild(tblPr, 'jc'), 'val')).toBe('center');
    const margins = elementChildren(firstChild(tblPr, 'tblCellMar'));
    expect(margins.map((el) => [el.localName, attr(el, 'w')])).toEqual([
      ['top', '28'],
      ['left', '170'],
      ['bottom', '28'],
      ['right', '170'],
    ]);
    const rows = rowsOf(list).map((row) => {
      const trPr = firstChild(row, 'trPr');
      return {
        whole: Boolean(firstChild(trPr, 'cantSplit')),
        height: attr(firstChild(trPr, 'trHeight'), 'val'),
        repeated: Boolean(firstChild(trPr, 'tblHeader')),
        vertical: attr(firstChild(firstChild(cellsOf(row)[0], 'tcPr'), 'vAlign'), 'val'),
      };
    });
    const row = { whole: true, height: '340', vertical: 'center' };
    expect(rows).toEqual([
      { ...row, repeated: true },
      { ...row, repeated: false },
      { ...row, repeated: false },
      { ...row, repeated: false },
    ]);
  });

  it('makes a table as wide as the text of its own page, also on a landscape one', async () => {
    const wide = () =>
      new Table({
        columnWidths: [1000, 3000],
        rows: ['a', 'b'].map(
          (text) =>
            new TableRow({ children: [text, text].map((value) => new TableCell({ children: [new Paragraph(value)] })) })
        ),
      });
    const page = (orientation: 'portrait' | 'landscape') => ({ page: { size: { orientation } } });
    const file = path.join(root, 'pages.docx');
    const sections = [
      {
        properties: page('portrait'),
        children: [new Paragraph({ text: 'One', heading: HeadingLevel.HEADING_1 }), wide()],
      },
      { properties: page('landscape'), children: [wide()] },
    ];
    await fs.writeFile(file, await Packer.toBuffer(new Document({ sections })));
    const word = await openWord(file);
    const tables = word.elements.filter((el) => el.localName === 'tbl');
    applyFormat(word, { table: { width: 'full' } }, new Set(), tables);
    const widths = tables.map((table) =>
      elementChildren(firstChild(table, 'tblGrid')).map((el) => Number(attr(el, 'w')))
    );
    // A4 less two margins of an inch; the columns keep their proportion.
    expect(widths).toEqual([
      [2257, 6770],
      [3490, 10469],
    ]);
    const cells = cellsOf(rowsOf(tables[1])[1]).map((box) => attr(firstChild(firstChild(box, 'tcPr'), 'tcW'), 'w'));
    expect(cells).toEqual(['3490', '10469']);
  });

  it('changes only the colour of lines when no width is ticked, and can fit a table to its contents', async () => {
    const { file } = await built(await finished(() => ({ table: { border_color: 'BFBFBF', width: 'auto' } })));
    const { elements } = await openWord(file);
    const list = withText(
      elements.filter((el) => el.localName === 'tbl'),
      'Code'
    );
    const tblPr = firstChild(list, 'tblPr');
    const lines = elementChildren(firstChild(tblPr, 'tblBorders'));
    expect(new Set(lines.map((line) => attr(line, 'color')))).toEqual(new Set(['BFBFBF']));
    expect(attr(firstChild(tblPr, 'tblW'), 'type')).toBe('auto');
    expect(attr(firstChild(firstChild(cellsOf(rowsOf(list)[0])[0], 'tcPr'), 'tcW'), 'type')).toBe('auto');
  });

  it('takes the lines of the table style along when only their colour is ticked', async () => {
    const { file } = await built(await finished(() => ({})));
    const word = await openWord(file);
    const list = withText(
      word.elements.filter((el) => el.localName === 'tbl'),
      'Code'
    );
    const tblPr = firstChild(list, 'tblPr')!;
    // The template's lines now come from a style that draws two of them, 1.5 pt wide.
    const el = xmlOf(tblPr).replace(
      /<w:tblBorders>.*<\/w:tblBorders>/,
      '<w:tblBorders><w:top w:val="single" w:sz="12"/><w:bottom w:val="single" w:sz="12"/></w:tblBorders>'
    );
    const style = parseXml(
      `<w:style xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${el}</w:style>`
    ).documentElement!;
    word.styles.byId.set('lines', {
      id: 'lines',
      name: 'lines',
      type: 'table',
      basedOn: null,
      rPr: null,
      pPr: null,
      el: style,
    });
    tblPr.removeChild(firstChild(tblPr, 'tblBorders')!);
    const named = tblPr.insertBefore(word.doc.createElementNS(tblPr.namespaceURI, 'w:tblStyle'), tblPr.firstChild);
    named.setAttributeNS(tblPr.namespaceURI, 'w:val', 'lines');
    applyFormat(word, { table: { border_color: 'BFBFBF' } }, new Set(), [list]);
    const lines = elementChildren(firstChild(tblPr, 'tblBorders'));
    expect(lines.map((line) => [line.localName, attr(line, 'sz'), attr(line, 'color')])).toEqual([
      ['top', '12', 'BFBFBF'],
      ['bottom', '12', 'BFBFBF'],
    ]);
  });

  it('is read back from the manual as it was ticked', async () => {
    const { file } = await built(await finished(() => FORMAT, { C1: 'delete', C6: 'delete' }));
    const { table } = formatFromFacts(await describeDocSample(file));
    expect(table).toEqual(FORMAT.table);
  });

  it('puts captions of written chapters where they were ticked', async () => {
    const { file } = await built(await finished(() => FORMAT));
    const { elements } = await openWord(file);
    const at = elements.findIndex((el) => el.localName === 'tbl' && textOf(el).startsWith('Code'));
    expect(textOf(elements[at + 1])).toBe('Table 1 - Display list');
  });

  it('leaves the cover alone when the first chapter was removed', async () => {
    const { file } = await built(await finished(() => FORMAT, { C1: 'delete' }));
    const { elements } = await openWord(file);
    expect(xmlOf(withText(elements, 'New Product'))).not.toContain('Calibri');
    expect(sizeOf(withText(elements, 'The display shows'))).toBe('24');
  });

  it('looks like the template when nothing is ticked', async () => {
    const { file } = await built(await finished(() => ({})));
    const { elements } = await openWord(file);
    expect(fontOf(withText(elements, 'The display shows'))).toBe('Arial');
    expect(textOf(elements[elements.findIndex((el) => textOf(el).startsWith('Code')) - 1])).toContain('Table 1');
  });

  it('comes out in a new format after an update, though list and code are the same', async () => {
    let format: DocFormat = {};
    const project = await finished(() => format);
    format = { body: { latin: 'Verdana' } };
    await project.service.update(root, {
      list: path.join(root, 'list.xlsx'),
      output: path.join(root, 'out', 'Demo.docx'),
      cover: planFor(root).cover,
    });
    expect((await project.service.step(root)).kind).toBe('build');
    await project.call({ op: 'next' });
    const { elements } = await openWord((await built(project)).file);
    expect(fontOf(withText(elements, 'The display shows'))).toBe('Verdana');
  });
});

describe('text of the template that was meant to look different', () => {
  const open = async (children: Paragraph[]) => {
    const file = path.join(root, 'text.docx');
    await fs.writeFile(file, await Packer.toBuffer(new Document({ sections: [{ children }] })));
    return openWord(file);
  };
  const plain = (text: string) =>
    new Paragraph({ alignment: 'left', children: [new TextRun({ text, font: 'Arial', size: 21 })] });
  const heading = new Paragraph({ text: 'Codes', heading: HeadingLevel.HEADING_1 });

  it('keeps the font and size of runs unlike the others, and lines placed on their own', async () => {
    const word = await open([
      heading,
      plain('One line of the text.'),
      plain('Another line of the text.'),
      new Paragraph({
        alignment: 'left',
        children: [new TextRun({ text: 'reset --now', font: 'Consolas', size: 16 })],
      }),
      new Paragraph({ alignment: 'center', children: [new TextRun({ text: 'WARNING', font: 'Arial', size: 21 })] }),
    ]);
    applyFormat(word, { body: { latin: 'Calibri', size_pt: 12, align: 'both' } }, new Set(), []);
    const jc = (paragraph: Element) => attr(firstChild(firstChild(paragraph, 'pPr'), 'jc'), 'val');
    const looks = word.elements.slice(1, 5).map((el) => [fontOf(el), sizeOf(el), jc(el)]);
    expect(looks).toEqual([
      ['Calibri', '24', 'both'],
      ['Calibri', '24', 'both'],
      ['Consolas', '16', 'both'],
      ['Calibri', '24', 'center'],
    ]);
  });

  it('does not take the font from symbols', async () => {
    const word = await open([
      heading,
      new Paragraph({ children: [new TextRun({ text: '\uf0fe', font: 'Wingdings' }), new TextRun('Tick this box.')] }),
    ]);
    applyFormat(word, { body: { latin: 'Calibri' } }, new Set(), []);
    const [symbol, text] = descendants(word.elements[1], 'r').map((el) => firstChild(firstChild(el, 'rPr'), 'rFonts'));
    expect([attr(symbol, 'ascii'), attr(text, 'ascii')]).toEqual(['Wingdings', 'Calibri']);
  });
});
