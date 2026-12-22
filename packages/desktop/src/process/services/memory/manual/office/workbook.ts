/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Writes the workbooks a manual run hands to people: a shaded header, wrapped text, choices to pick. */

import type { ZipEntry } from './zip';

export type OutputSheet = {
  name: string;
  /** Column titles with their widths in characters; `choices` become a drop-down list. */
  columns: { title: string; width: number; choices?: string[]; input?: boolean }[];
  rows: string[][];
};

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const CELL_MAX = 32_000;

/** Text for XML, without the control characters a document may not hold. */
export const xmlText = (text: string): string =>
  text
    // oxlint-disable-next-line no-control-regex -- these cannot be written in XML at all
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const columnName = (index: number): string => {
  let name = '';
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  }
  return name;
};

const STYLES =
  `<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
  '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFD9E2F3"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill></fills>' +
  '<borders count="2"><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders>' +
  '<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/>' +
  [2, 0, 3]
    .map(
      (fill) =>
        `<xf fontId="${fill === 2 ? 1 : 0}" fillId="${fill}" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`
    )
    .join('') +
  '</cellXfs></styleSheet>';
const HEADER_STYLE = 1;
const TEXT_STYLE = 2;
const INPUT_STYLE = 3;

function sheetXml(sheet: OutputSheet): string {
  const cell = (text: string, row: number, column: number, style: number) =>
    `<c r="${columnName(column)}${row}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlText(text.slice(0, CELL_MAX))}</t></is></c>`;
  const rows = [
    `<row r="1">${sheet.columns.map((column, index) => cell(column.title, 1, index, HEADER_STYLE)).join('')}</row>`,
    ...sheet.rows.map(
      (row, index) =>
        `<row r="${index + 2}">${sheet.columns
          .map((column, at) => cell(row[at] ?? '', index + 2, at, column.input ? INPUT_STYLE : TEXT_STYLE))
          .join('')}</row>`
    ),
  ];
  const last = sheet.rows.length + 1;
  const lists = sheet.columns.flatMap((column, index) =>
    column.choices && sheet.rows.length
      ? [
          `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${columnName(index)}2:${columnName(index)}${last}"><formula1>"${xmlText(column.choices.join(','))}"</formula1></dataValidation>`,
        ]
      : []
  );
  return (
    `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${sheet.columns.map(({ width }, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>` +
    `<sheetData>${rows.join('')}</sheetData><autoFilter ref="A1:${columnName(sheet.columns.length - 1)}${last}"/>` +
    `${lists.length ? `<dataValidations count="${lists.length}">${lists.join('')}</dataValidations>` : ''}</worksheet>`
  );
}

/** The files of a workbook, for {@link writeZip}. */
export function workbookEntries(sheets: readonly OutputSheet[]): ZipEntry[] {
  const file = (name: string, xml: string): ZipEntry => ({ name, data: Buffer.from(xml, 'utf8') });
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return [
    file(
      '[Content_Types].xml',
      `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>` +
        `${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('')}</Types>`
    ),
    file(
      '_rels/.rels',
      `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    ),
    file(
      'xl/workbook.xml',
      `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets>${sheets
        .map(({ name }, index) => `<sheet name="${xmlText(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
        .join('')}</sheets></workbook>`
    ),
    file(
      'xl/_rels/workbook.xml.rels',
      `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${sheets
        .map(
          (_, index) =>
            `<Relationship Id="rId${index + 1}" Type="${OFFICE}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`
        )
        .join(
          ''
        )}<Relationship Id="rId${sheets.length + 1}" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`
    ),
    file('xl/styles.xml', HEAD + STYLES),
    ...sheets.map((sheet, index) => file(`xl/worksheets/sheet${index + 1}.xml`, sheetXml(sheet))),
  ];
}
