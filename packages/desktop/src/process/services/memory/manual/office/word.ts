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
  type Styles,
} from '@process/services/todo/docSample';
import type { DocFormat } from '@/common/types/todo/docFormat';
import { applyFormat } from './format';
import {
  chaptersLeft,
  figuresIn,
  isGuide,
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
import { cellRuns, NOTE_LABEL, plainCell, plainText, refsIn, type Content, type Run } from './text/content';
import { createCrossRefs, placeOf, type CrossRefs } from './text/crossRefs';
import { createLists, type Lists } from './text/lists';
import { childOf, create, drop, edited, elementsIn, fieldXml, marked, set } from './text/properties';
import { renumberReferences, replaceText } from './text/references';
import { closeRuns } from './text/wording';
import { xmlText } from './workbook';
import { writeZip, type ZipEntry } from './zip';
import { goesEverywhere, isBlank, type Replacement } from '../types';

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
  /** The line that stands for a picture a person has to add, given what it shows. */
  picture: (shows: string) => string;
};

const WIDTH_FALLBACK = 9000;
const COLUMN_WEIGHT = { min: 6, max: 42 };
/** Room for a word in a cell, in twentieths of a point: a Latin letter, a Chinese one, and both sides of the cell. */
const WORD_ROOM = { latin: 130, chinese: 210, sides: 240 };

const runXml = (rPr: string, text: string): string =>
  `<w:r>${rPr}${text
    .split('\n')
    .map((line) => `<w:t xml:space="preserve">${xmlText(line)}</w:t>`)
    .join('<w:br/>')}</w:r>`;

const formatOf = (look: Look, { bold, italic }: Run): string =>
  marked(look.rPr, ...(bold ? (['b'] as const) : []), ...(italic ? (['i'] as const) : []));

const paragraphXml = (look: Look, runs: Run[], show = (run: Run) => runXml(formatOf(look, run), run.text)): string =>
  `<w:p>${look.pPr}${runs.map(show).join('')}</w:p>`;

const plainRun = (text: string): Run[] => [{ text, bold: false }];

const CJK = /[\u3400-\u9fff]/;

/** Alone on a line of its own: not indented like text, nor stretched to both sides. */
const centered = (pPr: string, change: (properties: Element) => void = () => {}): string =>
  edited(pPr, 'pPr', (properties) => {
    drop(properties, 'ind');
    set(childOf(properties, 'ind'), 'firstLineChars', '0');
    set(childOf(properties, 'ind'), 'firstLine', '0');
    set(childOf(properties, 'jc'), 'val', 'center');
    change(properties);
  });

/** A caption where the template has none to look like: counted by Word all the same. */
function ownCaption(styles: Styles, body: Look, kind: 'table' | 'figure', chinese: boolean): CaptionLook {
  const style = [...styles.byId.values()].find(({ name }) => /^(?:caption|题注)$/i.test(name));
  const label = chinese ? { table: '表', figure: '图' }[kind] : { table: 'Table', figure: 'Figure' }[kind];
  const pPr = style ? `<w:pPr><w:pStyle w:val="${style.id}"/></w:pPr>` : centered(body.pPr);
  const look = { pPr, rPr: style ? '' : marked(body.rPr, 'b') };
  const field = fieldXml(look.rPr, `SEQ ${label} \\* ARABIC`, '<w:t>1</w:t>');
  const [block] = elementsIn(`<w:p>${look.pPr}${runXml(look.rPr, `${label} `)}${field}</w:p>`);
  return { position: kind === 'table' ? 'above' : 'below', block, look, numbered: false };
}

/** `mark` puts a bookmark around what references to the caption show. */
function captionXml(sample: CaptionLook, text: string, mark: (xml: string) => string): string {
  const { look } = sample;
  // A caption stays with the table or picture below it.
  const pPr = sample.position === 'above' ? edited(look.pPr, 'pPr', (el) => childOf(el, 'keepNext')) : look.pPr;
  if (sample.numbered) return `<w:p>${pPr}${mark(runXml(look.rPr, text))}</w:p>`;
  // Numbered by a field: keep the paragraph up to the number, and the sign the template puts after it.
  const copy = sample.block.cloneNode(true) as Element;
  const label = SEQ_LABEL.exec(textOf(copy))?.[0] ?? '';
  const sign = /\d(\D*)$/.exec(label)?.[1] || ' ';
  // References point to the caption of the template, not to its copies.
  for (const kind of ['bookmarkStart', 'bookmarkEnd', 'commentRangeStart', 'commentRangeEnd', 'commentReference']) {
    for (const el of descendants(copy, kind)) el.parentNode?.removeChild(el);
  }
  const children = elementChildren(copy);
  const last = children.findLastIndex(
    (el) => el.localName === 'fldSimple' || descendants(el, 'fldChar').some((end) => attr(end, 'fldCharType') === 'end')
  );
  const number = children.slice(0, last + 1).filter((el) => el.localName !== 'pPr');
  return `<w:p>${pPr}${mark(number.map(xmlOf).join(''))}${runXml(look.rPr, `${sign.trimEnd()} ${text}`)}</w:p>`;
}

const NOTE = { bar: '2F5597', fill: 'EEF3FA' };
const WARNING = { bar: 'C00000', fill: 'FDF1EF' };

/** A note where the template has none to look like: a bar at the side and a light ground. */
const ownNote = (body: Look, urgent: boolean): { look: Look; label: string } => {
  const { bar, fill } = urgent ? WARNING : NOTE;
  const pPr = edited(body.pPr, 'pPr', (properties) => {
    for (const name of ['ind', 'jc', 'pBdr', 'shd']) drop(properties, name);
    const line = childOf(properties, 'pBdr').appendChild(create(properties, 'left'));
    for (const [name, value] of Object.entries({ val: 'single', sz: '24', space: '8', color: bar }))
      set(line, name, value);
    const ground = childOf(properties, 'shd');
    for (const [name, value] of Object.entries({ val: 'clear', color: 'auto', fill })) set(ground, name, value);
    const indent = childOf(properties, 'ind');
    for (const [name, value] of Object.entries({ left: '240', firstLineChars: '0', firstLine: '0' }))
      set(indent, name, value);
  });
  return { look: { ...body, pPr }, label: marked(body.rPr, 'b') };
};

/** The word a note starts with apart from its text, however the two were set. */
function noteParts(runs: Run[]): { label: string; text: Run[] } {
  const label = NOTE_LABEL.exec(runs.map((run) => run.text).join(''))?.[0] ?? '';
  let left = label.length;
  const text = runs.map((run) => {
    const taken = Math.min(left, run.text.length);
    left -= taken;
    return { ...run, text: run.text.slice(taken) };
  });
  const rest = text.filter((run) => run.text || run.ref);
  // A Chinese colon takes the room of the space that follows a Latin one.
  if (/[：！]$/.test(label) && rest[0]) rest[0] = { ...rest[0], text: rest[0].text.trimStart() };
  return { label, text: rest };
}

/** Characters as wide as Latin letters: a Chinese one counts twice. */
const widthOf = (text: string): number =>
  Math.max(0, ...text.split('\n').map((line) => [...line].reduce((sum, char) => sum + (char > '\u2e7f' ? 2 : 1), 0)));

/** What a cell needs so that no word or number, and no pair of Chinese characters, is broken. */
const roomFor = (text: string): number =>
  Math.max(
    0,
    ...(text.match(/[^\s\u2e80-\uffff]+|[\u2e80-\uffff]{1,2}/g) ?? []).map((word) =>
      [...word].reduce((sum, char) => sum + (char > '\u2e7f' ? WORD_ROOM.chinese : WORD_ROOM.latin), WORD_ROOM.sides)
    )
  );

/** Shares the width by how much text a column has, but gives each room for its longest word where that is possible. */
export function columnWidths(rows: string[][], total: number): number[] {
  const columns = rows[0].map((_, column) => rows.map((row) => plainCell(row[column] ?? '')));
  const weights = columns.map((cells) =>
    Math.min(COLUMN_WEIGHT.max, Math.max(COLUMN_WEIGHT.min, ...cells.map((cell) => widthOf(cell) + 2)))
  );
  const least = columns.map((cells) => Math.max(...cells.map(roomFor)));
  const sumOf = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const share = (fixed: ReadonlySet<number>): number[] => {
    const rest = total - sumOf(least.filter((_, column) => fixed.has(column)));
    const sum = sumOf(weights.filter((_, column) => !fixed.has(column)));
    return weights.map((weight, column) => (fixed.has(column) ? least[column] : Math.floor((weight / sum) * rest)));
  };
  if (sumOf(least) > total) return share(new Set());
  const fixed = new Set<number>();
  for (;;) {
    const widths = share(fixed);
    const narrow = widths.flatMap((width, column) => (width < least[column] ? [column] : []));
    if (!narrow.length) return widths;
    narrow.forEach((column) => fixed.add(column));
  }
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

/** Makes a paragraph with its references. */
type Write = (look: Look, runs: Run[]) => string;

/** A cell that looks like the sample's cell in the same place. */
function cellXml(
  write: Write,
  sample: Element | undefined,
  text: string | null,
  width: number,
  merge: boolean
): string {
  const properties = firstChild(sample, 'tcPr');
  const kept = elementChildren(properties)
    .filter((el) => !SPANS.has(el.localName))
    .map(xmlOf)
    .join('');
  const paragraph = elementChildren(sample, 'p')[0];
  const span = merge ? `<w:vMerge${text === null ? '' : ' w:val="restart"'}/>` : '';
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span}${kept}</w:tcPr>${write(lookOf(paragraph), cellRuns(text ?? ''))}</w:tc>`;
}

function rowXml(
  write: Write,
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
  return `<w:tr>${trPr}${texts.map((text, index) => cellXml(write, cells[index] ?? cells.at(-1), text, widths[index], Boolean(merge[index]))).join('')}</w:tr>`;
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

function tableXml(write: Write, sample: Element | undefined, table: FilledTable): string {
  const samples = sample ? sampleRows(sample) : null;
  const grid = elementChildren(firstChild(sample, 'tblGrid'), 'gridCol').reduce(
    (sum, column) => sum + (Number(attr(column, 'w')) || 0),
    0
  );
  const widths = columnWidths([table.columns, ...table.rows], grid || WIDTH_FALLBACK);
  const body = mergedRows(table).map((row) => rowXml(write, samples?.row ?? null, row, widths, false, table.merge));
  return (
    `<w:tbl>${samples ? xmlOf(firstChild(sample, 'tblPr')) : GRID_TABLE}` +
    `<w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>` +
    `${rowXml(write, samples?.header ?? null, table.columns, widths, true)}${body.join('')}</w:tbl>`
  );
}

type Writer = {
  word: WordFile;
  refs: CrossRefs;
  lists: Lists;
  /** The chapters of the template the manual has. */
  chapters: readonly Chapter[];
  positions: NonNullable<DocFormat['caption']>;
  picture: BuildInput['picture'];
  /** References whose place is not in the manual. */
  lost: Set<string>;
};

/** The chapter's content as body elements. */
function contentXml(writer: Writer, { chapter, content, tables }: BuildChapter): string {
  const { word, refs, lists, positions } = writer;
  const looks: Looks = looksOf(word, chapter);
  const listLook = lists.chapter(looks, looks.body);
  const chinese = CJK.test(content.map(plainText).join(''));
  const all = tablesIn(word, chapter);
  const own = all.filter((table) => sampleRows(table));
  const anywhere = word.elements
    .slice(word.chapters[0]?.start ?? 0)
    .filter((el) => el.localName === 'tbl' && sampleRows(el));
  const figures = figuresIn(word, chapter);
  const placeIn = (run: Run | undefined) =>
    run?.ref === undefined ? null : placeOf(run.ref, content, writer.chapters);
  const text = (look: Look, runs: Run[]) => {
    const closed = closeRuns(runs, (run) => {
      const place = placeIn(run);
      if (!place || !('caption' in place)) return null;
      return place.kind === 'figure' || place.kind === 'new_figure' ? 'figure' : 'table';
    });
    return paragraphXml(look, closed, (run) => {
      const place = placeIn(run);
      if (run.ref !== undefined && !place) writer.lost.add(run.ref);
      const shown = runXml(formatOf(look, run), run.ref ?? run.text);
      return place ? refs.field(place, shown) : shown;
    });
  };
  const captionOf = (part: Extract<Content, { caption: string }>, kind: 'table' | 'figure') => {
    const look = looks.caption(kind) ?? ownCaption(word.styles, looks.body, kind, chinese);
    const position = positions[`${kind}_position`] ?? look.position;
    const line = part.caption ? captionXml({ ...look, position }, part.caption, (xml) => refs.mark(part, xml)) : '';
    return { line, position };
  };
  const withCaption = (xml: string, part: Extract<Content, { caption: string }>) => {
    const { line, position } = captionOf(part, 'table');
    // Word joins tables that touch, so an empty line follows when no caption does.
    const gap = paragraphXml(looks.body, []);
    return position === 'below' ? `${xml}${line || gap}` : `${line}${xml}${gap}`;
  };
  const picture = (xml: string, part: Extract<Content, { caption: string }>) => {
    const { line, position } = captionOf(part, 'figure');
    return position === 'above' ? line + xml : xml + line;
  };
  const table = (filled: FilledTable, part: Extract<Content, { caption: string }>) => {
    const columns = filled.columns.length;
    // Without a choice: the chapter's table with as many columns, its first one, then any of the template's.
    const sample =
      (filled.like ? all[filled.like - 1] : undefined) ??
      own.find((el) => cellsOf(sampleRows(el)?.header).length === columns) ??
      own[0] ??
      anywhere[0];
    return withCaption(tableXml(text, sample, filled), part);
  };
  return content
    .map((part) => {
      switch (part.kind) {
        case 'heading': {
          const look = looks.heading(part.level);
          const run = runXml(look ? look.rPr : marked(looks.body.rPr, 'b'), part.text);
          return `<w:p>${(look ?? looks.body).pPr}${refs.mark(part, run)}</w:p>`;
        }
        case 'para':
          return text(looks.body, part.runs);
        case 'item':
          return text(listLook(part), part.runs);
        case 'note': {
          const { look, label } = looks.note(part.urgent) ?? ownNote(looks.body, part.urgent);
          const { label: word_, text: rest } = noteParts(part.runs);
          const start = word_ ? runXml(label, word_) : '';
          return text(look, rest).replace(`<w:p>${look.pPr}`, (before) => before + start);
        }
        case 'table':
          return table({ columns: part.rows[0], rows: part.rows.slice(1) }, part);
        case 'filled':
          return table(tables[part.name], part);
        case 'kept':
          return withCaption(xmlOf(all[part.number - 1] ?? null), part);
        case 'figure':
          return picture(xmlOf(figures[part.number - 1] ?? null), part);
        default: {
          const look = {
            pPr: centered(looks.body.pPr),
            rPr: edited(looks.body.rPr, 'rPr', (rPr) => set(childOf(rPr, 'highlight'), 'val', 'yellow')),
          };
          return picture(paragraphXml(look, plainRun(writer.picture(part.shows))), part);
        }
      }
    })
    .join('');
}

const elementsFrom = (doc: Document, xml: string): Node[] => elementsIn(xml).map((node) => doc.importNode(node, true));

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
  /** References to tables, figures and chapters that the manual does not have. */
  lost: string[];
};

/** Writes the manual to `file`. */
export async function buildWord(word: WordFile, file: string, input: BuildInput): Promise<Built> {
  const { elements, body, doc } = word;
  const renumber = renumberReferences(word);
  const front = elements.slice(0, word.chapters[0]?.start ?? elements.length);
  // Before the new text goes in: what comes from the list and the code stays as it is.
  const inBody = new Map(
    input.cover.filter(goesEverywhere).map((entry) => [entry, replaceText(body, entry.from, entry.to)])
  );
  const { format } = input;
  const byHand = input.byHand?.chapters ?? [];
  const refs = createCrossRefs(word);
  const lists = createLists(word);
  const writer: Writer = {
    word,
    refs,
    lists,
    chapters: chaptersLeft(
      word,
      input.written.map(({ chapter }) => chapter),
      input.removed
    ),
    positions: format?.caption ?? {},
    picture: input.picture,
    lost: new Set(),
  };
  for (const { content, tables } of input.written) {
    for (const name of refsIn(content, Object.values(tables))) {
      const place = placeOf(name, content, writer.chapters);
      if (place) refs.use(place);
    }
  }
  refs.markChapters();
  const pieces = input.written.map((entry) => ({ entry, xml: contentXml(writer, entry) }));
  lists.save();
  const written = new Set<Node>();
  const filled: Element[] = [];
  for (const chapter of byHand) {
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
  // Notes to the writer stay only where a person still has to write.
  const left = new Set<Node>(Array.from(body.childNodes));
  elements.forEach((el, index) => {
    const wanted = byHand.some(({ start, end }) => index >= start && index < end);
    if (left.has(el) && !wanted && isGuide(word, el)) body.removeChild(el);
  });
  // A blank of the template the writer took over is filled in like the others.
  for (const { from, to } of input.cover.filter(isBlank)) replaceText(body, from, to);
  dropHalfRanges(body);
  if (format) applyFormat(word, format, written, filled);
  const lost = [...renumber(), ...writer.lost];
  refs.fill();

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
      const [run] = elementsFrom(header, runXml(marked(lookOf(paragraph).rPr, 'b'), ` ${input.mark}`));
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
