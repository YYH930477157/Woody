/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Lists Word counts itself. A list looks like the template's own ones where it has them; levels it
 * does not have, and templates without lists, get usual ones. Every numbered list is a list of its
 * own for Word, so it starts from its own number.
 */

import { attr, elementChildren, firstChild, parseXml, readNumbering, W_NS } from '@process/services/todo/docSample';
import { xmlOf, type Look, type WordFile } from '../template';
import type { ZipEntry } from '../zip';
import { LIST_LEVELS, type Content } from './content';
import { childOf, create, drop, edited, elementsIn, set } from './properties';

/** A paragraph of the template that is in a list, and its place there. */
export type ListSample = { look: Look; numId: string; ilvl: number };
type Item = Extract<Content, { kind: 'item' }>;

const PART = 'word/numbering.xml';
const RELATIONS = 'word/_rels/document.xml.rels';
const TYPES = '[Content_Types].xml';
const NUMBERING = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering';
const NUMBERING_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml';

/** Twips a level stands further in than the one above it. */
const STEP = 420;
const OWN = {
  ordered: [
    { format: 'decimal', text: '%1.' },
    { format: 'lowerLetter', text: '%2)' },
    { format: 'lowerRoman', text: '%3.' },
  ],
  bullet: [
    { format: 'bullet', text: '•' },
    { format: 'bullet', text: '–' },
    { format: 'bullet', text: '▪' },
  ],
};

const value = (parent: Element | null, name: string): string | null => attr(firstChild(parent, name), 'val');

/** Where the text of a list paragraph starts, in twips. */
const leftOf = (pPr: Element | null): number | null => {
  const indent = firstChild(pPr, 'ind');
  const left = Number(attr(indent, 'left') ?? attr(indent, 'start') ?? NaN);
  return Number.isFinite(left) ? left : null;
};

export function createLists(word: WordFile) {
  const saved = word.entries.find((entry) => entry.name === PART);
  const doc = parseXml(saved?.data.toString('utf8') ?? `<w:numbering xmlns:w="${W_NS}"/>`);
  const root = doc.documentElement;
  const abstracts = elementChildren(root, 'abstractNum');
  const nums = elementChildren(root, 'num');
  const nextId = (all: Element[], name: string) => Math.max(0, ...all.map((el) => Number(attr(el, name)) || 0)) + 1;
  let abstractId = nextId(abstracts, 'abstractNumId');
  let numId = nextId(nums, 'numId');
  let changed = false;

  /** The level of the template's list that a level of ours can look like. */
  const templateLevel = ({ numId: id, ilvl }: ListSample, level: number, ordered: boolean): Element | null => {
    const abstract = value(nums.find((num) => attr(num, 'numId') === id) ?? null, 'abstractNumId');
    const levels = elementChildren(abstracts.find((el) => attr(el, 'abstractNumId') === abstract) ?? null, 'lvl');
    const found = levels.find((el) => Number(attr(el, 'ilvl')) === ilvl + level);
    const format = value(found ?? null, 'numFmt');
    if (!found || format === 'none' || (format === 'bullet') === ordered) return null;
    // A number that shows levels above the list, such as those of the chapter, is not ours to count.
    const shown = [...(value(found, 'lvlText') ?? '').matchAll(/%(\d)/g)].map(([, digit]) => Number(digit));
    return ordered && (!shown.length || shown.some((digit) => digit <= ilvl)) ? null : found;
  };

  const known = new Map<string, number>();
  /** The definition all lists that look like this sample share. */
  const abstractFor = (sample: ListSample | null, ordered: boolean): number => {
    const key = `${sample ? `${sample.numId}:${sample.ilvl}` : ''}:${ordered}`;
    if (known.has(key)) return known.get(key)!;
    const abstract = create(root, 'abstractNum');
    set(abstract, 'abstractNumId', String(abstractId));
    set(abstract.appendChild(create(root, 'multiLevelType')), 'val', 'multilevel');
    const first = sample && templateLevel(sample, 0, ordered);
    const [paragraph = null] = sample?.look.pPr ? elementsIn(sample.look.pPr) : [];
    const base = leftOf(paragraph) ?? leftOf(firstChild(first, 'pPr')) ?? STEP;
    for (let level = 0; level < LIST_LEVELS; level++) {
      const found = sample && templateLevel(sample, level, ordered);
      const el = found ? (found.cloneNode(true) as Element) : create(root, 'lvl');
      set(el, 'ilvl', String(level));
      if (found) {
        for (const name of ['pStyle', 'lvlRestart']) drop(el, name);
        const text = firstChild(el, 'lvlText');
        if (text && ordered) {
          set(
            text,
            'val',
            (attr(text, 'val') ?? '').replace(/%(\d)/g, (_, digit) => `%${Number(digit) - sample!.ilvl}`)
          );
        }
      } else {
        const own = OWN[ordered ? 'ordered' : 'bullet'][level];
        const values = { start: '1', numFmt: own.format, lvlText: own.text, lvlJc: 'left' };
        for (const [name, val] of Object.entries(values)) set(el.appendChild(create(root, name)), 'val', val);
        const indent = el.appendChild(create(root, 'pPr')).appendChild(create(root, 'ind')) as Element;
        set(indent, 'left', String(base + STEP * level));
        set(indent, 'hanging', String(STEP));
      }
      abstract.appendChild(el);
    }
    // Definitions come before the lists that use them.
    root.insertBefore(
      abstract,
      elementChildren(root).find((el) => ['num', 'numIdMacAtCleanup'].includes(el.localName)) ?? null
    );
    known.set(key, abstractId);
    changed = true;
    return abstractId++;
  };

  const addList = (abstract: number, start: { level: number; at: number } | null): number => {
    const num = create(root, 'num');
    set(num, 'numId', String(numId));
    set(num.appendChild(create(root, 'abstractNumId')), 'val', String(abstract));
    if (start) {
      const override = num.appendChild(create(root, 'lvlOverride'));
      set(override, 'ilvl', String(start.level));
      set(override.appendChild(create(root, 'startOverride')), 'val', String(start.at));
    }
    root.insertBefore(num, firstChild(root, 'numIdMacAtCleanup'));
    changed = true;
    return numId++;
  };

  const bulletLists = new Map<number, number>();
  return {
    /** Lists are counted per chapter: `list` numbers of another one are other lists. */
    chapter(samples: { step: ListSample | null; bullet: ListSample | null }, body: Look) {
      const numbered = new Map<number, number>();
      return (item: Item): Look => {
        const own = samples[item.ordered ? 'step' : 'bullet'];
        const sample = own && templateLevel(own, 0, item.ordered) ? own : null;
        const abstract = abstractFor(sample, item.ordered);
        const lists = item.ordered ? numbered : bulletLists;
        const key = item.ordered ? item.list : abstract;
        if (!lists.has(key)) {
          lists.set(key, addList(abstract, item.ordered ? { level: item.level, at: item.start } : null));
        }
        const look = sample?.look ?? body;
        const pPr = edited(look.pPr, 'pPr', (properties) => {
          drop(properties, 'numPr');
          const numPr = childOf(properties, 'numPr');
          set(numPr.appendChild(create(numPr, 'ilvl')), 'val', String(item.level));
          set(numPr.appendChild(create(numPr, 'numId')), 'val', String(lists.get(key)));
          if (sample && item.level === 0) return;
          drop(properties, 'ind');
          if (sample) return;
          // An indent of the first line, usual for Chinese text, would win over that of the list.
          const indent = childOf(properties, 'ind');
          set(indent, 'left', String(STEP * (item.level + 1)));
          set(indent, 'leftChars', '0');
          set(indent, 'firstLineChars', '0');
          set(indent, 'hanging', String(STEP));
          // The number looks like the mark at the end of its paragraph.
          drop(properties, 'rPr');
          const [format] = look.rPr ? elementsIn(look.rPr) : [];
          for (const el of elementChildren(format ?? null)) {
            childOf(properties, 'rPr').appendChild(properties.ownerDocument.importNode(el, true));
          }
        });
        return { ...look, pPr };
      };
    },
    /** The parts of the document with the new lists in them. */
    save(): void {
      if (!changed) return;
      const xml = xmlOf(doc);
      const data = Buffer.from(xml, 'utf8');
      word.numbering = readNumbering(xml);
      const change =
        (name: string, edit: (text: string) => string) =>
        (entry: ZipEntry): ZipEntry =>
          entry.name === name ? { name, data: Buffer.from(edit(entry.data.toString('utf8')), 'utf8') } : entry;
      if (saved) {
        word.entries = word.entries.map((entry) => (entry.name === PART ? { name: PART, data } : entry));
        return;
      }
      const relation = `<Relationship Id="rIdWoodyLists" Type="${NUMBERING}" Target="numbering.xml"/>`;
      const type = `<Override PartName="/${PART}" ContentType="${NUMBERING_TYPE}"/>`;
      word.entries = [
        ...word.entries
          .map(change(RELATIONS, (text) => text.replace('</Relationships>', `${relation}</Relationships>`)))
          .map(change(TYPES, (text) => text.replace('</Types>', `${type}</Types>`))),
        { name: PART, data },
      ];
    },
  };
}

export type Lists = ReturnType<typeof createLists>;
