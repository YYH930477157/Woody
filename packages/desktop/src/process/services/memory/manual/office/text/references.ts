/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Changing words in the template's own paragraphs, such as "see Table 20" when it is Table 18 now. */

import { attr, captionLabel, descendants, textOf } from '@process/services/todo/docSample';
import { blockOf, type WordFile } from '../template';

type Edit = { at: number; length: number; to: string };

/** Text elements of a paragraph; text boxes hold paragraphs of their own. */
const textsOf = (paragraph: Element): Element[] =>
  descendants(paragraph, 't').filter((t) => {
    let owner = t.parentNode as Element | null;
    while (owner && owner.localName !== 'p') owner = owner.parentNode as Element | null;
    return owner === paragraph;
  });

const paragraphsIn = (root: Element): Element[] =>
  [root, ...descendants(root, 'p')].filter((el) => el.localName === 'p');

/** Changes what `find` names in the paragraph's text, also when Word cut it into several runs. */
function rewrite(paragraph: Element, find: (text: string) => Edit[]): number {
  const texts = textsOf(paragraph);
  const edits = find(texts.map((t) => t.textContent ?? '').join(''));
  // From the last one backwards, so the places before it stay where they are.
  for (const { at, length, to } of edits.toReversed()) {
    let offset = 0;
    const parts = texts.map((t) => {
      const start = offset;
      offset += (t.textContent ?? '').length;
      return { t, start };
    });
    for (const { t, start } of parts) {
      const text = t.textContent ?? '';
      const first = Math.max(0, at - start);
      const last = Math.min(text.length, at + length - start);
      if (first >= last) continue;
      t.textContent = text.slice(0, first) + (at >= start ? to : '') + text.slice(last);
      t.setAttribute('xml:space', 'preserve');
    }
  }
  return edits.length;
}

/** Replaces a text wherever a paragraph has it. */
export function replaceText(root: Element, from: string, to: string): number {
  const find = (text: string): Edit[] => {
    const edits: Edit[] = [];
    for (let at = text.indexOf(from); at >= 0; at = text.indexOf(from, at + from.length)) {
      edits.push({ at, length: from.length, to });
    }
    return edits;
  };
  return paragraphsIn(root).reduce((sum, paragraph) => sum + rewrite(paragraph, find), 0);
}

const REFERENCE = /(\b(?:tables?|figures?|fig\.?)\s+|[表图][格片]?\s*)(\d+)(?![\d.-]*\d)/gi;
/** Every label `kindOf` knows with its number, such as "Tableau 1" or "Table1". */
const NUMBERED = /(?<![a-z])((?:table|fig|[表图])[^\s\d]{0,8}\s*)\d+/gi;
const kindOf = (label: string): 'table' | 'figure' | null =>
  /^\s*(?:table|表)/i.test(label) ? 'table' : /^\s*(?:fig|图)/i.test(label) ? 'figure' : null;

/** The same text whatever numbers its references have, to compare a chapter before and after. */
export const withoutNumbers = (text: string): string => text.replace(NUMBERED, '$1#');

const COUNTED = /^\s*SEQ\s(?!.*\\[rs])/i;

/** The texts a counting field of the paragraph shows, for simple fields and for those made of runs. */
function countedTexts(paragraph: Element): Element[] {
  const simple = descendants(paragraph, 'fldSimple').find((field) => COUNTED.test(attr(field, 'instr') ?? ''));
  if (simple) return descendants(simple, 't');
  const shown: Element[] = [];
  let instruction = '';
  let inResult = false;
  for (const el of descendants(paragraph, '*')) {
    if (el.localName === 'instrText') instruction += el.textContent ?? '';
    else if (el.localName === 't' && inResult && COUNTED.test(instruction)) shown.push(el);
    else if (el.localName === 'fldChar') {
      const type = attr(el, 'fldCharType');
      if (type === 'begin') instruction = '';
      inResult = type === 'separate';
    }
  }
  return shown;
}

/** Writes the number Word would count, for programs that show a document without updating its fields. */
function showNumber(caption: Element, number: number): void {
  // Not for numbers with a chapter in them, such as "Table 3-1".
  if (/^\D*\d+[-.–]\d/.test(textOf(caption))) return;
  countedTexts(caption).forEach((t, index) => (t.textContent = index === 0 ? String(number) : ''));
}

/** The tables and figures with a caption, counted as Word does. */
export function countCaptions(
  { styles, numbering }: WordFile,
  elements: readonly Element[]
): Map<Element, { kind: 'table' | 'figure'; number: number }> {
  const next = { table: 0, figure: 0 };
  return new Map(
    elements.flatMap((el) => {
      const block = blockOf(el);
      const label = block?.kind === 'p' ? captionLabel(styles, numbering, block) : null;
      const kind = label && kindOf(label);
      return kind ? [[el, { kind, number: ++next[kind] }] as const] : [];
    })
  );
}

/**
 * Word counts captions itself, but templates often have the number typed in the text that refers to
 * them. Call it before the document is changed, and what it returns afterwards: that corrects the
 * chapters which stay, and tells which references lost what they pointed to.
 */
export function renumberReferences(word: WordFile): () => string[] {
  const { body, elements } = word;
  const before = countCaptions(word, elements);
  const first = word.chapters[0]?.start ?? 0;
  return () => {
    const now = Array.from(body.childNodes).filter((node): node is Element => node.nodeType === 1);
    const after = countCaptions(word, now);
    for (const [el, { number }] of after) showNumber(el, number);
    const moved = new Map(
      [...before].map(([el, { kind, number }]) => [`${kind} ${number}`, after.get(el)?.number ?? null])
    );
    const kept = new Set(now);
    const lost = new Set<string>();
    for (const el of elements.slice(first)) {
      if (!kept.has(el) || before.has(el)) continue;
      for (const paragraph of paragraphsIn(el)) {
        // Word itself updates references made with a field.
        if (descendants(paragraph, 'fldChar').length || descendants(paragraph, 'fldSimple').length) continue;
        rewrite(paragraph, (text) =>
          [...text.matchAll(REFERENCE)].flatMap((match): Edit[] => {
            const number = moved.get(`${kindOf(match[1])} ${match[2]}`);
            if (number === null) lost.add(match[0]);
            return number && String(number) !== match[2]
              ? [{ at: match.index + match[1].length, length: match[2].length, to: String(number) }]
              : [];
          })
        );
      }
    }
    return [...lost];
  };
}
