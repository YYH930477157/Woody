/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Reads Excel (.xlsx) workbooks in this process, as Excel shows them: a merged area has the value
 * of its first cell in every row it spans (what older edits left in the covered cells is not
 * shown, and may be stale or `#REF!`), and struck-out text is marked `~~so~~`. Each sheet is a
 * chapter; its tables are split by {@link sheetParts}, which also masks keys and passwords.
 */

import path from 'path';
import type { Block, Extracted } from '../blocks';
import { children, first, parseXml, readZipParts } from '../extractOoxml';
import { sheetParts, type SheetPart, type SheetRow } from './tables';

export type { SheetPart, SheetRow, SheetTable } from './tables';

export type WorkbookSheet = { name: string; parts: SheetPart[] };

const SHEET_ROWS_MAX = 50_000;
const SHEET_COLUMNS_MAX = 60;

const S_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const sAttr = (node: Element | null | undefined, local: string) => node?.getAttribute(local) || null;

/** Whether an on/off property (`<b/>`, `<strike val="0"/>`) is there and on. */
const isOn = (node: Element | null, local: string): boolean => {
  const property = first(node, S_NS, local);
  return property !== null && !['0', 'false'].includes(sAttr(property, 'val') ?? '1');
};

const strike = (text: string): string => (text.trim() ? `~~${text.trim()}~~` : text);

/** Column index of a cell reference: A1 → 0, AB7 → 27. */
export function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? '';
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

const textOfSheetString = (node: Element | null): string => {
  if (!node) return '';
  const direct = first(node, S_NS, 't');
  if (direct) return direct.textContent ?? '';
  return children(node, S_NS, 'r')
    .map((run) => {
      const text = first(run, S_NS, 't')?.textContent ?? '';
      return isOn(first(run, S_NS, 'rPr'), 'strike') ? strike(text) : text;
    })
    .join('');
};

/** Excel stores 0.1 as 0.10000000000000001 at times; it shows 15 digits. */
const shownNumber = (value: string): string =>
  /^-?\d*\.\d{15,}(?:e[+-]?\d+)?$/i.test(value) ? String(Number(Number(value).toPrecision(15))) : value;

export type CellStyle = { struck: boolean; emphasized: boolean };

/** What each cell format (`cellXfs`) shows: struck out; bold or shaded. */
export function cellStyles(stylesXml: string | undefined): CellStyle[] {
  if (!stylesXml) return [];
  const root = parseXml(stylesXml).documentElement;
  const fonts = children(first(root, S_NS, 'fonts'), S_NS, 'font').map((font) => ({
    struck: isOn(font, 'strike'),
    bold: isOn(font, 'b'),
  }));
  const shaded = children(first(root, S_NS, 'fills'), S_NS, 'fill').map(
    (fill) => sAttr(first(fill, S_NS, 'patternFill'), 'patternType') === 'solid'
  );
  return children(first(root, S_NS, 'cellXfs'), S_NS, 'xf').map((xf) => {
    const font = fonts[Number(sAttr(xf, 'fontId') ?? 0)];
    return {
      struck: font?.struck ?? false,
      emphasized: (font?.bold ?? false) || (shaded[Number(sAttr(xf, 'fillId') ?? 0)] ?? false),
    };
  });
}

type Area = { top: number; bottom: number; left: number; right: number };

const mergedAreas = (root: Element): Area[] =>
  children(first(root, S_NS, 'mergeCells'), S_NS, 'mergeCell').flatMap((merge) => {
    const [from, to] = (sAttr(merge, 'ref') ?? '').split(':');
    if (!from || !to) return [];
    const row = (ref: string) => Number(/\d+$/.exec(ref)?.[0] ?? 0);
    return [{ top: row(from), bottom: row(to), left: columnIndex(from), right: columnIndex(to) }];
  });

/**
 * Gives every row of a merged area the value of its first cell, in the area's first column, and
 * empties what the area covers. Rows that show nothing of their own are left out.
 */
function showMerged(rows: SheetRow[], areas: Area[]): SheetRow[] {
  const covered = new Map<SheetRow, Set<number>>();
  const changes: { row: SheetRow; column: number; text: string }[] = [];
  const at = new Map(rows.map((row) => [row.n, row]));
  for (const area of areas) {
    const text = at.get(area.top)?.cells[area.left] ?? '';
    for (const row of rows) {
      if (row.n < area.top) continue;
      if (row.n > area.bottom) break;
      const hidden = covered.get(row) ?? new Set<number>();
      covered.set(row, hidden);
      for (let column = area.left; column <= Math.min(area.right, SHEET_COLUMNS_MAX - 1); column++) {
        if (row.n === area.top && column === area.left) continue;
        hidden.add(column);
        changes.push({ row, column, text: column === area.left ? text : '' });
      }
    }
  }
  const shown = rows.filter((row) => row.cells.some((cell, column) => cell && !covered.get(row)?.has(column)));
  for (const { row, column, text } of changes) {
    while (row.cells.length <= column) row.cells.push('');
    row.cells[column] = text;
  }
  for (const row of shown) while (row.cells.length > 0 && !row.cells.at(-1)) row.cells.pop();
  return shown;
}

/** One sheet's rows with their numbers in the sheet; empty rows and trailing empty cells dropped. */
export function sheetRows(sheetXml: string, shared: string[], styles: CellStyle[] = []): SheetRow[] {
  const root = parseXml(sheetXml).documentElement;
  const rows: SheetRow[] = [];
  let last = 0;
  for (const row of children(first(root, S_NS, 'sheetData'), S_NS, 'row')) {
    if (rows.length >= SHEET_ROWS_MAX) break;
    const n = Number(sAttr(row, 'r') ?? last + 1);
    last = n;
    const cells: string[] = [];
    let plain = 0;
    let next = 0;
    for (const cell of children(row, S_NS, 'c')) {
      const ref = sAttr(cell, 'r');
      const column = ref ? columnIndex(ref) : next;
      next = column + 1;
      if (column < 0 || column >= SHEET_COLUMNS_MAX) continue;
      const type = sAttr(cell, 't');
      const value = first(cell, S_NS, 'v')?.textContent ?? '';
      let text: string;
      if (type === 's') text = shared[Number(value)] ?? '';
      else if (type === 'inlineStr') text = textOfSheetString(first(cell, S_NS, 'is'));
      else if (type === 'b') text = value === '1' ? 'TRUE' : value === '0' ? 'FALSE' : value;
      else text = type ? value : shownNumber(value);
      text = text.trim();
      const style = styles[Number(sAttr(cell, 's') ?? 0)];
      if (text && style?.struck && !text.startsWith('~~')) text = strike(text);
      if (text && !style?.emphasized) plain++;
      while (cells.length < column) cells.push('');
      cells[column] = text;
    }
    while (cells.length > 0 && !cells.at(-1)) cells.pop();
    if (cells.length > 0) rows.push({ n, cells, ...(plain === 0 ? { emphasized: true } : {}) });
  }
  return showMerged(rows, mergedAreas(root));
}

/** The rows of every sheet as Excel shows them, very hidden sheets left out. */
export async function readSheets(file: string): Promise<{ name: string; rows: SheetRow[] }[]> {
  const parts = await readZipParts(
    file,
    /^xl\/(workbook\.xml|styles\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/
  );
  const workbook = parts.get('xl/workbook.xml');
  if (!workbook) throw new Error('unreadable');
  const shared = children(parseXml(parts.get('xl/sharedStrings.xml') ?? '<sst/>').documentElement, S_NS, 'si').map(
    textOfSheetString
  );
  const styles = cellStyles(parts.get('xl/styles.xml'));
  const targets = new Map<string, string>();
  const rels = parts.get('xl/_rels/workbook.xml.rels');
  if (rels) {
    const root = parseXml(rels).documentElement;
    for (let node = root.firstChild; node; node = node.nextSibling) {
      if (node.nodeType !== 1) continue;
      const rel = node as Element;
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      if (id && target)
        targets.set(id, path.posix.normalize(target.startsWith('/') ? target.slice(1) : `xl/${target}`));
    }
  }
  const sheets: { name: string; rows: SheetRow[] }[] = [];
  for (const sheet of children(first(parseXml(workbook).documentElement, S_NS, 'sheets'), S_NS, 'sheet')) {
    if (sAttr(sheet, 'state') === 'veryHidden') continue;
    const id = sheet.getAttributeNS(R_NS, 'id') || sheet.getAttribute('r:id');
    const target = id ? targets.get(id) : undefined;
    const xml = target ? parts.get(target) : undefined;
    if (!xml) continue;
    sheets.push({ name: (sAttr(sheet, 'name') ?? 'Sheet').trim(), rows: sheetRows(xml, shared, styles) });
  }
  return sheets;
}

/** The sheets of a workbook with their notes and tables, keys and passwords masked. */
export async function readWorkbook(file: string): Promise<WorkbookSheet[]> {
  return (await readSheets(file))
    .map(({ name, rows }) => ({ name, parts: sheetParts(rows) }))
    .filter(({ parts }) => parts.length > 0);
}

/** A workbook as document blocks: a chapter per sheet, a section per table when it has several. */
export async function extractXlsx(file: string): Promise<Extracted> {
  const blocks: Block[] = [];
  for (const sheet of await readWorkbook(file)) {
    blocks.push({ kind: 'heading', level: 1, text: sheet.name });
    const several = sheet.parts.filter((part) => part.kind === 'table').length > 1;
    for (const part of sheet.parts) {
      if (part.kind === 'note') {
        blocks.push({ kind: 'para', text: part.text });
        continue;
      }
      if (part.title) {
        blocks.push(several ? { kind: 'heading', level: 2, text: part.title } : { kind: 'para', text: part.title });
      }
      blocks.push({ kind: 'table', rows: [part.header.cells, ...part.rows.map((row) => row.cells)] });
    }
  }
  return { blocks };
}
