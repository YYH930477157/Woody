/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow } from 'docx';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeDocSample, describeDocxParts, type DocxParts } from '@process/services/todo/docSample';

const NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
].join(' ');

const STYLES = `<w:styles ${NS}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:eastAsia="SimSun" w:hAnsi="Times New Roman"/><w:sz w:val="21"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="a3"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="1"><w:name w:val="heading 1"/><w:basedOn w:val="a3"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="2"><w:name w:val="heading 2"/><w:basedOn w:val="1"/><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="cap"><w:name w:val="TableTitle"/><w:basedOn w:val="a3"/><w:pPr><w:numPr><w:numId w:val="2"/></w:numPr><w:jc w:val="center"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="figcap"><w:name w:val="FigureTitle"/><w:basedOn w:val="a3"/><w:pPr><w:jc w:val="center"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="body0"><w:name w:val="BodyIndent"/><w:basedOn w:val="a3"/><w:pPr><w:ind w:firstLineChars="200" w:firstLine="420"/></w:pPr></w:style>
<w:style w:type="table" w:styleId="grid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style>
</w:styles>`;

const NUMBERING = `<w:numbering ${NS}>
<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:lvlText w:val="%1"/></w:lvl><w:lvl w:ilvl="1"><w:lvlText w:val="%1.%2"/></w:lvl></w:abstractNum>
<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:lvlText w:val="Table %1 - "/></w:lvl></w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

const p = (text: string, style?: string, extra = '') =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
/** A level 1 heading numbered by the paragraph itself, as Word often writes them. */
const h1 = (text: string) => p(text, '1', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>');
const cell = (text: string, fill?: string) =>
  `<w:tc><w:tcPr>${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ''}</w:tcPr><w:p><w:r>${fill ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t>${text}</w:t></w:r></w:p></w:tc>`;
const table = (rows: string[][], fill?: string) =>
  `<w:tbl><w:tblPr><w:tblStyle w:val="grid"/><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid/>${rows
    .map((row, index) => `<w:tr>${row.map((text) => cell(text, index === 0 ? fill : undefined)).join('')}</w:tr>`)
    .join('')}</w:tbl>`;
const box = (lines: string[]) =>
  `<w:txbxContent>${lines.map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`).join('')}</w:txbxContent>`;
/** A cover text box with the fallback copy Word keeps for old readers. */
const cover = (lines: string[]) =>
  `<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:wsp><wps:txbx>${box(lines)}</wps:txbx></wps:wsp></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox>${box(lines)}</v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`;
const toc = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
const picture = '<w:p><w:r><w:drawing/></w:r></w:p>';
const seqCaption = `<w:p><w:pPr><w:pStyle w:val="figcap"/></w:pPr><w:r><w:t xml:space="preserve">Figure </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> SEQ Figure </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t xml:space="preserve"> - Front view</w:t></w:r></w:p>`;
const body = (text: string) =>
  `<w:p><w:pPr><w:pStyle w:val="body0"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`;
const LONG = 'The meter shows its values on the display one after another.';

const DOCUMENT = `<w:document ${NS}><w:body>
${cover(['Demo Manual', 'Model X1'])}
${table([
  ['Revision', 'Date', 'Note'],
  ['V1.0', '2026-01-01', 'First issue'],
])}
${p('Content')}${toc}
${h1('Overview')}${body(LONG)}${body(LONG)}
${h1('Display')}${p('Display Mode', '2')}${body(LONG)}
${p('Default list', 'cap')}${table(
  [
    ['Code', 'Format', 'Description'],
    ['01', 'YY-MM-DD', 'Date'],
  ],
  'D9D9D9'
)}
${p('Buttons', 'cap')}${table(
  [
    ['Button', 'Action', 'Function'],
    ['Scroll', 'Short press', 'Next item'],
  ],
  'D9D9D9'
)}
${picture}${seqCaption}
${h1('Events')}
${p('Event logs', 'cap')}${table(
  [
    ['Log', 'Code', 'Name'],
    ['Standard', '1', 'Power down'],
  ],
  'E6E6E6'
)}
${table([
  ['No', 'Description', 'Capacity'],
  ['01', 'Standard log', '100'],
])}
<w:sectPr><w:headerReference w:type="default" r:id="rIdH"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="624" w:right="851" w:bottom="471" w:left="1134"/></w:sectPr>
</w:body></w:document>`;

const HEADER = `<w:hdr ${NS}><w:tbl><w:tr>${cell('Title:')}${cell('Demo Manual')}<w:tc><w:p><w:r><w:t xml:space="preserve">Page </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:tc></w:tr></w:tbl></w:hdr>`;
const RELS = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdH" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>`;

const PARTS: DocxParts = {
  document: DOCUMENT,
  styles: STYLES,
  numbering: NUMBERING,
  rels: RELS,
  parts: { 'header1.xml': HEADER },
};

describe('the format a sample Word document shows', () => {
  const facts = describeDocxParts('sample.docx', PARTS);

  it('numbers headings from the paragraph or the style, as Word does', () => {
    expect(facts.headings.map((heading) => [heading.level, heading.style, heading.numbering])).toEqual([
      [1, 'heading 1', '1'],
      [2, 'heading 2', '1.1'],
    ]);
    expect(facts.headings[0]).toMatchObject({ latin: 'Arial', east_asian: 'SimSun', size_pt: 12, bold: true });
  });

  it('lists the chapters with their numbers and the caption and columns of each table', () => {
    expect(facts.outline.map((section) => `${section.number} ${section.title}`)).toEqual([
      '1 Overview',
      '2 Display',
      '2.1 Display Mode',
      '3 Events',
    ]);
    expect(facts.outline[2].tables).toEqual([
      { caption: 'Default list', columns: ['Code', 'Format', 'Description'] },
      { caption: 'Buttons', columns: ['Button', 'Action', 'Function'] },
    ]);
    expect(facts.outline[2].figures).toBe(1);
  });

  it('takes a merged first row as the title of a table and the next row as its columns', () => {
    const titled = `<w:tbl><w:tblPr/><w:tr>${cell('Alarm filter 1')}</w:tr><w:tr>${cell('Bit')}${cell('Meaning')}</w:tr><w:tr>${cell('0')}${cell('Clock invalid')}</w:tr></w:tbl>`;
    const spec = describeDocxParts('spec.docx', {
      ...PARTS,
      document: `<w:document ${NS}><w:body>${h1('Events and alarms')}${titled}</w:body></w:document>`,
    });
    expect(spec.outline[0].tables).toEqual([{ caption: 'Alarm filter 1', columns: ['Bit', 'Meaning'] }]);
  });

  it('finds table captions numbered by their style and figure captions numbered by a SEQ field', () => {
    expect(facts.captions.table).toMatchObject({ style: 'TableTitle', label: 'Table 1 - ', position: 'above' });
    expect(facts.captions.figure).toMatchObject({ style: 'FigureTitle', label: 'Figure 1 - ', position: 'below' });
  });

  it('takes the header fill most shaded tables use and reports the ones that differ', () => {
    expect(facts.tables).toMatchObject({
      count: 4,
      header_fill: 'D9D9D9',
      other_fills: ['E6E6E6'],
      unshaded: 1,
      border_pt: 0.5,
      border_color: '000000',
      full_width: true,
    });
  });

  it('reads the properties of tables, their own before those of their style', () => {
    expect(facts.tables).toMatchObject({ place: 'left', row_height_cm: 0, vertical: 'top', rows_split: true });
    const own = DOCUMENT.replaceAll(
      '<w:tblPr>',
      '<w:tblPr><w:jc w:val="center"/><w:tblCellMar><w:left w:w="170" w:type="dxa"/></w:tblCellMar>'
    ).replaceAll('<w:tr>', '<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="340"/></w:trPr>');
    expect(describeDocxParts('own.docx', { ...PARTS, document: own }).tables).toMatchObject({
      place: 'center',
      row_height_cm: 0.6,
      margin_side_cm: 0.3,
      margin_top_cm: 0,
      rows_split: false,
    });
  });

  it('reads cover text boxes once, without the fallback copy', () => {
    expect(facts.front.cover).toEqual(['Demo Manual', 'Model X1']);
  });

  it('finds the revision table and the table of contents in the front matter', () => {
    expect(facts.front).toMatchObject({
      revision_columns: ['Revision', 'Date', 'Note'],
      toc: true,
      toc_title: 'Content',
    });
  });

  it('describes the page, the body text and the page header', () => {
    expect(facts.page).toMatchObject({ paper: 'A4', landscape: false, margins_mm: { top: 11, left: 20 } });
    expect(facts.body).toMatchObject({ style: 'BodyIndent', latin: 'Arial', first_line_chars: 2 });
    expect(facts.header).toMatchObject({ texts: ['Title:', 'Demo Manual', 'Page'], fields: ['PAGE'] });
  });

  it('cuts a very long outline and says so', () => {
    const many = Array.from({ length: 260 }, (_, index) => h1(`Chapter ${index}`)).join('');
    const long = describeDocxParts('long.docx', {
      ...PARTS,
      document: `<w:document ${NS}><w:body>${many}</w:body></w:document>`,
    });
    expect(long.outline).toHaveLength(250);
    expect(long.outline_truncated).toBe(true);
  });

  it('refuses XML that is not a Word document body', () => {
    expect(() => describeDocxParts('bad.docx', { document: '<w:document' })).toThrow('docStandards.sampleUnreadable');
    expect(() => describeDocxParts('bad.docx', { document: `<w:document ${NS}/>` })).toThrow(
      'docStandards.sampleUnreadable'
    );
  });
});

describe('reading a sample file', () => {
  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-sample-'));
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads the headings and tables of a real .docx file', async () => {
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ text: 'Load profile', heading: HeadingLevel.HEADING_1 }),
            new Table({
              rows: [
                new TableRow({
                  children: ['OBIS', 'Capture period'].map(
                    (text) => new TableCell({ children: [new Paragraph(text)] })
                  ),
                }),
                new TableRow({
                  children: ['1-0:99.1.0.255', '15 min'].map(
                    (text) => new TableCell({ children: [new Paragraph(text)] })
                  ),
                }),
              ],
            }),
          ],
        },
      ],
    });
    const file = path.join(dir, 'made.docx');
    fs.writeFileSync(file, await Packer.toBuffer(doc));
    const facts = await describeDocSample(file);
    expect(facts.outline).toEqual([
      {
        level: 1,
        number: '',
        title: 'Load profile',
        tables: [{ caption: '', columns: ['OBIS', 'Capture period'] }],
        figures: 0,
      },
    ]);
  });

  it('refuses a file that is not .docx, and a .docx that is not a Word package', async () => {
    await expect(describeDocSample(path.join(dir, 'spec.pdf'))).rejects.toThrow('docStandards.sampleType');
    const fake = path.join(dir, 'fake.docx');
    fs.writeFileSync(fake, 'not a zip');
    await expect(describeDocSample(fake)).rejects.toThrow('docStandards.sampleUnreadable');
  });
});
