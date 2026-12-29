/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * References the program keeps right: `{{ref:…}}` names a caption or a heading, and becomes a field
 * that shows its number. Word counts it again itself; the number written beside is for programs that
 * show a document without updating its fields.
 */

import {
  attr,
  captionLabel,
  descendants,
  firstChild,
  paragraphNumbering,
  textOf,
} from '@process/services/todo/docSample';
import { blockOf, chaptersOf, xmlOf, type Chapter, type WordFile } from '../template';
import { xmlText } from '../workbook';
import type { Content } from './content';
import { create, elementsIn, fieldXml, set } from './properties';
import { countCaptions } from './references';

/** What a reference points to: a caption or heading of the same text, or a chapter of the template. */
export type Place = Content | Chapter;

const plain = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** `chapters`: those the manual has. */
export function placeOf(name: string, content: readonly Content[], chapters: readonly Chapter[]): Place | null {
  const wanted = plain(name);
  const caption = content.find((part) => 'caption' in part && plain(part.caption) === wanted);
  const heading = content.find((part) => part.kind === 'heading' && plain(part.text) === wanted);
  const chapter =
    chapters.find(({ id }) => plain(id) === wanted) ??
    chapters.find(({ title, number }) => [plain(title), plain(`${number} ${title}`)].includes(wanted));
  return caption ?? heading ?? chapter ?? null;
}

const PREFIX = 'WoodyRef';
const PENDING = 'WOODY ';

export function createCrossRefs(word: WordFile) {
  const ids = descendants(word.doc, 'bookmarkStart').map((el) => Number(attr(el, 'id')) || 0);
  const first = Math.max(0, ...ids) + 1;
  const names = new Map<Place, string>();
  const idOf = (name: string): number => first + Number(name.slice(PREFIX.length));

  return {
    /** Call it for every reference before the text is made: only places in use get a bookmark. */
    use(place: Place): void {
      if (!names.has(place)) names.set(place, `${PREFIX}${names.size + 1}`);
    },
    /** The part of a caption or heading a reference shows, with its bookmark when one is needed. */
    mark(place: Place, xml: string): string {
      const name = names.get(place);
      if (!name) return xml;
      const id = idOf(name);
      return `<w:bookmarkStart w:id="${id}" w:name="${name}"/>${xml}<w:bookmarkEnd w:id="${id}"/>`;
    },
    /** A field that is filled in once everything is in its place. */
    field: (place: Place, run: string): string =>
      `<w:fldSimple w:instr="${PENDING}${names.get(place)}">${run}</w:fldSimple>`,
    /** Bookmarks for headings of the template. */
    markChapters(): void {
      for (const [place, name] of names) {
        if (!('start' in place) || 'kind' in place) continue;
        const heading = word.elements[place.start];
        const [open, close] = [create(heading, 'bookmarkStart'), create(heading, 'bookmarkEnd')];
        for (const el of [open, close]) set(el, 'id', String(idOf(name)));
        set(open, 'name', name);
        heading.insertBefore(open, firstChild(heading, 'pPr')?.nextSibling ?? heading.firstChild);
        heading.appendChild(close);
      }
    },
    /** Turns the fields into references with the numbers of the finished document. */
    fill(): void {
      const { styles, numbering, body } = word;
      const elements = Array.from(body.childNodes).filter((node): node is Element => node.nodeType === 1);
      const chapters = new Map(
        chaptersOf(elements, styles, numbering).map((chapter) => [elements[chapter.start], chapter])
      );
      const captions = countCaptions(word, elements);
      const targets = new Map(
        descendants(body, 'bookmarkStart').map((el) => [attr(el, 'name') ?? '', el.parentNode as Element])
      );
      for (const field of descendants(body, 'fldSimple')) {
        const instruction = attr(field, 'instr') ?? '';
        if (!instruction.startsWith(PENDING)) continue;
        const name = instruction.slice(PENDING.length);
        const target = targets.get(name);
        const rPr = xmlOf(firstChild(firstChild(field, 'r'), 'rPr'));
        const shown = (text: string) => `<w:t xml:space="preserve">${xmlText(text)}</w:t>`;
        /** `words` stand before the field as text. In the look of the sentence, not of the caption. */
        const refer = (switches: string, text: string, words = '') => {
          const before = words ? `<w:r>${rPr}${shown(words)}</w:r>` : '';
          const runs = before + fieldXml(rPr, `REF ${name} ${switches}\\h \\* CHARFORMAT`, shown(text));
          for (const el of elementsIn(runs)) field.parentNode!.insertBefore(word.doc.importNode(el, true), field);
          field.parentNode!.removeChild(field);
        };
        const block = target && blockOf(target);
        if (!target || block?.kind !== 'p') continue;
        const chapter = chapters.get(target);
        const counted = captions.get(target);
        const label = captionLabel(styles, numbering, block);
        const mark = paragraphNumbering(styles, numbering, target, block.style);
        if (chapter) refer(chapter.number ? '\\w \\t ' : '', chapter.number || chapter.title);
        else if (counted && label && mark) {
          // Counted by the paragraph's own numbering: the words before the number are typed.
          refer('\\n \\t ', String(counted.number), /^\D*/.exec(label)![0]);
        } else {
          const text = textOf(target);
          refer('', (counted && /^\D*\d+(?:[-.–]\d+)*/.exec(text)?.[0]) || text);
        }
      }
    },
  };
}

export type CrossRefs = ReturnType<typeof createCrossRefs>;
