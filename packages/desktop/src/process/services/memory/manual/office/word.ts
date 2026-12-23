/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Builds the manual from a copy of the company template: chapters written for this product take the
 * place of the template's, chapters it does not have are removed with their heading, and everything
 * else stays as the template has it. Always built from the template, so building twice gives the
 * same document.
 */

import {
  attr,
  cellsOf,
  descendants,
  elementChildren,
  firstChild,
  parseXml,
  SEQ_LABEL,
  textOf,
  W_NS,
} from '@process/services/todo/docSample';
import type { DocFormat } from '@/common/types/todo/docFormat';
import type { Content, Run } from './content';
import { applyFormat } from './format';
import {
  figuresIn,
  lookOf,
  looksOf,
  sampleRows,
  tablesIn,
  xmlOf,
  type CaptionLook,
  type Chapter,
  type Look,
  type Looks,
  type WordFile,
} from './template';
import { renumberReferences, replaceText } from './references';
import { xmlText } from './workbook';
import { writeZip, type ZipEntry } from './zip';
import type { Replacement } from '../types';

export type FilledTable = { columns: string[]; rows: string[][]; like?: number; merge?: boolean[] };
export type BuildChapter = { chapter: Chapter; content: Content[]; tables: Record<string, FilledTable> };

export type BuildInput = {
  written: BuildChapter[];
  /** Chapters removed with their heading. */
  removed: Chapter[];
  cover: Replacement[];
  /** Chapters a person fills in, and the line that says so under their headings. */
  byHand?: { chapters: Chapter[]; mark: string };
  /** A mark for the page headers, e.g. 草稿. */
  mark?: string;
  /** What the user ticked in the document standards; the rest looks like the template. */
  format?: DocFormat;
};

const WIDTH_FALLBACK = 9000;
const COLUMN_WEIGHT = { min: 6, max: 42 };

const runXml = (look: Look, text: string, bold = false): string =>
  `<w:r>${bold ? look.bold : look.rPr}${text
    .split('\n')
    .map((line) => `<w:t xml:space="preserve">${xmlText(line)}</w:t>`)
    .join('<w:br/>')}</w:r>`;

const paragraphXml = (look: Look, runs: Run[]): string =>
  `<w:p>${look.pPr}${runs.map((run) => runXml(look, run.text, run.bold)).join('')}</w:p>`;

const plainRun = (text: string): Run[] => [{ text, bold: false }];

function captionXml(sample: CaptionLook | null, body: Look, text: string): string {
  if (!sample) return paragraphXml(body, [{ text, bold: true }]);
  if (sample.numbered) return paragraphXml(sample.look, plainRun(text));
  // Numbered by a field: keep the paragraph up to the number, and the sign the template puts after it.
  const copy = sample.block.cloneNode(true) as Element;
  const all = textOf(copy);
  const label = SEQ_LABEL.exec(all)?.[0] ?? '';
  const sign = /\d(\D*)$/.exec(label)?.[1] || ' ';
  const children = elementChildren(copy);
  const last = children.findLastIndex(
    (el) =>
      el.localName === 'fldSimple' || descendants(el, 'fldChar').some((mark) => attr(mark, 'fldCharType') === 'end')
  );
  for (const el of children.slice(last + 1)) copy.removeChild(el);
  // References point to the caption of the template, not to its copies.
  for (const kind of ['bookmarkStart', 'bookmarkEnd', 'commentRangeStart', 'commentRangeEnd', 'commentReference']) {
    for (const mark of descendants(copy, kind)) mark.parentNode?.removeChild(mark);
  }
  return xmlOf(copy).replace(/<\/w:p>\s*$/, `${runXml(sample.look, `${sign.trimEnd()} ${text}`)}</w:p>`);
}

/** Characters as wide as Latin letters: a Chinese one counts twice. */
const widthOf = (text: string): number =>
  Math.max(0, ...text.split('\n').map((line) => [...line].reduce((sum, char) => sum + (char > '\u2e7f' ? 2 : 1), 0)));

function columnWidths(rows: string[][], total: number): number[] {
  const weights = rows[0].map((_, column) =>
    Math.min(COLUMN_WEIGHT.max, Math.max(COLUMN_WEIGHT.min, ...rows.map((row) => widthOf(row[column] ?? '') + 2)))
  );
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((weight) => Math.floor((weight / sum) * total));
}

const SPANS = new Set(['tcW', 'gridSpan', 'vMerge', 'hMerge']);

/** The first of equal cells below each other has the text; `null` marks the ones joined to it. */
export function mergedRows({ rows, merge }: FilledTable): (string | null)[][] {
  if (!merge?.some(Boolean)) return rows;
  return rows.map((row, index) => {
    // A group ends where a column to its left starts a new one.
    let joined = true;
    return row.map((text, column) => {
      if (!merge[column]) return text;
      joined &&= index > 0 && rows[index - 1][column] === text;
      return joined ? null : text;
    });
  });
}

/** A cell that looks like the sample's cell in the same place. */
function cellXml(sample: Element | undefined, text: string | null, width: number, merge: boolean): string {
  const properties = firstChild(sample, 'tcPr');
  const kept = elementChildren(properties)
    .filter((el) => !SPANS.has(el.localName))
    .map(xmlOf)
    .join('');
  const paragraph = elementChildren(sample, 'p')[0];
  const span = merge ? `<w:vMerge${text === null ? '' : ' w:val="restart"'}/>` : '';
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span}${kept}</w:tcPr>${paragraphXml(lookOf(paragraph), text ? plainRun(text) : [])}</w:tc>`;
}

function rowXml(
  sample: Element | null,
  texts: (string | null)[],
  widths: number[],
  header: boolean,
  merge: boolean[] = []
): string {
  const properties = elementChildren(firstChild(sample, 'trPr'))
    .filter((el) => el.localName !== 'tblHeader')
    .map(xmlOf)
    .join('');
  const cells = cellsOf(sample ?? undefined);
  const trPr = properties || header ? `<w:trPr>${properties}${header ? '<w:tblHeader/>' : ''}</w:trPr>` : '';
  return `<w:tr>${trPr}${texts.map((text, index) => cellXml(cells[index] ?? cells.at(-1), text, widths[index], Boolean(merge[index]))).join('')}</w:tr>`;
}

const GRID_TABLE = `<w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${[
  'top',
  'left',
  'bottom',
  'right',
  'insideH',
  'insideV',
]
  .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`)
  .join('')}</w:tblBorders></w:tblPr>`;

function tableXml(sample: Element | undefined, table: FilledTable): string {
  const samples = sample ? sampleRows(sample) : null;
  const grid = elementChildren(firstChild(sample, 'tblGrid'), 'gridCol').reduce(
    (sum, column) => sum + (Number(attr(column, 'w')) || 0),
    0
  );
  const widths = columnWidths([table.columns, ...table.rows], grid || WIDTH_FALLBACK);
  const body = mergedRows(table).map((row) => rowXml(samples?.row ?? null, row, widths, false, table.merge));
  return (
    `<w:tbl>${samples ? xmlOf(firstChild(sample, 'tblPr')) : GRID_TABLE}` +
    `<w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>` +
    `${rowXml(samples?.header ?? null, table.columns, widths, true)}${body.join('')}</w:tbl>`
  );
}

/** The chapter's content as body elements. */
function contentXml(
  word: WordFile,
  looks: Looks,
  { chapter, content, tables }: BuildChapter,
  positions: DocFormat['caption'] = {}
): string {
  const all = tablesIn(word, chapter);
  const own = all.filter((table) => sampleRows(table));
  const anywhere = word.elements
    .slice(word.chapters[0]?.start ?? 0)
    .filter((el) => el.localName === 'tbl' && sampleRows(el));
  const figures = figuresIn(word, chapter);
  const withCaption = (xml: string, caption: string) => {
    const look = looks.caption('table');
    const line = caption ? captionXml(look, looks.body, caption) : '';
    // Word joins tables that touch, so an empty line follows when no caption does.
    const gap = paragraphXml(looks.body, []);
    return (positions.table_position ?? look?.position) === 'below' ? `${xml}${line || gap}` : `${line}${xml}${gap}`;
  };
  const table = (filled: FilledTable, caption: string) => {
    const columns = filled.columns.length;
    // Without a choice: the chapter's table with as many columns, its first one, then any of the template's.
    const sample =
      (filled.like ? all[filled.like - 1] : undefined) ??
      own.find((el) => cellsOf(sampleRows(el)?.header).length === columns) ??
      own[0] ??
      anywhere[0];
    return withCaption(tableXml(sample, filled), caption);
  };
  return content
    .map((part) => {
      switch (part.kind) {
        case 'heading': {
          const look = looks.heading(part.level);
          return look
            ? paragraphXml(look, plainRun(part.text))
            : paragraphXml(looks.body, [{ text: part.text, bold: true }]);
        }
        case 'para':
          return paragraphXml(looks.body, part.runs);
        case 'bullet':
          return looks.bullet
            ? paragraphXml(looks.bullet, part.runs)
            : paragraphXml(looks.body, [{ text: '• ', bold: false }, ...part.runs]);
        case 'table':
          return table({ columns: part.rows[0], rows: part.rows.slice(1) }, part.caption);
        case 'filled':
          return table(tables[part.name], part.caption);
        case 'kept':
          return withCaption(xmlOf(all[part.number - 1] ?? null), part.caption);
        default: {
          const look = looks.caption('figure');
          const picture = xmlOf(figures[part.number - 1] ?? null);
          const line = part.caption ? captionXml(look, looks.body, part.caption) : '';
          return (positions.figure_position ?? look?.position) === 'above' ? line + picture : picture + line;
        }
      }
    })
    .join('');
}

/** Elements for the document, read from XML that uses the `w:` prefix. */
function elementsFrom(doc: Document, xml: string): Node[] {
  const root = parseXml(`<root xmlns:w="${W_NS}">${xml}</root>`).documentElement;
  return Array.from(root.childNodes).map((node) => doc.importNode(node, true));
}

const sectionOf = (el: Element): Element | null =>
  el.localName === 'p' ? firstChild(firstChild(el, 'pPr'), 'sectPr') : el.localName === 'sectPr' ? el : null;

/** What a section looks like, without the marks Word leaves for its own use. */
export const sectionLook = (section: Element | null): string =>
  xmlOf(section)
    .replace(/ w:rsid\w*="[^"]*"/g, '')
    .replace(/ xmlns:\w+="[^"]*"/g, '');

/** Puts `nodes` in the place of the elements from `start` to `end`. */
function replaceRange(word: WordFile, start: number, end: number, nodes: Node[]): void {
  const { body, elements } = word;
  const before = elements[end] ?? null;
  const range = elements.slice(start, end);
  // The first section break in the range also ends the pages before it. It stays when the section
  // after the range looks different; the breaks after it only framed the old content.
  const broken = range.map(sectionOf).filter((section) => section !== null);
  const next =
    elements
      .slice(end)
      .map(sectionOf)
      .find((section) => section !== null) ?? null;
  const keep = broken.length > 0 && sectionLook(broken[0]) !== sectionLook(next) ? broken[0] : null;
  for (const node of nodes) body.insertBefore(node, before);
  if (keep) {
    const [paragraph] = elementsFrom(word.doc, '<w:p><w:pPr/></w:p>') as Element[];
    firstChild(paragraph, 'pPr')?.appendChild(keep.cloneNode(true));
    body.insertBefore(paragraph, before);
  }
  for (const el of range) body.removeChild(el);
}

/** Bookmarks and comment ranges need both ends; what a removed chapter took one end of goes too. */
function dropHalfRanges(body: Element): void {
  for (const kind of ['bookmark', 'commentRange']) {
    const starts = descendants(body, `${kind}Start`);
    const ends = descendants(body, `${kind}End`);
    const ids = (nodes: Element[]) => new Set(nodes.map((node) => attr(node, 'id')));
    const [open, closed] = [ids(starts), ids(ends)];
    for (const node of starts) if (!closed.has(attr(node, 'id'))) node.parentNode?.removeChild(node);
    for (const node of ends) if (!open.has(attr(node, 'id'))) node.parentNode?.removeChild(node);
  }
}

/** Settings after `updateFields` in the order Word requires. */
const AFTER_UPDATE_FIELDS =
  /<(?:w:(?:hdrShapeDefaults|footnotePr|endnotePr|compat|docVars|rsids|attachedSchema|themeFontLang|clrSchemeMapping|doNotIncludeSubdocsInStats|doNotAutoCompressPictures|forceUpgrade|captions|readModeInkLockDown|smartTagType|shapeDefaults|doNotEmbedSmartTags|decimalSymbol|listSeparator)|m:mathPr|sl:schemaLibrary)\b|<\/w:settings>/;

/** Word refreshes the table of contents and the numbers when the file is opened. */
const withUpdateFields = (xml: string): string =>
  xml
    .replace(/<w:updateFields\b[^>]*\/>/, '')
    .replace(AFTER_UPDATE_FIELDS, (found) => `<w:updateFields w:val="true"/>${found}`);

export type Built = {
  /** Cover texts the template does not have. */
  notFound: string[];
  /** References to tables and figures that the manual no longer has. */
  lost: string[];
};

/** Writes the manual to `file`. */
export async function buildWord(word: WordFile, file: string, input: BuildInput): Promise<Built> {
  const { elements, body, doc } = word;
  const renumber = renumberReferences(word);
  const front = elements.slice(0, word.chapters[0]?.start ?? elements.length);
  // Before the new text goes in: what comes from the list and the code stays as it is.
  const inBody = new Map(
    input.cover.filter(({ everywhere }) => everywhere).map((entry) => [entry, replaceText(body, entry.from, entry.to)])
  );
  const { format } = input;
  const pieces = input.written.map((entry) => ({
    entry,
    xml: contentXml(word, looksOf(word, entry.chapter), entry, format?.caption),
  }));
  const written = new Set<Node>();
  const filled: Element[] = [];
  for (const chapter of input.byHand?.chapters ?? []) {
    const line = paragraphXml(looksOf(word, chapter).body, [{ text: input.byHand!.mark, bold: true }]);
    for (const node of elementsFrom(doc, line)) body.insertBefore(node, elements[chapter.start + 1] ?? null);
  }
  for (const { entry, xml } of pieces) {
    const nodes = elementsFrom(doc, xml);
    const tables = nodes.filter((node): node is Element => (node as Element).localName === 'tbl');
    // Each of these parts is one table; a kept one is the template's own and stays as it is.
    const kinds = entry.content.flatMap(({ kind }) =>
      kind === 'table' || kind === 'filled' || kind === 'kept' ? [kind] : []
    );
    filled.push(...tables.filter((_, index) => kinds[index] !== 'kept'));
    for (const node of nodes) written.add(node);
    replaceRange(word, entry.chapter.start + 1, entry.chapter.end, nodes);
  }
  for (const chapter of input.removed) replaceRange(word, chapter.start, chapter.end, []);
  dropHalfRanges(body);
  if (format) applyFormat(word, format, written, filled);
  const lost = renumber();

  const edges = word.entries
    .filter((entry) => /^word\/(?:header|footer)\d*\.xml$/.test(entry.name))
    .map((entry) => ({ entry, doc: parseXml(entry.data.toString('utf8')) }));
  const notFound = input.cover
    .filter((entry) => {
      const places = [...(inBody.has(entry) ? [] : front), ...edges.map((edge) => edge.doc.documentElement)];
      return places.reduce((sum, el) => sum + replaceText(el, entry.from, entry.to), inBody.get(entry) ?? 0) === 0;
    })
    .map(({ from }) => from);
  if (input.mark) {
    const headers = edges.filter(({ entry }) => entry.name.includes('/header'));
    for (const { doc: header } of headers) {
      const paragraph = descendants(header, 'p').at(-1);
      if (!paragraph) continue;
      for (const run of elementsFrom(header, runXml(lookOf(paragraph), ` ${input.mark}`, true)))
        paragraph.appendChild(run);
    }
    if (headers.length === 0) {
      const [line] = elementsFrom(doc, paragraphXml(lookOf(null), [{ text: input.mark, bold: true }]));
      body.insertBefore(line, body.firstChild);
    }
  }

  const changed = new Map<string, string>([
    ['word/document.xml', xmlOf(doc)],
    ...edges.map(({ entry, doc: edge }): [string, string] => [entry.name, xmlOf(edge)]),
  ]);
  const entries = word.entries.map((entry): ZipEntry => {
    const xml =
      entry.name === 'word/settings.xml' ? withUpdateFields(entry.data.toString('utf8')) : changed.get(entry.name);
    return xml === undefined ? entry : { name: entry.name, data: Buffer.from(xml, 'utf8') };
  });
  await writeZip(file, entries);
  return { notFound, lost };
}
