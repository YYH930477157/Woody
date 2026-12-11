/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Reads Word (.docx) and Excel (.xlsx) files into blocks, in this process: no other program
 * opens the file, which matters on computers whose encryption only lets listed programs read.
 * Word keeps its heading levels (styles and outline levels) and the numbers Word would show in
 * front of numbered headings and list items; tables keep their rows, merged cells filled in.
 * Excel gives one chapter per sheet with its rows as a table.
 */

import fs from 'fs';
import path from 'path';
import { DOMParser } from '@xmldom/xmldom';
import yauzl from 'yauzl';
import type { Block, Extracted } from './blocks';

export const FILE_MAX_BYTES = 200 * 1024 * 1024;
const PART_MAX_BYTES = 120 * 1024 * 1024;
const TOTAL_PARTS_MAX_BYTES = 200 * 1024 * 1024;
const SHEET_ROWS_MAX = 50_000;
const SHEET_COLUMNS_MAX = 60;

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const S_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

/** The parts of a zip package whose names match, as text. */
export async function readZipParts(file: string, wanted: RegExp): Promise<Map<string, string>> {
  const stat = await fs.promises.stat(file);
  if (stat.size > FILE_MAX_BYTES) throw new Error('tooLarge');
  const buffer = await fs.promises.readFile(file);
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (openError, zip) => {
      if (openError || !zip) {
        reject(new Error('unreadable'));
        return;
      }
      let settled = false;
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        zip.close();
        reject(error);
      };
      const found = new Map<string, string>();
      let totalBytes = 0;
      zip.on('entry', (entry: yauzl.Entry) => {
        if (settled) return;
        if (!wanted.test(entry.fileName) || entry.uncompressedSize > PART_MAX_BYTES) {
          zip.readEntry();
          return;
        }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) {
            fail(new Error('unreadable'));
            return;
          }
          const chunks: Buffer[] = [];
          let partBytes = 0;
          stream.on('data', (chunk: Buffer) => {
            if (settled) return;
            partBytes += chunk.length;
            totalBytes += chunk.length;
            if (partBytes > PART_MAX_BYTES || totalBytes > TOTAL_PARTS_MAX_BYTES) {
              stream.destroy();
              fail(new Error('tooLarge'));
              return;
            }
            chunks.push(chunk);
          });
          stream.on('error', () => fail(new Error('unreadable')));
          stream.on('end', () => {
            if (settled) return;
            found.set(entry.fileName, Buffer.concat(chunks).toString('utf8'));
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => {
        if (!settled) {
          settled = true;
          resolve(found);
        }
      });
      zip.on('error', () => fail(new Error('unreadable')));
      zip.readEntry();
    });
  });
}

const parseXml = (xml: string): Document =>
  new DOMParser({ errorHandler: (): undefined => undefined }).parseFromString(xml, 'text/xml') as unknown as Document;

const children = (node: Element | null | undefined, ns: string, local?: string): Element[] => {
  if (!node) return [];
  const out: Element[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    if (element.namespaceURI === ns && (!local || element.localName === local)) out.push(element);
  }
  return out;
};
const first = (node: Element | null | undefined, ns: string, local: string): Element | null =>
  children(node, ns, local)[0] ?? null;
const attrOf = (node: Element | null | undefined, ns: string, local: string): string | null => {
  if (!node) return null;
  const value = node.getAttributeNS(ns, local) || node.getAttribute(`w:${local}`) || node.getAttribute(local);
  return value === '' ? null : value;
};
const wAttr = (node: Element | null | undefined, local: string) => attrOf(node, W_NS, local);
const wFirst = (node: Element | null | undefined, local: string) => first(node, W_NS, local);

// ---------------------------------------------------------------------------------------------
// Word

type Style = { name: string; basedOn: string | null; pPr: Element | null };
type Level = { fmt: string; text: string; start: number; style: string | null };

function readStyles(xml: string | undefined): Map<string, Style> {
  const styles = new Map<string, Style>();
  if (!xml) return styles;
  for (const style of children(parseXml(xml).documentElement, W_NS, 'style')) {
    const id = wAttr(style, 'styleId');
    if (!id) continue;
    styles.set(id, {
      name: wAttr(wFirst(style, 'name'), 'val') ?? id,
      basedOn: wAttr(wFirst(style, 'basedOn'), 'val'),
      pPr: wFirst(style, 'pPr'),
    });
  }
  return styles;
}

/** A paragraph property from the style or the nearest style it is based on. */
function styleProp(styles: Map<string, Style>, id: string | null, local: string): Element | null {
  const seen = new Set<string>();
  let current = id;
  while (current && !seen.has(current)) {
    seen.add(current);
    const style = styles.get(current);
    if (!style) return null;
    const found = wFirst(style.pPr, local);
    if (found) return found;
    current = style.basedOn;
  }
  return null;
}

/** Numbering definitions: numId → the levels of its abstract definition and its key. */
function readNumbering(xml: string | undefined): Map<string, { key: string; levels: Level[] }> {
  const nums = new Map<string, { key: string; levels: Level[] }>();
  if (!xml) return nums;
  const root = parseXml(xml).documentElement;
  const abstracts = new Map<string, Level[]>();
  for (const abstract of children(root, W_NS, 'abstractNum')) {
    const id = wAttr(abstract, 'abstractNumId');
    if (!id) continue;
    const levels: Level[] = [];
    for (const lvl of children(abstract, W_NS, 'lvl')) {
      const index = Number(wAttr(lvl, 'ilvl') ?? 0);
      const rawStart = wAttr(wFirst(lvl, 'start'), 'val');
      const parsedStart = rawStart !== null ? Number(rawStart) : NaN;
      levels[index] = {
        fmt: wAttr(wFirst(lvl, 'numFmt'), 'val') ?? 'decimal',
        text: wAttr(wFirst(lvl, 'lvlText'), 'val') ?? '',
        start: Number.isFinite(parsedStart) ? parsedStart : 1,
        style: wAttr(wFirst(lvl, 'pStyle'), 'val'),
      };
    }
    abstracts.set(id, levels);
  }
  for (const num of children(root, W_NS, 'num')) {
    const id = wAttr(num, 'numId');
    const abstract = wAttr(wFirst(num, 'abstractNumId'), 'val');
    if (id && abstract && abstracts.has(abstract)) nums.set(id, { key: abstract, levels: abstracts.get(abstract)! });
  }
  return nums;
}

const ROMAN: [number, string][] = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
];
const CHINESE = '零一二三四五六七八九';

/** A counter value as Word shows it for the given number format. */
export function formatCounter(value: number, fmt: string): string {
  switch (fmt) {
    case 'upperLetter':
    case 'lowerLetter': {
      if (value < 1) return String(value);
      const letter = String.fromCharCode(65 + ((value - 1) % 26)).repeat(Math.floor((value - 1) / 26) + 1);
      return fmt === 'upperLetter' ? letter : letter.toLowerCase();
    }
    case 'upperRoman':
    case 'lowerRoman': {
      if (value < 1) return String(value);
      let rest = value;
      let out = '';
      for (const [n, s] of ROMAN) {
        while (rest >= n) {
          out += s;
          rest -= n;
        }
      }
      return fmt === 'upperRoman' ? out.toUpperCase() : out;
    }
    case 'chineseCounting':
    case 'chineseCountingThousand':
    case 'taiwaneseCounting':
    case 'ideographDigital': {
      if (value < 0) return String(value);
      if (value < 10) return CHINESE[value];
      if (value < 20) return `十${value % 10 ? CHINESE[value % 10] : ''}`;
      if (value < 100) return `${CHINESE[Math.floor(value / 10)]}十${value % 10 ? CHINESE[value % 10] : ''}`;
      return String(value);
    }
    case 'decimalZero':
      return value >= 0 && value < 10 ? `0${value}` : String(value);
    default:
      return String(value);
  }
}

/** Counts numbered paragraphs the way Word shows them: per definition and level. */
function numberer(nums: Map<string, { key: string; levels: Level[] }>) {
  const counters = new Map<string, number[]>();
  return (numId: string, ilvl: number): string | null => {
    const num = nums.get(numId);
    const level = num?.levels[ilvl];
    if (!num || !level) return null;
    if (level.fmt === 'bullet') return '-';
    if (level.fmt === 'none') return null;
    const values = counters.get(num.key) ?? [];
    values[ilvl] = (values[ilvl] ?? level.start - 1) + 1;
    values.length = ilvl + 1;
    counters.set(num.key, values);
    const label = level.text.replace(/%(\d)/g, (_, n: string) => {
      const index = Number(n) - 1;
      const at = num.levels[index];
      return formatCounter(values[index] ?? at?.start ?? 1, index === ilvl ? level.fmt : (at?.fmt ?? 'decimal'));
    });
    return label.trim() || null;
  };
}

/** The visible text of a paragraph or cell: text, tabs and breaks; deleted text and field codes left out. */
function textOf(node: Element): string {
  let out = '';
  const walk = (element: Element) => {
    for (let child = element.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      if (el.namespaceURI !== W_NS) {
        // Word wraps text boxes in mc:AlternateContent with both Choice and Fallback copies; skip Fallback.
        if (el.namespaceURI === MC_NS && el.localName === 'Fallback') continue;
        // Text boxes and drawings keep their text inside wps/v namespaces.
        walk(el);
        continue;
      }
      switch (el.localName) {
        case 't':
          out += el.textContent ?? '';
          break;
        case 'tab':
          out += ' ';
          break;
        case 'br':
        case 'cr':
          out += '\n';
          break;
        case 'p':
          if (out && !out.endsWith('\n')) out += '\n';
          walk(el);
          break;
        case 'del':
        case 'instrText':
        case 'delText':
        case 'pPr':
        case 'rPr':
          break;
        default:
          walk(el);
      }
    }
  };
  walk(node);
  return out;
}

const HEADING_NAME = /^(?:heading|标题)\s*(\d)$/i;

/** Blocks of a .docx document part, with its styles and numbering. */
export function docxBlocks(documentXml: string, stylesXml?: string, numberingXml?: string): Block[] {
  const styles = readStyles(stylesXml);
  const number = numberer(readNumbering(numberingXml));
  const body = first(parseXml(documentXml).documentElement, W_NS, 'body');
  const blocks: Block[] = [];

  const headingLevel = (pPr: Element | null, style: string | null): number | null => {
    const outline = wAttr(wFirst(pPr, 'outlineLvl'), 'val') ?? wAttr(styleProp(styles, style, 'outlineLvl'), 'val');
    if (outline !== null) {
      const level = Number(outline) + 1;
      return level >= 1 && level <= 9 ? level : null;
    }
    const match = style ? HEADING_NAME.exec(styles.get(style)?.name ?? '') : null;
    return match ? Number(match[1]) : null;
  };

  const numberOf = (pPr: Element | null, style: string | null): string | null => {
    const own = wFirst(pPr, 'numPr');
    const numPr = own ?? styleProp(styles, style, 'numPr');
    const numId = wAttr(wFirst(numPr, 'numId'), 'val');
    if (!numId || numId === '0') return null;
    const ilvl = Number(wAttr(wFirst(numPr, 'ilvl'), 'val') ?? 0);
    return number(numId, Number.isFinite(ilvl) ? ilvl : 0);
  };

  const paragraph = (p: Element) => {
    const pPr = wFirst(p, 'pPr');
    const style = wAttr(wFirst(pPr, 'pStyle'), 'val');
    // Word numbers empty list paragraphs too, so they advance the counter before being dropped.
    const label = numberOf(pPr, style);
    const text = textOf(p).trim();
    if (!text) return;
    const level = headingLevel(pPr, style);
    const shown = label ? (label === '-' ? `- ${text}` : `${label} ${text}`) : text;
    if (level !== null && text.length <= 200) blocks.push({ kind: 'heading', level, text: shown });
    else blocks.push({ kind: 'para', text: shown });
  };

  const table = (tbl: Element) => {
    const rows: string[][] = [];
    for (const tr of children(tbl, W_NS, 'tr')) {
      const row: string[] = [];
      for (const tc of children(tr, W_NS, 'tc')) {
        const tcPr = wFirst(tc, 'tcPr');
        const span = Math.max(1, Number(wAttr(wFirst(tcPr, 'gridSpan'), 'val') ?? 1));
        const merge = wFirst(tcPr, 'vMerge');
        const column = row.length;
        // A continued vertical merge shows the text of the cell above.
        const text = merge && wAttr(merge, 'val') !== 'restart' ? (rows.at(-1)?.[column] ?? '') : textOf(tc).trim();
        row.push(text, ...Array.from({ length: span - 1 }, () => ''));
      }
      if (row.some((cell) => cell.trim())) rows.push(row);
    }
    if (rows.length > 0) blocks.push({ kind: 'table', rows });
  };

  const walk = (node: Element | null) => {
    for (const child of children(node, W_NS)) {
      if (child.localName === 'p') paragraph(child);
      else if (child.localName === 'tbl') table(child);
      else if (child.localName === 'sdt') walk(wFirst(child, 'sdtContent'));
      else if (child.localName === 'customXml') walk(child);
    }
  };
  walk(body);
  return blocks;
}

export async function extractDocx(file: string): Promise<Extracted> {
  const parts = await readZipParts(file, /^word\/(document|styles|numbering)\.xml$/);
  const document = parts.get('word/document.xml');
  if (!document) throw new Error('unreadable');
  return { blocks: docxBlocks(document, parts.get('word/styles.xml'), parts.get('word/numbering.xml')) };
}

// ---------------------------------------------------------------------------------------------
// Excel

const sAttr = (node: Element | null | undefined, local: string) => node?.getAttribute(local) || null;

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
    .map((run) => first(run, S_NS, 't')?.textContent ?? '')
    .join('');
};

/** One sheet's rows; empty rows dropped, trailing empty cells trimmed. */
export function sheetRows(sheetXml: string, shared: string[]): string[][] {
  const data = first(parseXml(sheetXml).documentElement, S_NS, 'sheetData');
  const rows: string[][] = [];
  for (const row of children(data, S_NS, 'row')) {
    if (rows.length >= SHEET_ROWS_MAX) break;
    const cells: string[] = [];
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
      else text = value;
      while (cells.length < column) cells.push('');
      cells[column] = text.trim();
    }
    while (cells.length > 0 && !cells.at(-1)) cells.pop();
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

export async function extractXlsx(file: string): Promise<Extracted> {
  const parts = await readZipParts(
    file,
    /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/
  );
  const workbook = parts.get('xl/workbook.xml');
  if (!workbook) throw new Error('unreadable');
  const shared = children(parseXml(parts.get('xl/sharedStrings.xml') ?? '<sst/>').documentElement, S_NS, 'si').map(
    textOfSheetString
  );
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
  const sheets = first(parseXml(workbook).documentElement, S_NS, 'sheets');
  const blocks: Block[] = [];
  for (const sheet of children(sheets, S_NS, 'sheet')) {
    if (sAttr(sheet, 'state') === 'veryHidden') continue;
    const name = sAttr(sheet, 'name') ?? 'Sheet';
    const id = attrOf(sheet, R_NS, 'id') ?? sheet.getAttribute('r:id');
    const target = id ? targets.get(id) : undefined;
    const xml = target ? parts.get(target) : undefined;
    if (!xml) continue;
    const rows = sheetRows(xml, shared);
    if (rows.length === 0) continue;
    blocks.push({ kind: 'heading', level: 1, text: name });
    blocks.push({ kind: 'table', rows });
  }
  return { blocks };
}
