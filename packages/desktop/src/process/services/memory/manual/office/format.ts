/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Puts the format the user ticked in the document standards on a built manual. It is set on the
 * paragraphs themselves: changing the template's styles would also change what is based on them,
 * such as the cover, the page headers and the table of contents.
 */

import { NO_FILL, type DocFormat, type DocFormatPart, type DocPartFormat } from '@/common/types/todo/docFormat';
import type { DocSampleFormat } from '@/common/types/todo/docStandards';
import {
  attr,
  captionLabel,
  cellsOf,
  descendants,
  elementChildren,
  firstChild,
  hasPicture,
  headingLevel,
  mostCommon,
  paragraphNumbering,
  rowsOf,
  styleFormat,
  tableProp,
  W_NS,
  type Styles,
} from '@process/services/todo/docSample';
import { blockOf, sampleRows, xmlOf, type WordFile } from './template';

/** Children of property elements in the order Word requires; only what stands near ours matters. */
const ORDER: Record<string, readonly string[]> = {
  rPr: (
    'rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish ' +
    'webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang ' +
    'eastAsianLayout specVanish oMath'
  ).split(' '),
  pPr: (
    'pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs ' +
    'suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd ' +
    'snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment ' +
    'textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange'
  ).split(' '),
  tcPr: 'cnfStyle tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar textDirection tcFitText vAlign hideMark'.split(
    ' '
  ),
  trPr: (
    'cnfStyle divId gridBefore gridAfter wBefore wAfter cantSplit trHeight tblHeader tblCellSpacing jc hidden ins del ' +
    'trPrChange'
  ).split(' '),
  tblPr: (
    'tblStyle tblpPr tblOverlap bidiVisual tblStyleRowBandSize tblStyleColBandSize tblW jc tblCellSpacing tblInd ' +
    'tblBorders shd tblLayout tblCellMar tblLook tblCaption tblDescription'
  ).split(' '),
};

const create = (near: Element, name: string): Element => near.ownerDocument.createElementNS(W_NS, `w:${name}`);
const set = (el: Element, name: string, value: string): void => el.setAttributeNS(W_NS, `w:${name}`, value);

/** The child `name` of a properties element, made in its place when it is not there. */
function childOf(properties: Element, name: string): Element {
  const found = firstChild(properties, name);
  if (found) return found;
  const order = ORDER[properties.localName];
  const after = elementChildren(properties).find((el) => order.indexOf(el.localName) > order.indexOf(name)) ?? null;
  return properties.insertBefore(create(properties, name), after);
}

/** The properties element of a paragraph, run, cell or table: always its first child. */
const propertiesOf = (el: Element, name: string): Element =>
  firstChild(el, name) ?? el.insertBefore(create(el, name), el.firstChild);

const drop = (properties: Element, name: string): void => {
  const found = firstChild(properties, name);
  if (found) properties.removeChild(found);
};

function setText(rPr: Element, format: DocPartFormat): void {
  const { latin, east_asian, size_pt, bold } = format;
  if (latin || east_asian) {
    const fonts = childOf(rPr, 'rFonts');
    const names = [...(latin ? ['ascii', 'hAnsi'] : []), ...(east_asian ? ['eastAsia'] : [])];
    for (const name of names) {
      fonts.removeAttributeNS(W_NS, `${name}Theme`);
      set(fonts, name, name === 'eastAsia' ? east_asian! : latin!);
    }
  }
  if (size_pt) for (const name of ['sz', 'szCs']) set(childOf(rPr, name), 'val', String(Math.round(size_pt * 2)));
  if (bold !== undefined) for (const name of ['b', 'bCs']) set(childOf(rPr, name), 'val', bold ? '1' : '0');
}

function setParagraph(paragraph: Element, format: DocPartFormat): void {
  const { align, first_line_chars: chars, size_pt } = format;
  if (align === undefined && chars === undefined) return;
  const pPr = propertiesOf(paragraph, 'pPr');
  if (align) set(childOf(pPr, 'jc'), 'val', align);
  if (chars !== undefined) {
    const indent = childOf(pPr, 'ind');
    for (const name of ['hanging', 'hangingChars']) indent.removeAttributeNS(W_NS, name);
    set(indent, 'firstLineChars', String(Math.round(chars * 100)));
    // For programs that do not know the indent in characters.
    set(indent, 'firstLine', String(Math.round(chars * (size_pt ?? 10.5) * 20)));
  }
}

const runsOf = (paragraph: Element): Element[] => descendants(paragraph, 'r');
const ownFont = (run: Element): string => attr(firstChild(firstChild(run, 'rPr'), 'rFonts'), 'ascii') ?? '';
/** Ticks, arrows and boxes are characters of a font of their own. */
const isSymbol = (run: Element): boolean => descendants(run, 'sym').length > 0 || /symbol|dings/i.test(ownFont(run));
/** Font and size a run is shown in: what it says itself, or what its paragraph's style gives. */
function shownIn(run: Element, { latin, size_pt }: DocSampleFormat): { font: string; size: number } {
  const size = Number(attr(firstChild(firstChild(run, 'rPr'), 'sz'), 'val')) / 2;
  return { font: ownFont(run) || (latin ?? ''), size: size || (size_pt ?? 0) };
}

/** What a paragraph says itself about its alignment or indent; empty when its style decides. */
const ownPlace = (paragraph: Element, name: 'jc' | 'ind'): string =>
  xmlOf(firstChild(firstChild(paragraph, 'pPr'), name));

type Text = { el: Element; part: DocFormatPart; style: string | null; listed: boolean };

/** Headings, captions and other text from the first chapter on; tables and pictures are not text. */
function textsOf({ body, chapters, elements, styles, numbering }: WordFile): Text[] {
  const all = elementChildren(body);
  // The first chapter may have been removed; what stands before the chapters is the cover.
  const first = chapters.map(({ start }) => all.indexOf(elements[start])).find((at) => at >= 0);
  return all.slice(first ?? all.length).flatMap((el): Text[] => {
    const block = blockOf(el);
    if (block?.kind !== 'p' || !block.text.trim() || hasPicture(el)) return [];
    const { style } = block;
    const level = headingLevel(styles, block);
    if (level) return level <= 3 ? [{ el, part: `heading${level}` as DocFormatPart, style, listed: false }] : [];
    // Without a list in the template, a point starts with a typed mark.
    const listed = Boolean(paragraphNumbering(styles, numbering, el, style)) || /^[•·▪–-]\s/.test(block.text.trim());
    return [{ el, part: captionLabel(styles, numbering, block) ? 'caption' : 'body', style, listed }];
  });
}

function formatTexts(word: WordFile, format: DocFormat, written: ReadonlySet<Node>): void {
  const texts = textsOf(word);
  for (const part of new Set(texts.map((text) => text.part))) {
    const chosen = format[part];
    if (!chosen) continue;
    const own = texts.filter((text) => text.part === part);
    // What is usual in the template's own text; a chapter of new text only has nothing to compare with.
    const kept = own.filter(({ el }) => !written.has(el));
    const shown = kept.flatMap(({ el, style: named }) => {
      const base = styleFormat(word.styles, named);
      return runsOf(el).flatMap((run) => (isSymbol(run) ? [] : [shownIn(run, base)]));
    });
    const [font, size] = [mostCommon(shown.map((run) => run.font)), mostCommon(shown.map((run) => run.size))];
    const style = mostCommon(kept.map((text) => text.style ?? ''));
    const [align, indent] = [
      mostCommon(kept.map(({ el }) => ownPlace(el, 'jc'))),
      mostCommon(kept.map(({ el }) => ownPlace(el, 'ind'))),
    ];
    for (const { el, style: named, listed } of own) {
      const isNew = written.has(el);
      // Read before anything is set.
      const [asUsual, indented] = [isNew || ownPlace(el, 'jc') === align, isNew || ownPlace(el, 'ind') === indent];
      const base = styleFormat(word.styles, named);
      for (const run of runsOf(el)) {
        if (isSymbol(run)) continue;
        // In a chapter that stays, a run set apart from the others was meant to look different.
        const { latin, east_asian, size_pt, ...rest } = chosen;
        const now = shownIn(run, base);
        const fonts = isNew || now.font === font ? { latin, east_asian } : {};
        const sizes = isNew || now.size === size ? { size_pt } : {};
        setText(propertiesOf(run, 'rPr'), { ...rest, ...fonts, ...sizes });
      }
      if (part !== 'body') {
        // The number of a heading or caption looks like the mark at the end of its paragraph.
        setText(childOf(propertiesOf(el, 'pPr'), 'rPr'), chosen);
        setParagraph(el, chosen);
      } else if (!listed && (isNew || (named ?? '') === style)) {
        setParagraph(el, {
          size_pt: chosen.size_pt,
          ...(asUsual ? { align: chosen.align } : {}),
          ...(indented ? { first_line_chars: chosen.first_line_chars } : {}),
        });
      }
    }
  }
}

const SIDES = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'];
const twips = (cm: number): string => String(Math.round((cm * 1440) / 2.54));

/** The width of the text on the page a body element is on: pages of wide tables may be landscape. */
function textWidthAt(body: Element, element: Element): number | null {
  const all = elementChildren(body);
  const section = all
    .slice(all.indexOf(element))
    .map((el) => (el.localName === 'sectPr' ? el : firstChild(firstChild(el, 'pPr'), 'sectPr')))
    .find(Boolean);
  const [size, margins] = [firstChild(section, 'pgSz'), firstChild(section, 'pgMar')];
  const width = Number(attr(size, 'w')) - Number(attr(margins, 'left')) - Number(attr(margins, 'right'));
  return size && margins && width > 0 ? width : null;
}

/** As wide as the text, with columns in the same proportion; or as wide as the contents need. */
function setWidth(table: Element, width: 'full' | 'auto', textWidth: number | null): void {
  const tblPr = propertiesOf(table, 'tblPr');
  const full = width === 'full';
  const whole = childOf(tblPr, 'tblW');
  set(whole, 'type', full ? 'pct' : 'auto');
  set(whole, 'w', full ? '5000' : '0');
  if (full) drop(tblPr, 'tblInd');
  else drop(tblPr, 'tblLayout');
  const columns = elementChildren(firstChild(table, 'tblGrid'), 'gridCol');
  const sum = columns.reduce((total, column) => total + Number(attr(column, 'w')), 0);
  const scale = full && textWidth && sum > 0 ? textWidth / sum : 1;
  const widths = columns.map((column) => Math.round(Number(attr(column, 'w')) * scale));
  columns.forEach((column, index) => set(column, 'w', String(widths[index])));
  for (const row of rowsOf(table)) {
    cellsOf(row).forEach((box, index) => {
      const own = childOf(propertiesOf(box, 'tcPr'), 'tcW');
      set(own, 'type', full ? 'dxa' : 'auto');
      set(own, 'w', full ? String(widths[index] ?? 0) : '0');
    });
  }
}

/** Without a width only the colour changes: the lines stay those of the table or of its style. */
function setBorders(styles: Styles, table: Element, pt: number | undefined, color: string | undefined): void {
  const tblPr = propertiesOf(table, 'tblPr');
  const shown = tableProp(styles, tblPr, 'tblBorders');
  const cells = rowsOf(table).flatMap(cellsOf);
  if (pt === undefined) {
    const lines = elementChildren(shown).map((line) => table.ownerDocument.importNode(line, true));
    if (lines.length) {
      drop(tblPr, 'tblBorders');
      const borders = childOf(tblPr, 'tblBorders');
      for (const line of lines) borders.appendChild(line);
    }
    const own = cells.flatMap((box) => elementChildren(firstChild(firstChild(box, 'tcPr'), 'tcBorders')));
    for (const line of [...lines, ...own]) {
      for (const name of ['themeColor', 'themeTint', 'themeShade']) line.removeAttributeNS(W_NS, name);
      set(line, 'color', color ?? 'auto');
    }
    return;
  }
  const usual = attr(firstChild(shown, 'top'), 'color') ?? 'auto';
  for (const box of cells) drop(propertiesOf(box, 'tcPr'), 'tcBorders');
  drop(tblPr, 'tblBorders');
  const borders = childOf(tblPr, 'tblBorders');
  for (const side of SIDES) {
    const line = borders.appendChild(create(borders, side));
    set(line, 'val', pt > 0 ? 'single' : 'nil');
    set(line, 'sz', String(Math.round(pt * 8)));
    set(line, 'space', '0');
    set(line, 'color', color ?? usual);
  }
}

/** Space around the text of all cells, in the order Word requires; a side not given stays. */
function setMargins(table: Element, side: number | undefined, top: number | undefined): void {
  const tblPr = propertiesOf(table, 'tblPr');
  const before = firstChild(tblPr, 'tblCellMar');
  const given: Record<string, number | undefined> = { top, left: side, bottom: top, right: side };
  const kept = Object.fromEntries(Object.keys(given).map((name) => [name, attr(firstChild(before, name), 'w')]));
  drop(tblPr, 'tblCellMar');
  const margins = childOf(tblPr, 'tblCellMar');
  for (const [name, cm] of Object.entries(given)) {
    const width = cm === undefined ? kept[name] : twips(cm);
    if (width === null) continue;
    const el = margins.appendChild(create(margins, name));
    set(el, 'w', width);
    set(el, 'type', 'dxa');
  }
  const sides = [
    ...(side === undefined ? [] : ['left', 'start', 'right', 'end']),
    ...(top === undefined ? [] : ['top', 'bottom']),
  ];
  for (const box of rowsOf(table).flatMap(cellsOf)) {
    const own = firstChild(firstChild(box, 'tcPr'), 'tcMar');
    if (own) for (const name of sides) drop(own, name);
  }
}

/** What Word calls the properties of a table, its rows and its cells. */
function setTable({ styles, body }: WordFile, table: Element, format: DocPartFormat, headerRows: number): void {
  const { width, place, border_pt, border_color, row_height_cm: height, vertical } = format;
  const tblPr = propertiesOf(table, 'tblPr');
  if (width) setWidth(table, width, textWidthAt(body, table));
  if (place) {
    drop(tblPr, 'tblpPr');
    set(childOf(tblPr, 'jc'), 'val', place);
  }
  if (border_pt !== undefined || border_color) setBorders(styles, table, border_pt, border_color);
  if (format.margin_side_cm !== undefined || format.margin_top_cm !== undefined) {
    setMargins(table, format.margin_side_cm, format.margin_top_cm);
  }
  rowsOf(table).forEach((row, index) => {
    const trPr = propertiesOf(row, 'trPr');
    if (place) drop(trPr, 'jc');
    if (height !== undefined) {
      drop(trPr, 'trHeight');
      if (height > 0) {
        const least = childOf(trPr, 'trHeight');
        set(least, 'val', twips(height));
        set(least, 'hRule', 'atLeast');
      }
    }
    if (format.rows_split !== undefined) {
      drop(trPr, 'cantSplit');
      if (!format.rows_split) childOf(trPr, 'cantSplit');
    }
    if (format.repeat_header !== undefined && index < headerRows) {
      drop(trPr, 'tblHeader');
      if (format.repeat_header) childOf(trPr, 'tblHeader');
    }
    if (vertical) for (const box of cellsOf(row)) set(childOf(propertiesOf(box, 'tcPr'), 'vAlign'), 'val', vertical);
  });
}

/** A table the program filled; the first rows up to the one with the column titles are its header. */
function formatTable(word: WordFile, table: Element, format: DocFormat): void {
  const { table: whole, table_header: header, table_cell: cell } = format;
  const titles = sampleRows(table)?.header;
  const rows = rowsOf(table);
  const last = titles ? rows.indexOf(titles) : 0;
  if (whole) setTable(word, table, whole, last + 1);
  rows.forEach((row, index) => {
    const isHeader = index <= last;
    const chosen: DocPartFormat = {
      ...cell,
      ...(isHeader ? { align: header?.align, bold: header?.bold } : {}),
    };
    for (const box of cellsOf(row)) {
      for (const paragraph of elementChildren(box, 'p')) {
        for (const run of runsOf(paragraph)) setText(propertiesOf(run, 'rPr'), chosen);
        setParagraph(paragraph, chosen);
      }
      if (isHeader && header?.fill) {
        const shade = childOf(propertiesOf(box, 'tcPr'), 'shd');
        for (const name of ['themeFill', 'themeFillTint', 'themeFillShade']) shade.removeAttributeNS(W_NS, name);
        set(shade, 'val', 'clear');
        set(shade, 'color', 'auto');
        set(shade, 'fill', header.fill === NO_FILL ? 'auto' : header.fill);
      }
    }
  });
}

/** `written`: the elements the program put in; `filled`: the tables among them that it made. */
export function applyFormat(
  word: WordFile,
  format: DocFormat,
  written: ReadonlySet<Node>,
  filled: readonly Element[]
): void {
  formatTexts(word, format, written);
  if (!format.table && !format.table_header && !format.table_cell) return;
  for (const table of filled) formatTable(word, table, format);
}
