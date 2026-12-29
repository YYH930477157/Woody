/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** A Word document opened for reading: its chapters, and samples of how it formats each kind of text. */

import { XMLSerializer } from '@xmldom/xmldom';
import {
  attr,
  captionLabel,
  cellsOf,
  descendants,
  elementChildren,
  firstChild,
  hasPicture,
  headingLevel,
  isGuideStyle,
  isNormal,
  mostCommon,
  paragraphNumbering,
  parseXml,
  readNumbering,
  readStyles,
  rowsOf,
  SEQ_LABEL,
  styleProp,
  textOf,
  type Block,
  type Numbering,
  type Styles,
} from '@process/services/todo/docSample';
import { LIST_LEVELS, NOTE_LABEL, URGENT_LABEL } from './text/content';
import type { ListSample } from './text/lists';
import { marked } from './text/properties';
import { readZip, type ZipEntry } from './zip';

/** A heading with everything up to the next heading of its level or above. */
export type Chapter = {
  id: string;
  level: number;
  /** As Word shows it, e.g. `7.2`; empty when not numbered. */
  number: string;
  title: string;
  /** Places among the body's elements: the heading, and the first one after the chapter. */
  start: number;
  end: number;
};

/** How a kind of paragraph looks: its properties as XML, and those of its text. */
export type Look = { pPr: string; rPr: string };
/** A note such as `Warning: …`: its paragraph, and how the word it starts with looks. */
export type NoteLook = { look: Look; label: string };
export type CaptionLook = { position: 'above' | 'below'; block: Element; look: Look; numbered: boolean };

export type WordFile = {
  entries: ZipEntry[];
  doc: Document;
  body: Element;
  /** The body's own children: paragraphs, tables, content controls, and the last section's settings. */
  elements: Element[];
  chapters: Chapter[];
  styles: Styles;
  numbering: Numbering;
};

const serializer = new XMLSerializer();
export const xmlOf = (node: Node | null): string => (node ? serializer.serializeToString(node) : '');

export const blockOf = (el: Element): Block | null => {
  if (el.localName === 'tbl') return { kind: 'tbl', el };
  if (el.localName !== 'p') return null;
  return { kind: 'p', el, style: attr(firstChild(firstChild(el, 'pPr'), 'pStyle'), 'val'), text: textOf(el) };
};

/** Numbers of levels 1 to 9 as Word counts them, for headings that are numbered. */
export function chaptersOf(elements: readonly Element[], styles: Styles, numbering: Numbering): Chapter[] {
  const counters = Array<number>(9).fill(0);
  const chapters: Chapter[] = [];
  elements.forEach((el, index) => {
    const block = blockOf(el);
    const level = block && headingLevel(styles, block);
    if (!block || block.kind !== 'p' || !level) return;
    for (const chapter of chapters) if (chapter.end < 0 && chapter.level >= level) chapter.end = index;
    counters[level - 1]++;
    counters.fill(0, level);
    chapters.push({
      id: `C${chapters.length + 1}`,
      level,
      number: paragraphNumbering(styles, numbering, el, block.style) ? counters.slice(0, level).join('.') : '',
      title: block.text,
      start: index,
      end: -1,
    });
  });
  // The settings of the last section close the body and belong to no chapter.
  const close = elements.at(-1)?.localName === 'sectPr' ? elements.length - 1 : elements.length;
  for (const chapter of chapters) if (chapter.end < 0) chapter.end = close;
  return chapters;
}

export async function openWord(file: string): Promise<WordFile> {
  const entries = await readZip(file);
  const text = (name: string) => entries.find((entry) => entry.name === name)?.data.toString('utf8');
  const document = text('word/document.xml');
  if (!document) throw new Error('manual.unreadable');
  const doc = parseXml(document);
  const body = descendants(doc, 'body')[0];
  if (!body) throw new Error('manual.unreadable');
  const elements = Array.from(body.childNodes).filter((node): node is Element => node.nodeType === 1);
  const styles = readStyles(text('word/styles.xml'));
  const numbering = readNumbering(text('word/numbering.xml'));
  return { entries, doc, body, elements, chapters: chaptersOf(elements, styles, numbering), styles, numbering };
}

/** Marks of tracked changes and hidden text are not part of a look; nor is a section break. */
const NOT_LOOK = new Set(['sectPr', 'pPrChange', 'rPrChange', 'vanish', 'ins', 'del']);

function clean(properties: Element | null): Element | null {
  if (!properties) return null;
  const copy = properties.cloneNode(true) as Element;
  for (const child of elementChildren(copy)) if (NOT_LOOK.has(child.localName)) copy.removeChild(child);
  return copy;
}

const textRun = (paragraph: Element): Element | null =>
  elementChildren(paragraph, 'r').find((run) => descendants(run, 't').some((t) => t.textContent?.trim())) ?? null;

type Paragraph = Extract<Block, { kind: 'p' }>;

/** A note to whoever writes the chapter, not part of the manual. */
export function isGuide({ styles }: WordFile, el: Element): boolean {
  const block = blockOf(el);
  return block?.kind === 'p' && isGuideStyle(styles, block.style);
}

/** The list a paragraph is in, by itself or through its style. */
export function listPlace(styles: Styles, { el, style }: Paragraph): { numId: string; ilvl: number } | null {
  const numPr = firstChild(firstChild(el, 'pPr'), 'numPr') ?? styleProp(styles, style, 'numPr');
  const numId = attr(firstChild(numPr, 'numId'), 'val');
  return numId && numId !== '0' ? { numId, ilvl: Number(attr(firstChild(numPr, 'ilvl'), 'val')) || 0 } : null;
}

/** `bullet` for a sign, `step` for a number that is not that of a table or figure; null for other text. */
function listKind(mark: string | null): 'bullet' | 'step' | null {
  if (!mark) return null;
  if (mark.trim().length === 1 && !/[%\w]/.test(mark)) return 'bullet';
  return /%\d/.test(mark) && !/^\s*(?:table|fig|[表图])/i.test(mark) ? 'step' : null;
}

export function lookOf(paragraph: Element | null | undefined): Look {
  return {
    pPr: xmlOf(clean(firstChild(paragraph, 'pPr'))),
    rPr: xmlOf(clean(firstChild(paragraph ? textRun(paragraph) : null, 'rPr'))),
  };
}

const styleLook = (id: string): Look => ({
  pPr: `<w:pPr><w:pStyle w:val="${id}"/></w:pPr>`,
  rPr: '',
});

/**
 * Samples taken from the template, so new text looks like the text around it. A chapter's own ones
 * come first: templates grown over years format the same thing differently from chapter to chapter.
 */
export function looksOf(word: WordFile, near?: Chapter) {
  const { elements, chapters, styles, numbering } = word;
  const first = chapters[0]?.start ?? 0;
  const headings = new Set(chapters.map((chapter) => chapter.start));
  const paragraphs = elements
    .map((el, index) => ({ block: blockOf(el), index }))
    .filter((entry): entry is { block: Paragraph; index: number } => entry.block?.kind === 'p')
    .filter(({ block }) => !isGuide(word, block.el));

  const own = (index: number): boolean => near !== undefined && index > near.start && index < near.end;

  const heading = (level: number): Look | null => {
    const samples = chapters.filter((chapter) => chapter.level === level);
    const sample = samples.find((chapter) => own(chapter.start)) ?? samples[0];
    if (sample) return lookOf(elements[sample.start]);
    const style = [...styles.byId.values()].find((entry) => entry.name.toLowerCase() === `heading ${level}`);
    return style ? styleLook(style.id) : null;
  };

  const numberText = (block: Paragraph) => paragraphNumbering(styles, numbering, block.el, block.style);
  const captioned = paragraphs.flatMap(({ block, index }) => {
    const label = captionLabel(styles, numbering, block);
    return label ? [{ block, index, label }] : [];
  });
  const captions = new Set(captioned.map(({ index }) => index));
  const captionStyles = new Set(captioned.map(({ block }) => block.style).filter((id) => !isNormal(styles, id)));
  const caption = (kind: 'table' | 'figure'): CaptionLook | null => {
    const word_ = kind === 'table' ? /^\s*(?:table|表)/i : /^\s*(?:fig|图)/i;
    const found = captioned.filter(({ label }) => word_.test(label));
    if (found.length === 0) return null;
    const holds = (at: number) => {
      const el = elements[at];
      return Boolean(el && (kind === 'table' ? el.localName === 'tbl' : el.localName === 'p' && hasPicture(el)));
    };
    const position =
      mostCommon(
        found.flatMap(({ index }): ('above' | 'below')[] =>
          holds(index + 1) && (kind === 'table' || !holds(index - 1)) ? ['above'] : holds(index - 1) ? ['below'] : []
        )
      ) ?? (kind === 'table' ? 'above' : 'below');
    const { block } = found[0];
    return { position, block: block.el, look: lookOf(block.el), numbered: Boolean(numberText(block)) };
  };

  // A line in the middle of the page is a picture, a place for one or a title, not a text.
  const isCentered = ({ el, style }: Paragraph): boolean =>
    attr(firstChild(firstChild(el, 'pPr'), 'jc') ?? styleProp(styles, style, 'jc'), 'val') === 'center';
  const plain = paragraphs.filter(
    ({ block, index }) =>
      index > first &&
      !headings.has(index) &&
      !captions.has(index) &&
      !captionStyles.has(block.style) &&
      !numberText(block) &&
      !NOTE_LABEL.test(block.text) &&
      !isCentered(block) &&
      block.text
  );
  const long = plain.filter(({ block }) => block.text.length > 30);
  const here = long.filter(({ index }) => own(index));
  const usable = here.length ? here : long.length ? long : plain;
  const samples = usable.map(({ block }) => lookOf(block.el));
  const usual = mostCommon(samples.map((look) => `${look.pPr}\u0000${look.rPr}`));
  const body = samples.find((look) => `${look.pPr}\u0000${look.rPr}` === usual) ?? lookOf(null);

  const nearest = <T extends { index: number }>(found: T[]): T | undefined =>
    found.find(({ index }) => own(index)) ?? found[0];
  const list = (kind: 'bullet' | 'step'): ListSample | null => {
    const found = paragraphs.flatMap(({ block, index }) => {
      if (index <= first || headings.has(index) || listKind(numberText(block)) !== kind) return [];
      const place = listPlace(styles, block);
      return place ? [{ block, index, place }] : [];
    });
    // The outermost points: the levels below them come from the same list.
    const sample = nearest(
      found.filter(({ place }) => place.ilvl === Math.min(...found.map((entry) => entry.place.ilvl)))
    );
    return sample ? { look: lookOf(sample.block.el), ...sample.place } : null;
  };
  const notes = paragraphs.filter(
    ({ block, index }) => index > first && !headings.has(index) && NOTE_LABEL.test(block.text) && !numberText(block)
  );
  const note = (urgent: boolean): NoteLook | null => {
    const sample = nearest(notes.filter(({ block }) => URGENT_LABEL.test(block.text) === urgent)) ?? nearest(notes);
    if (!sample) return null;
    const runs = elementChildren(sample.block.el, 'r').filter((run) => textOf(run));
    const look = lookOf(sample.block.el);
    // The word at the start is often set apart; the text looks like what follows it.
    const rPr = xmlOf(clean(firstChild(runs.at(-1), 'rPr')));
    return { look: { ...look, rPr }, label: runs.length > 1 ? look.rPr : marked(rPr, 'b') };
  };
  return { heading, caption, body, step: list('step'), bullet: list('bullet'), note };
}

export type Looks = ReturnType<typeof looksOf>;

/** The tables and pictures of a chapter, in order. */
export const tablesIn = (word: WordFile, chapter: Chapter): Element[] =>
  word.elements.slice(chapter.start, chapter.end).filter((el) => el.localName === 'tbl');
export const figuresIn = (word: WordFile, chapter: Chapter): Element[] =>
  word.elements.slice(chapter.start, chapter.end).filter((el) => el.localName === 'p' && hasPicture(el));

/** Header row and a usual body row of a table; a first row of one merged cell is its title. */
export function sampleRows(table: Element): { header: Element; row: Element } | null {
  const rows = rowsOf(table);
  const titled = rows.length > 1 && cellsOf(rows[0]).length === 1 && cellsOf(rows[1]).length > 1;
  const header = rows[titled ? 1 : 0];
  if (!header || cellsOf(header).length < 2) return null;
  const rest = rows.slice(titled ? 2 : 1);
  const row = rest.find((entry) => cellsOf(entry).length === cellsOf(header).length) ?? rest[0] ?? header;
  return { header, row };
}

export const tableTexts = (table: Element): string[][] => rowsOf(table).map((row) => cellsOf(row).map(textOf));

const COVER_TEXTS = 40;

/** What stands before the first chapter, without the table of contents, and in page headers and footers. */
export function coverTexts(word: WordFile): string[] {
  const front = word.elements.slice(0, word.chapters[0]?.start ?? 0).filter((el) => el.localName !== 'sdt');
  const edges = word.entries
    .filter((entry) => /^word\/(?:header|footer)\d*\.xml$/.test(entry.name))
    .map((entry) => parseXml(entry.data.toString('utf8')).documentElement);
  const texts = [...front, ...edges]
    .flatMap((root) => [root, ...descendants(root, 'p')].filter((el) => el.localName === 'p'))
    // A paragraph that only holds text boxes would repeat what is in them.
    .filter((el) => descendants(el, 'p').length === 0)
    .filter(
      (el) =>
        !/^toc/i.test(word.styles.byId.get(attr(firstChild(firstChild(el, 'pPr'), 'pStyle'), 'val') ?? '')?.name ?? '')
    )
    .map(textOf)
    .filter((text) => /\p{L}/u.test(text));
  return [...new Set(texts)].slice(0, COVER_TEXTS);
}

const within = (inner: Chapter, outer: Chapter): boolean => inner.start >= outer.start && inner.end <= outer.end;

/** The chapters of the template the manual has: not those removed, nor what a chapter written anew had below it. */
export const chaptersLeft = (
  { chapters }: WordFile,
  written: readonly Chapter[],
  removed: readonly Chapter[]
): Chapter[] =>
  chapters.filter(
    (chapter) =>
      // By place: the chapters may come from another copy of the template, opened earlier.
      written.some(({ start }) => start === chapter.start) ||
      (!removed.some((entry) => within(chapter, entry)) && !written.some((entry) => within(chapter, entry)))
  );

/** Chapters with nothing but a guide for the writer: without a text they are left out, the outermost once. */
export function hollowChapters(word: WordFile, filled: readonly Chapter[]): Chapter[] {
  const headings = new Set(word.chapters.map(({ start }) => start));
  const hollow = word.chapters.filter((chapter) => {
    if (filled.some((entry) => within(entry, chapter) || within(chapter, entry))) return false;
    const inside = word.elements.slice(chapter.start + 1, chapter.end);
    const guides = inside.filter((el) => isGuide(word, el));
    const others = inside.filter((el, at) => !guides.includes(el) && !headings.has(chapter.start + 1 + at));
    return guides.length > 0 && others.every((el) => el.localName === 'p' && !textOf(el) && !hasPicture(el));
  });
  return hollow.filter((chapter) => !hollow.some((entry) => entry !== chapter && within(chapter, entry)));
}

const SAMPLE_ROWS = 5;

/** What the template has in a chapter, for the agent that writes it again: in the form it writes itself. */
export function chapterText(word: WordFile, chapter: Chapter): string {
  const { styles, numbering } = word;
  const lines: string[] = [];
  let tables = 0;
  let figures = 0;
  /** The next number of each level of the list the last paragraph was in. */
  let counts: number[] = [];
  word.elements.slice(chapter.start, chapter.end).forEach((el, index) => {
    const block = blockOf(el);
    if (el.localName === 'tbl') {
      const rows = tableTexts(el);
      const shown = rows.slice(0, SAMPLE_ROWS).map((row) => `| ${row.join(' | ')} |`);
      lines.push(`[table ${++tables}: ${rows.length} rows${hasPicture(el) ? ', with pictures' : ''}]`, ...shown);
      return;
    }
    if (block?.kind !== 'p') return;
    const level = headingLevel(styles, block);
    if (level) {
      lines.push(`${'#'.repeat(level)} ${block.text}`);
      counts = [];
      return;
    }
    if (index === 0) return;
    if (hasPicture(el)) lines.push(`{{figure:${++figures}}}`);
    if (!block.text) return;
    if (isGuide(word, el)) {
      lines.push(`(Guide for you, not part of the manual: ${block.text})`);
      return;
    }
    const label = captionLabel(styles, numbering, block);
    const caption = label && /^\s*(?:(table|表)|fig|图)/i.exec(label);
    if (caption) {
      const text = paragraphNumbering(styles, numbering, el, block.style)
        ? block.text
        : block.text.replace(SEQ_LABEL, '');
      lines.push(`${caption[1] ? 'Table' : 'Figure'}: ${text}`);
      return;
    }
    const kind = listKind(paragraphNumbering(styles, numbering, el, block.style));
    const place = kind && listPlace(styles, block);
    if (place) {
      const depth = Math.min(place.ilvl, LIST_LEVELS - 1);
      counts = counts.slice(0, depth + 1);
      counts[depth] = (counts[depth] ?? 0) + 1;
      lines.push(`${'   '.repeat(depth)}${kind === 'step' ? `${counts[depth]}.` : '-'} ${block.text}`);
      return;
    }
    counts = [];
    lines.push(NOTE_LABEL.test(block.text) ? `> ${block.text}` : block.text);
  });
  return lines.join('\n');
}
