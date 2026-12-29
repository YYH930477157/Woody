/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Reads a sample Word document the user picked and describes its format: page, fonts, heading
 * and caption styles, how tables look, the page header and footer, the front matter, and each
 * chapter's tables. The renderer turns these facts into draft rules for the documentation expert.
 * Everything stays on this computer.
 */

import fs from 'fs';
import path from 'path';
import { DOMParser } from '@xmldom/xmldom';
import yauzl from 'yauzl';
import type {
  DocSampleCaption,
  DocSampleFacts,
  DocSampleFormat,
  DocSampleHeading,
  DocSamplePart,
  DocSampleSection,
  DocSampleTables,
} from '@/common/types/todo/docStandards';

export const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';

/** Largest sample file and part read; a Word document past these is not a format sample. */
export const SAMPLE_MAX_BYTES = 80 * 1024 * 1024;
const PART_MAX_BYTES = 40 * 1024 * 1024;
const OUTLINE_MAX = 250;
const TABLES_PER_SECTION_MAX = 20;
const COLUMNS_MAX = 12;
const CELL_TEXT_MAX = 40;
const COVER_LINES_MAX = 8;

/** The XML parts of a .docx the description needs, by their name in the package. */
export type DocxParts = {
  document: string;
  styles?: string;
  numbering?: string;
  rels?: string;
  /** header1.xml, footer2.xml, ... by file name. */
  parts?: Record<string, string>;
};

// ---------------------------------------------------------------------------------------------
// XML helpers

export const elementChildren = (node: Element | null | undefined, local?: string): Element[] => {
  if (!node) return [];
  const out: Element[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    if (element.namespaceURI === W_NS && (!local || element.localName === local)) out.push(element);
  }
  return out;
};

export const firstChild = (node: Element | null | undefined, local: string): Element | null =>
  elementChildren(node, local)[0] ?? null;

export const descendants = (node: Element | Document | null | undefined, local: string): Element[] =>
  node ? Array.from(node.getElementsByTagNameNS(W_NS, local)) : [];

export const attr = (node: Element | null | undefined, local: string): string | null =>
  node && node.hasAttributeNS(W_NS, local) ? node.getAttributeNS(W_NS, local) : null;

/** An on/off property such as <w:b/>: present and not switched off. */
const isOn = (node: Element | null | undefined): boolean => {
  if (!node) return false;
  const value = attr(node, 'val');
  return value === null || !['0', 'false', 'off', 'none'].includes(value);
};

/** Inside the fallback copy Word keeps of a text box or drawing for old readers. */
const inFallback = (node: Node): boolean => {
  for (let current = node.parentNode; current; current = current.parentNode) {
    if ((current as Element).localName === 'Fallback') return true;
  }
  return false;
};

const wordsIn = (el: Element): string => {
  if (el.localName === 'Fallback') return '';
  const own = el.namespaceURI === W_NS ? el.localName : '';
  if (own === 't') return el.textContent ?? '';
  // A line break or the next paragraph parts words like a space does.
  if (own === 'br' || own === 'cr' || own === 'tab') return ' ';
  // Text boxes are inside elements of other namespaces.
  const words = Array.from(el.childNodes)
    .map((child) => (child.nodeType === 1 ? wordsIn(child as Element) : ''))
    .join('');
  return own === 'p' ? `${words} ` : words;
};
export const textOf = (node: Element | null | undefined): string =>
  node ? wordsIn(node).replace(/\s+/g, ' ').trim() : '';

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export const parseXml = (xml: string): Document => {
  let doc: Document | undefined;
  try {
    doc = new DOMParser({ errorHandler: (): undefined => undefined }).parseFromString(xml, 'text/xml');
  } catch {
    throw new Error('docStandards.sampleUnreadable');
  }
  if (!doc?.documentElement) throw new Error('docStandards.sampleUnreadable');
  return doc;
};

const pictures = (node: Element): number =>
  [...descendants(node, 'drawing'), ...descendants(node, 'pict')].filter((el) => !inFallback(el)).length;

export const hasPicture = (node: Element): boolean => pictures(node) > 0;

const fieldCodes = (node: Element | Document): string[] => {
  const codes = [
    ...descendants(node, 'instrText').map((el) => el.textContent ?? ''),
    ...descendants(node, 'fldSimple').map((el) => attr(el, 'instr') ?? ''),
  ];
  return codes.map((code) => code.trim().split(/\s+/)[0]?.toUpperCase() ?? '').filter(Boolean);
};

// ---------------------------------------------------------------------------------------------
// Styles and numbering

type RawStyle = {
  el: Element;
  id: string;
  name: string;
  type: string;
  basedOn: string | null;
  rPr: Element | null;
  pPr: Element | null;
};

export type Styles = {
  byId: Map<string, RawStyle>;
  defaultRun: Element | null;
  defaultPara: Element | null;
  normalId: string | null;
};

export function readStyles(xml: string | undefined): Styles {
  const styles: Styles = { byId: new Map(), defaultRun: null, defaultPara: null, normalId: null };
  if (!xml) return styles;
  const root = parseXml(xml).documentElement;
  const defaults = firstChild(root, 'docDefaults');
  styles.defaultRun = firstChild(firstChild(defaults, 'rPrDefault'), 'rPr');
  styles.defaultPara = firstChild(firstChild(defaults, 'pPrDefault'), 'pPr');
  for (const style of elementChildren(root, 'style')) {
    const id = attr(style, 'styleId');
    if (!id) continue;
    const type = attr(style, 'type') ?? 'paragraph';
    styles.byId.set(id, {
      el: style,
      id,
      name: attr(firstChild(style, 'name'), 'val') ?? id,
      type,
      basedOn: attr(firstChild(style, 'basedOn'), 'val'),
      rPr: firstChild(style, 'rPr'),
      pPr: firstChild(style, 'pPr'),
    });
    if (type === 'paragraph' && ['1', 'true', 'on'].includes(attr(style, 'default') ?? '')) styles.normalId = id;
  }
  return styles;
}

/** The style and its ancestors, nearest last, without loops. */
function styleChain(styles: Styles, id: string | null): RawStyle[] {
  const chain: RawStyle[] = [];
  const seen = new Set<string>();
  let current = id ? styles.byId.get(id) : undefined;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.unshift(current);
    current = current.basedOn ? styles.byId.get(current.basedOn) : undefined;
  }
  return chain;
}

const ALIGN: Record<string, DocSampleFormat['align']> = {
  left: 'left',
  start: 'left',
  center: 'center',
  right: 'right',
  end: 'right',
  both: 'both',
  distribute: 'both',
};

const emptyFormat = (): DocSampleFormat => ({
  latin: null,
  east_asian: null,
  size_pt: null,
  bold: false,
  align: null,
  first_line_chars: null,
});

function applyRun(format: DocSampleFormat, rPr: Element | null): void {
  if (!rPr) return;
  const fonts = firstChild(rPr, 'rFonts');
  const latin = attr(fonts, 'ascii') ?? attr(fonts, 'hAnsi');
  if (latin) format.latin = latin;
  const eastAsian = attr(fonts, 'eastAsia');
  if (eastAsian) format.east_asian = eastAsian;
  const size = Number(attr(firstChild(rPr, 'sz'), 'val'));
  if (Number.isFinite(size) && size > 0) format.size_pt = size / 2;
  const bold = firstChild(rPr, 'b');
  if (bold) format.bold = isOn(bold);
}

function applyPara(format: DocSampleFormat, pPr: Element | null): void {
  if (!pPr) return;
  const jc = attr(firstChild(pPr, 'jc'), 'val');
  if (jc && ALIGN[jc]) format.align = ALIGN[jc];
  const chars = Number(attr(firstChild(pPr, 'ind'), 'firstLineChars'));
  if (Number.isFinite(chars) && chars > 0) format.first_line_chars = chars / 100;
}

/** Text in the default style: captions can be in it too, so the style alone tells nothing. */
export const isNormal = (styles: Styles, id: string | null): boolean => id === null || id === styles.normalId;

/** The format a paragraph style gives, from the document defaults down its style chain. */
export function styleFormat(styles: Styles, id: string | null): DocSampleFormat {
  const format = emptyFormat();
  applyRun(format, styles.defaultRun);
  applyPara(format, styles.defaultPara);
  for (const style of styleChain(styles, id ?? styles.normalId)) {
    applyRun(format, style.rPr);
    applyPara(format, style.pPr);
  }
  return format;
}

/** A paragraph-property element of the style chain, nearest wins. */
export function styleProp(styles: Styles, id: string | null, local: string): Element | null {
  const chain = styleChain(styles, id);
  for (let index = chain.length - 1; index >= 0; index--) {
    const found = firstChild(chain[index].pPr, local);
    if (found) return found;
  }
  return null;
}

export type Numbering = { lvlText: (numId: string, ilvl: number, styleId: string) => string | null };

export function readNumbering(xml: string | undefined): Numbering {
  if (!xml) return { lvlText: () => null };
  const root = parseXml(xml).documentElement;
  const abstracts = new Map<string, Element>();
  for (const abstract of elementChildren(root, 'abstractNum')) {
    const id = attr(abstract, 'abstractNumId');
    if (id) abstracts.set(id, abstract);
  }
  const nums = new Map<string, Element>();
  for (const num of elementChildren(root, 'num')) {
    const id = attr(num, 'numId');
    const abstract = attr(firstChild(num, 'abstractNumId'), 'val');
    if (id && abstract && abstracts.has(abstract)) nums.set(id, abstracts.get(abstract) as Element);
  }
  return {
    lvlText(numId, ilvl, styleId) {
      const abstract = nums.get(numId);
      if (!abstract) return null;
      const levels = elementChildren(abstract, 'lvl');
      const linked = levels.find((lvl) => attr(firstChild(lvl, 'pStyle'), 'val') === styleId);
      const level = linked ?? levels.find((lvl) => Number(attr(lvl, 'ilvl')) === ilvl);
      return attr(firstChild(level, 'lvlText'), 'val');
    },
  };
}

/** The numbering text of a style ("%1.%2"), when its chain numbers it. */
function styleNumbering(styles: Styles, numbering: Numbering, id: string): string | null {
  const numPr = styleProp(styles, id, 'numPr');
  const numId = attr(firstChild(numPr, 'numId'), 'val');
  if (!numId || numId === '0') return null;
  const ilvl = Number(attr(firstChild(numPr, 'ilvl'), 'val') ?? 0);
  return numbering.lvlText(numId, Number.isFinite(ilvl) ? ilvl : 0, id);
}

/** The numbering text of a paragraph: its own numPr first, then its style's. */
export function paragraphNumbering(
  styles: Styles,
  numbering: Numbering,
  el: Element,
  style: string | null
): string | null {
  const numPr = firstChild(firstChild(el, 'pPr'), 'numPr');
  const numId = attr(firstChild(numPr, 'numId'), 'val');
  if (numId === '0') return null;
  if (numId) {
    const ilvl = Number(attr(firstChild(numPr, 'ilvl'), 'val') ?? 0);
    return numbering.lvlText(numId, Number.isFinite(ilvl) ? ilvl : 0, style ?? '');
  }
  return style ? styleNumbering(styles, numbering, style) : null;
}

/** "%1.%2" → "1.1", "Table %1 - " → "Table 1 - ". */
const sampleNumber = (lvlText: string): string => lvlText.replace(/%\d/g, '1');

// ---------------------------------------------------------------------------------------------
// The body

export type Block = { kind: 'p'; el: Element; style: string | null; text: string } | { kind: 'tbl'; el: Element };

/** The body's paragraphs and tables in order, looking inside content controls. */
function bodyBlocks(body: Element): Block[] {
  const blocks: Block[] = [];
  const walk = (node: Element) => {
    for (const child of elementChildren(node)) {
      if (child.localName === 'p') {
        blocks.push({
          kind: 'p',
          el: child,
          style: attr(firstChild(firstChild(child, 'pPr'), 'pStyle'), 'val'),
          text: textOf(child),
        });
      } else if (child.localName === 'tbl') {
        blocks.push({ kind: 'tbl', el: child });
      } else if (child.localName === 'sdt') {
        walk(firstChild(child, 'sdtContent') as Element);
      }
    }
  };
  walk(body);
  return blocks;
}

export const rowsOf = (table: Element): Element[] => elementChildren(table, 'tr');
export const cellsOf = (row: Element | undefined): Element[] => (row ? elementChildren(row, 'tc') : []);

export function headingLevel(styles: Styles, block: Block): number | null {
  if (block.kind !== 'p' || !block.text) return null;
  const direct = attr(firstChild(firstChild(block.el, 'pPr'), 'outlineLvl'), 'val');
  const value = direct ?? attr(styleProp(styles, block.style, 'outlineLvl'), 'val');
  if (value !== null) {
    const level = Number(value) + 1;
    return level >= 1 && level <= 3 ? level : null;
  }
  const name = block.style ? styles.byId.get(block.style)?.name : undefined;
  const match = name ? /^heading\s*([1-3])$/i.exec(name) : null;
  return match ? Number(match[1]) : null;
}

export const mostCommon = <T>(values: T[]): T | undefined => {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: T | undefined;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
};

const majority = (values: boolean[]): boolean => values.filter(Boolean).length * 2 > values.length;

/** A caption paragraph: a numbered label from its style, or a SEQ field. */
export function captionLabel(styles: Styles, numbering: Numbering, block: Block): string | null {
  if (block.kind !== 'p') return null;
  const lvlText = paragraphNumbering(styles, numbering, block.el, block.style);
  if (lvlText && /%1/.test(lvlText) && /[^\s%\d.\-–:]/.test(lvlText.replace(/%\d/g, ''))) {
    return sampleNumber(lvlText);
  }
  return fieldCodes(block.el).includes('SEQ') ? seqLabel(block.text) : null;
}

/** The label a SEQ caption starts with, e.g. "Table 3 - ". */
export const SEQ_LABEL = /^\D{1,20}?\d+\s*[-–:.．：]?\s*/;

const seqLabel = (text: string): string | null => SEQ_LABEL.exec(text)?.[0] ?? null;

function captionFacts(
  styles: Styles,
  numbering: Numbering,
  blocks: Block[],
  near: (index: number) => 'above' | 'below' | null
): DocSampleCaption | null {
  const seen: { style: string; label: string; position: 'above' | 'below' }[] = [];
  blocks.forEach((block, index) => {
    if (block.kind !== 'p') return;
    const label = captionLabel(styles, numbering, block);
    const position = label ? near(index) : null;
    if (label && position) seen.push({ style: block.style ?? '', label, position });
  });
  const key = mostCommon(seen.map((entry) => `${entry.style}\u0000${entry.position}`));
  if (key === undefined) return null;
  const pick = seen.find((entry) => `${entry.style}\u0000${entry.position}` === key) as (typeof seen)[number];
  const format = styleFormat(styles, pick.style || null);
  return {
    ...format,
    style: styles.byId.get(pick.style)?.name ?? pick.style,
    label: pick.label,
    position: pick.position,
  };
}

/** What Word leaves at the sides of a cell when nothing says otherwise. */
const WORD_CELL_MARGIN_CM = 0.19;

function tableFacts(styles: Styles, tables: Element[], textWidth: number | null): DocSampleTables {
  const fills: (string | null)[] = [];
  const bold: boolean[] = [];
  const aligns: (DocSampleFormat['align'] | null)[] = [];
  const borders: string[] = [];
  const widths: boolean[] = [];
  const repeat: boolean[] = [];
  const places: DocSampleTables['place'][] = [];
  const heights: number[] = [];
  const splits: boolean[] = [];
  const verticals: DocSampleTables['vertical'][] = [];
  const sideMargins: number[] = [];
  const topMargins: number[] = [];
  let cell: DocSampleFormat | null = null;
  for (const table of tables) {
    const rows = rowsOf(table);
    const header = cellsOf(rows[0]);
    const first = header[0];
    const fill = attr(firstChild(firstChild(first, 'tcPr'), 'shd'), 'fill');
    fills.push(fill && !['auto', 'FFFFFF', 'ffffff'].includes(fill) ? fill.toUpperCase() : null);
    const runs = header.flatMap((tc) => descendants(tc, 'r')).filter((run) => textOf(run));
    const headerStyle = attr(firstChild(firstChild(firstChild(first, 'p'), 'pPr'), 'pStyle'), 'val');
    bold.push(
      runs.length > 0
        ? runs.every((run) => isOn(firstChild(firstChild(run, 'rPr'), 'b')))
        : styleFormat(styles, headerStyle).bold
    );
    const paraFormat = emptyFormat();
    applyPara(paraFormat, firstChild(firstChild(first, 'p'), 'pPr'));
    aligns.push(paraFormat.align ?? styleFormat(styles, headerStyle).align);
    const tblPr = firstChild(table, 'tblPr');
    const border = tableProp(styles, tblPr, 'tblBorders', 'top');
    const place = attr(tableProp(styles, tblPr, 'jc'), 'val') ?? '';
    places.push(place === 'center' ? 'center' : place === 'right' || place === 'end' ? 'right' : 'left');
    const usual = rows[1] ?? rows[0];
    heights.push(cm(firstChild(firstChild(usual, 'trPr'), 'trHeight'), 'val') ?? 0);
    splits.push(!isOn(firstChild(firstChild(usual, 'trPr'), 'cantSplit')));
    const box = firstChild(cellsOf(usual)[0], 'tcPr');
    const vertical = attr(firstChild(box, 'vAlign'), 'val');
    verticals.push(vertical === 'center' || vertical === 'bottom' ? vertical : 'top');
    const margin = (...sides: string[]) =>
      sides
        .map((side) => firstChild(firstChild(box, 'tcMar'), side) ?? tableProp(styles, tblPr, 'tblCellMar', side))
        .map((el) => cm(el, 'w'))
        .find((width) => width !== null);
    sideMargins.push(margin('left', 'start') ?? WORD_CELL_MARGIN_CM);
    topMargins.push(margin('top') ?? 0);
    if (border && attr(border, 'val') !== 'nil' && attr(border, 'val') !== 'none') {
      const size = Number(attr(border, 'sz'));
      const color = attr(border, 'color');
      borders.push(
        `${Number.isFinite(size) ? size / 8 : ''}|${color && color !== 'auto' ? color.toUpperCase() : '000000'}`
      );
    }
    const tblW = firstChild(tblPr, 'tblW');
    const type = attr(tblW, 'type');
    const width = attr(tblW, 'w') ?? '';
    widths.push(
      type === 'pct'
        ? width.endsWith('%')
          ? Number(width.slice(0, -1)) >= 90
          : Number(width) >= 4500
        : type === 'dxa' && textWidth !== null
          ? Number(width) >= textWidth * 0.9
          : false
    );
    repeat.push(Boolean(firstChild(firstChild(rows[0], 'trPr'), 'tblHeader')));
    if (!cell && rows[1]) {
      const dataCell = cellsOf(rows[1])[0];
      const para = firstChild(dataCell, 'p');
      const format = styleFormat(styles, attr(firstChild(firstChild(para, 'pPr'), 'pStyle'), 'val'));
      const run = descendants(dataCell, 'r').find((r) => textOf(r));
      applyRun(format, firstChild(run, 'rPr'));
      applyPara(format, firstChild(para, 'pPr'));
      cell = format;
    }
  }
  const headerFill = mostCommon(fills.filter((fill): fill is string => fill !== null)) ?? null;
  const border = mostCommon(borders);
  const [borderPt, borderColor] = border ? border.split('|') : [];
  return {
    count: tables.length,
    header_fill: headerFill,
    unshaded: fills.filter((fill) => fill === null).length,
    other_fills: [...new Set(fills.filter((fill): fill is string => Boolean(fill) && fill !== headerFill))],
    header_bold: majority(bold),
    header_align: mostCommon(aligns) ?? null,
    border_pt: borderPt ? Number(borderPt) : null,
    border_color: borderColor ?? null,
    full_width: majority(widths),
    place: mostCommon(places) ?? 'left',
    row_height_cm: mostCommon(heights) ?? 0,
    vertical: mostCommon(verticals) ?? 'top',
    margin_side_cm: mostCommon(sideMargins) ?? WORD_CELL_MARGIN_CM,
    margin_top_cm: mostCommon(topMargins) ?? 0,
    rows_split: tables.length === 0 || majority(splits),
    cell,
    repeat_header: majority(repeat),
  };
}

/** A property of a table: its own, or that of its style. `names` lead there from tblPr. */
export function tableProp(styles: Styles, tblPr: Element | null, ...names: string[]): Element | null {
  const at = (from: Element | null) => names.reduce(firstChild, from);
  const styleId = attr(firstChild(tblPr, 'tblStyle'), 'val');
  const chain = styleId ? styleChain(styles, styleId).toReversed() : [];
  return [tblPr, ...chain.map((style) => firstChild(style.el, 'tblPr'))].map(at).find(Boolean) ?? null;
}

const cm = (el: Element | null, name: string): number | null => {
  const twips = Number(attr(el, name) ?? NaN);
  return Number.isFinite(twips) ? Math.round(twips * TWIP_MM * 10) / 100 : null;
};

function partFacts(xml: string | undefined): DocSamplePart | null {
  if (!xml) return null;
  const root = parseXml(xml).documentElement;
  const tables = descendants(root, 'tbl');
  const texts = tables.length
    ? tables.flatMap((table) => rowsOf(table).flatMap((row) => cellsOf(row).map(textOf)))
    : descendants(root, 'p').map(textOf);
  const part = {
    texts: texts.filter(Boolean).map((text) => clip(text, 60)),
    fields: [...new Set(fieldCodes(root))],
    pictures: pictures(root),
  };
  return part.texts.length || part.fields.length || part.pictures ? part : null;
}

/** The default header and footer of the last section, else the fullest ones. */
function headerFooter(body: Element, rels: string | undefined, parts: Record<string, string>) {
  const targets = new Map<string, string>();
  if (rels) {
    for (const rel of Array.from(parseXml(rels).getElementsByTagNameNS(REL_NS, 'Relationship'))) {
      targets.set(rel.getAttribute('Id') ?? '', path.posix.basename(rel.getAttribute('Target') ?? ''));
    }
  }
  const sections = descendants(body, 'sectPr');
  const pick = (kind: 'header' | 'footer'): DocSamplePart | null => {
    for (const section of sections.toReversed()) {
      const reference = elementChildren(section, `${kind}Reference`).find(
        (ref) => (attr(ref, 'type') ?? 'default') === 'default'
      );
      const id = reference?.getAttributeNS(R_NS, 'id');
      const facts = partFacts(id ? parts[targets.get(id) ?? ''] : undefined);
      if (facts) return facts;
    }
    const all = Object.entries(parts)
      .filter(([name]) => name.startsWith(kind))
      .map(([, xml]) => partFacts(xml))
      .filter((facts): facts is DocSamplePart => facts !== null);
    return all.toSorted((a, b) => b.texts.length + b.fields.length - (a.texts.length + a.fields.length))[0] ?? null;
  };
  return { header: pick('header'), footer: pick('footer') };
}

const TWIP_MM = 25.4 / 1440;
/** Paper sizes match within 2 mm. */
const near = (a: number, b: number): boolean => Math.abs(a - b) <= 2;
const mm = (twips: string | null): number => Math.round(Number(twips ?? 0) * TWIP_MM * 10) / 10;

function pageFacts(body: Element): DocSampleFacts['page'] {
  const section = descendants(body, 'sectPr').at(-1);
  const size = firstChild(section, 'pgSz');
  if (!size) return null;
  const width = mm(attr(size, 'w'));
  const height = mm(attr(size, 'h'));
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  const paper =
    near(short, 210) && near(long, 297)
      ? 'A4'
      : near(short, 297) && near(long, 420)
        ? 'A3'
        : near(short, 215.9) && near(long, 279.4)
          ? 'Letter'
          : null;
  const margins = firstChild(section, 'pgMar');
  return {
    paper,
    landscape: attr(size, 'orient') === 'landscape' || width > height,
    width_mm: width,
    height_mm: height,
    margins_mm: {
      top: mm(attr(margins, 'top')),
      right: mm(attr(margins, 'right')),
      bottom: mm(attr(margins, 'bottom')),
      left: mm(attr(margins, 'left')),
    },
  };
}

type Paragraph = Extract<Block, { kind: 'p' }>;

/** A paragraph's format: its style, then its own paragraph and first-run formatting. */
function paragraphFormat(styles: Styles, block: Paragraph): DocSampleFormat {
  const format = styleFormat(styles, block.style);
  applyPara(format, firstChild(block.el, 'pPr'));
  const run = descendants(block.el, 'r').find((r) => !inFallback(r) && textOf(r));
  applyRun(format, firstChild(run, 'rPr'));
  return format;
}

/** The format most of these paragraphs have. */
function commonFormat(styles: Styles, blocks: Paragraph[]): DocSampleFormat {
  const formats = blocks.map((block) => paragraphFormat(styles, block));
  const key = mostCommon(formats.map((format) => JSON.stringify(format)));
  return key ? (JSON.parse(key) as DocSampleFormat) : emptyFormat();
}

/** A front-matter paragraph's lines: its own text, then the paragraphs of its text boxes. */
function coverLines(block: Paragraph): string[] {
  const boxes = descendants(block.el, 'txbxContent').filter((box) => !inFallback(box));
  if (boxes.length === 0) return block.text ? [block.text] : [];
  return boxes.flatMap((box) => descendants(box, 'p').map(textOf)).filter(Boolean);
}

/** Describe the format of a Word document from its XML parts. */
/** Names of the paragraph style for notes to whoever writes a chapter; they are not part of a manual. */
const GUIDE_STYLES = new Set(['编写说明', 'writing guide']);
export const isGuideStyle = (styles: Styles, id: string | null): boolean =>
  GUIDE_STYLES.has((id ? styles.byId.get(id)?.name : undefined)?.toLowerCase() ?? '');

export function describeDocxParts(file: string, input: DocxParts): DocSampleFacts {
  const doc = parseXml(input.document);
  const body = descendants(doc, 'body')[0];
  if (!body) throw new Error('docStandards.sampleUnreadable');
  const styles = readStyles(input.styles);
  const numbering = readNumbering(input.numbering);
  const blocks = bodyBlocks(body);
  const section = descendants(body, 'sectPr').at(-1);
  const pgSz = firstChild(section, 'pgSz');
  const pgMar = firstChild(section, 'pgMar');
  const textWidth = pgSz
    ? Number(attr(pgSz, 'w')) - Number(attr(pgMar, 'left') ?? 0) - Number(attr(pgMar, 'right') ?? 0)
    : null;
  const styleName = (id: string | null) => (id ? (styles.byId.get(id)?.name ?? id) : '');
  const numberingOf = (block: Paragraph) => paragraphNumbering(styles, numbering, block.el, block.style);

  // Headings: the style and format most used at each level.
  const levels = blocks.map((block) => headingLevel(styles, block));
  const firstHeading = Math.max(
    0,
    levels.findIndex((level) => level !== null)
  );
  const headings: DocSampleHeading[] = [];
  for (const level of [1, 2, 3]) {
    const used = blocks.filter((block, index): block is Paragraph => levels[index] === level && block.kind === 'p');
    if (used.length === 0) continue;
    const style = mostCommon(used.map((block) => block.style)) ?? null;
    const lvlText = mostCommon(used.map(numberingOf));
    headings.push({
      ...commonFormat(styles, used),
      level,
      style: styleName(style),
      numbering: lvlText ? sampleNumber(lvlText) : null,
    });
  }

  // Captions: numbered paragraphs right before or after a table, or around a picture.
  const tableCaption = captionFacts(styles, numbering, blocks, (index) => {
    if (blocks[index + 1]?.kind === 'tbl') return 'above';
    if (blocks[index - 1]?.kind === 'tbl') return 'below';
    return null;
  });
  const isPictureBlock = (block: Block | undefined) => block?.kind === 'p' && hasPicture(block.el);
  const figureCaption = captionFacts(styles, numbering, blocks, (index) => {
    if (isPictureBlock(blocks[index]) || isPictureBlock(blocks[index - 1])) return 'below';
    if (isPictureBlock(blocks[index + 1])) return 'above';
    return null;
  });
  const captionStyles = new Set(
    [tableCaption, figureCaption].filter((caption) => caption !== null).map((caption) => caption.style)
  );

  // Tables in the chapters, without one-cell notes boxes.
  const chapters = blocks.slice(firstHeading);
  const chapterTables = chapters
    .filter((block): block is Extract<Block, { kind: 'tbl' }> => block.kind === 'tbl')
    .map((block) => block.el)
    .filter((table) => rowsOf(table).length >= 2 && cellsOf(rowsOf(table)[0]).length >= 2);

  // The body: the most used plain paragraph style in the chapters, with the format its text has.
  const texts = chapters.filter(
    (block, index): block is Paragraph =>
      block.kind === 'p' &&
      levels[index + firstHeading] === null &&
      block.text.length > 30 &&
      !isGuideStyle(styles, block.style) &&
      !captionLabel(styles, numbering, block) &&
      (isNormal(styles, block.style) || !captionStyles.has(styleName(block.style)))
  );
  // Steps and points only stand in when a document has no other text.
  const unlisted = texts.filter((block) => !numberingOf(block));
  const plain = unlisted.length > 0 ? unlisted : texts;
  const bodyStyle = mostCommon(plain.map((block) => block.style ?? styles.normalId ?? ''));
  const bodyBlocksOfStyle = plain.filter((block) => (block.style ?? styles.normalId ?? '') === bodyStyle);

  // Front matter: cover lines, the revision table, the table of contents.
  const front = blocks.slice(0, levels.some((level) => level !== null) ? firstHeading : blocks.length);
  const isToc = (block: Block) =>
    block.kind === 'p' &&
    (fieldCodes(block.el).includes('TOC') ||
      descendants(block.el, 'docPartGallery').some((el) => /table of contents/i.test(attr(el, 'val') ?? '')));
  const tocIndex = front.findIndex(isToc);
  const tocSdt = descendants(body, 'docPartGallery').some((el) => /table of contents/i.test(attr(el, 'val') ?? ''));
  const coverEnds = [front.findIndex((block) => block.kind === 'tbl'), tocIndex].filter((index) => index >= 0);
  const cover = front
    .slice(0, coverEnds.length ? Math.min(...coverEnds) : front.length)
    .filter((block): block is Paragraph => block.kind === 'p')
    .flatMap(coverLines)
    .slice(0, COVER_LINES_MAX)
    .map((line) => clip(line, 80));
  const revision = front.find(
    (block): block is Extract<Block, { kind: 'tbl' }> =>
      block.kind === 'tbl' && cellsOf(rowsOf(block.el)[0]).length >= 3 && rowsOf(block.el).length >= 2
  );
  const tocTitle =
    tocIndex > 0
      ? front
          .slice(0, tocIndex)
          .toReversed()
          .find((block): block is Paragraph => block.kind === 'p' && block.text !== '')
      : undefined;

  // The outline, with each section's tables.
  const outline: DocSampleSection[] = [];
  const counters = [0, 0, 0];
  let truncated = false;
  blocks.forEach((block, index) => {
    const level = levels[index];
    if (level !== null && block.kind === 'p') {
      if (outline.length >= OUTLINE_MAX) {
        truncated = true;
        return;
      }
      counters[level - 1] += 1;
      for (let deeper = level; deeper < counters.length; deeper++) counters[deeper] = 0;
      outline.push({
        level,
        number: numberingOf(block) ? counters.slice(0, level).join('.') : '',
        title: clip(block.text, 80),
        tables: [],
        figures: 0,
      });
      return;
    }
    const current = outline.at(-1);
    if (!current || truncated) return;
    if (block.kind === 'p') {
      current.figures += hasPicture(block.el) ? 1 : 0;
      return;
    }
    if (current.tables.length >= TABLES_PER_SECTION_MAX) return;
    // A first row of one merged cell is the table's title; the columns are in the next row.
    const rows = rowsOf(block.el);
    const titled = cellsOf(rows[0]).length === 1 && cellsOf(rows[1]).length >= 2;
    const title = titled ? textOf(cellsOf(rows[0])[0]) : '';
    const header = cellsOf(rows[titled ? 1 : 0]).map((tc) => clip(textOf(tc), CELL_TEXT_MAX));
    if (header.length < 2) return;
    const captionBlock = [blocks[index - 1], blocks[index + 1]].find(
      (candidate): candidate is Paragraph => candidate?.kind === 'p' && captionStyles.has(styleName(candidate.style))
    );
    // A caption numbered by Word holds only its text; a SEQ caption also holds its label.
    const caption = captionBlock
      ? numberingOf(captionBlock)
        ? captionBlock.text
        : captionBlock.text.replace(SEQ_LABEL, '')
      : title;
    current.tables.push({ caption: clip(caption, 80), columns: header.slice(0, COLUMNS_MAX) });
  });

  const { header, footer } = headerFooter(body, input.rels, input.parts ?? {});
  return {
    file,
    page: pageFacts(body),
    body:
      bodyStyle !== undefined
        ? { ...commonFormat(styles, bodyBlocksOfStyle), style: styleName(bodyStyle || null) || 'Normal' }
        : null,
    headings,
    captions: { table: tableCaption, figure: figureCaption },
    tables: tableFacts(styles, chapterTables, textWidth),
    header,
    footer,
    front: {
      cover,
      revision_columns: revision ? cellsOf(rowsOf(revision.el)[0]).map((tc) => clip(textOf(tc), CELL_TEXT_MAX)) : null,
      toc: tocIndex >= 0 || tocSdt,
      toc_title: tocTitle ? clip(tocTitle.text, 40) : null,
    },
    outline,
    outline_truncated: truncated,
  };
}

// ---------------------------------------------------------------------------------------------
// Reading the file

const WANTED =
  /^word\/(document|styles|numbering)\.xml$|^word\/_rels\/document\.xml\.rels$|^word\/(header|footer)\d*\.xml$/;

/** The XML parts of a .docx file. */
export async function readDocxParts(file: string): Promise<DocxParts> {
  const stat = await fs.promises.stat(file);
  if (stat.size > SAMPLE_MAX_BYTES) throw new Error('docStandards.sampleTooLarge');
  const buffer = await fs.promises.readFile(file);
  const entries = await new Promise<Map<string, string>>((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (openError, zip) => {
      if (openError || !zip) {
        reject(new Error('docStandards.sampleUnreadable'));
        return;
      }
      const found = new Map<string, string>();
      zip.on('entry', (entry: yauzl.Entry) => {
        if (!WANTED.test(entry.fileName) || entry.uncompressedSize > PART_MAX_BYTES) {
          zip.readEntry();
          return;
        }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) {
            reject(new Error('docStandards.sampleUnreadable'));
            return;
          }
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          stream.on('error', () => reject(new Error('docStandards.sampleUnreadable')));
          stream.on('end', () => {
            found.set(entry.fileName, Buffer.concat(chunks).toString('utf8'));
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => resolve(found));
      zip.on('error', () => reject(new Error('docStandards.sampleUnreadable')));
      zip.readEntry();
    });
  });
  const document = entries.get('word/document.xml');
  if (!document) throw new Error('docStandards.sampleUnreadable');
  const parts: Record<string, string> = {};
  for (const [name, xml] of entries) {
    if (/^word\/(header|footer)\d*\.xml$/.test(name)) parts[path.posix.basename(name)] = xml;
  }
  return {
    document,
    styles: entries.get('word/styles.xml'),
    numbering: entries.get('word/numbering.xml'),
    rels: entries.get('word/_rels/document.xml.rels'),
    parts,
  };
}

/** Describe a sample .docx the user picked. */
export async function describeDocSample(file: string): Promise<DocSampleFacts> {
  if (path.extname(file).toLowerCase() !== '.docx') throw new Error('docStandards.sampleType');
  return describeDocxParts(path.basename(file), await readDocxParts(file));
}
