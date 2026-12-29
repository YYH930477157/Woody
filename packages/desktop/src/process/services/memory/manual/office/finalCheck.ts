/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Reads the finished manual back and compares it with what it should be. */

import { attr, descendants, hasPicture, textOf } from '@process/services/todo/docSample';
import { withoutNumbers } from './text/references';
import { blockOf, coverTexts, isGuide, openWord, tableTexts, type Chapter, type WordFile } from './template';
import { mergedRows, type BuildChapter } from './word';
import { blanksIn, goesEverywhere, type ManualRun, type Replacement } from '../types';
import { leaksIn } from '../checks/leaks';

const squeezed = (text: string): string => text.replace(/\s+/g, ' ').trim();
const matrix = (rows: string[][]): string => JSON.stringify(rows.map((row) => row.map(squeezed)));

/** What an element shows: its kind, style, words and pictures. */
function shows(el: Element): string {
  const block = blockOf(el);
  if (block?.kind === 'tbl') return `table ${matrix(tableTexts(el))}`;
  if (block?.kind === 'p') return `p ${block.style ?? ''} ${hasPicture(el) ? 'picture ' : ''}${block.text}`;
  return `${el.localName} ${squeezed(el.textContent ?? '')}`;
}

/** The words of an element, the cells of a table each on a line. */
const wordsOf = (el: Element): string => (el.localName === 'tbl' ? tableTexts(el).flat().join('\n') : textOf(el));

/** The chapters nobody wrote or removed, from the first heading on, without empty lines. */
function fixedParts(word: WordFile, left: readonly Chapter[], written: ReadonlySet<Chapter>): string[] {
  const first = word.chapters[0]?.start ?? 0;
  return word.elements.flatMap((el, index) => {
    if (index < first || el.localName === 'sectPr' || isGuide(word, el)) return [];
    const owner = left.find((chapter) => index >= chapter.start && index < chapter.end);
    if (owner && !(written.has(owner) && index === owner.start)) return [];
    const text = shows(el);
    return /^p \S*\s*$/.test(text) ? [] : [text];
  });
}

/** One replacement per paragraph, as the builder does it. */
const replaced = (text: string, replacements: readonly Replacement[]): string =>
  replacements.reduce((shown, { from, to }) => shown.replaceAll(from, to), text);

/** The same chapter in another document: by title and level, counting equal ones. */
function sameChapter(from: WordFile, chapter: Chapter, to: WordFile, title: string): Chapter | undefined {
  const alike = (word: WordFile, wanted: string) =>
    word.chapters.filter((entry) => entry.title === wanted && entry.level === chapter.level);
  return alike(to, title)[alike(from, chapter.title).indexOf(chapter)];
}

export async function checkManual(
  run: ManualRun,
  template: WordFile,
  file: string,
  written: readonly BuildChapter[],
  removed: readonly Chapter[],
  /** The line under the headings of chapters a person fills in. */
  byHand: string
): Promise<string[]> {
  const problems: string[] = [];
  const output = await openWord(file);
  const everywhere = run.plan.cover.filter(goesEverywhere);
  const pairs = written.map((entry) => ({
    entry,
    chapter: sameChapter(template, entry.chapter, output, replaced(entry.chapter.title, everywhere)),
  }));
  for (const { entry, chapter } of pairs) if (!chapter) problems.push(`chapter "${entry.chapter.title}" is missing`);

  const found = pairs.flatMap(({ chapter }) => (chapter ? [chapter] : []));
  const before = fixedParts(
    template,
    [...written.map(({ chapter }) => chapter), ...removed],
    new Set(written.map(({ chapter }) => chapter))
  );
  const after = fixedParts(output, found, new Set(found))
    .filter((text) => !text.endsWith(` ${byHand}`))
    .map(withoutNumbers);
  const expected = before.map((text) => withoutNumbers(replaced(text, everywhere)));
  const at = expected.findIndex((text, index) => text !== after[index]);
  if (at >= 0 || expected.length !== after.length) {
    const place = at >= 0 ? expected[at] : after[expected.length];
    problems.push(`a chapter that should stay as in the template changed near "${place.slice(0, 80)}"`);
  }

  const tables = new Set(output.elements.filter((el) => el.localName === 'tbl').map((el) => matrix(tableTexts(el))));
  for (const { chapter, tables: filled } of written) {
    for (const [name, table] of Object.entries(filled)) {
      const shown = mergedRows(table).map((row) => row.map((text) => text ?? ''));
      if (!tables.has(matrix([table.columns, ...shown]))) {
        problems.push(`chapter "${chapter.title}": table ${name} differs from its ${table.rows.length} saved rows`);
      }
    }
  }
  const words = output.elements.map((el) => el.textContent ?? '').join('\n');
  if (/\{\{|\}\}/.test(words)) problems.push('a placeholder is left in the text');
  const own = found.flatMap((chapter) => output.elements.slice(chapter.start, chapter.end).map(wordsOf)).join('\n');
  problems.push(...leaksIn(run, own, template.elements.map((el) => el.textContent ?? '').join('\n')));
  return problems;
}

/**
 * Texts of the cover and the page headers that are still those of the template. Once the plan has
 * replacements, only blanks and what may be a version, a date or a model are named.
 */
export function coverLeft({ plan: { cover } }: ManualRun, template: WordFile): string[] {
  const left = coverTexts(template).flatMap((text) => {
    const replaced = cover.filter(({ from }) => text.includes(from));
    // A line such as "版本：【版本】" is about its blank, which can stand in more places.
    const blanks = blanksIn(text);
    if (blanks.length) return blanks.filter((blank) => !replaced.some(({ from }) => from.includes(blank)));
    return replaced.length === 0 && (cover.length === 0 || /\d/.test(text)) ? [text] : [];
  });
  return [...new Set(left)];
}

/** What a person has to look at in the parts that stay as the template has them. */
export function leftFromTemplate(
  run: ManualRun,
  template: WordFile,
  touched: readonly Chapter[]
): { oldNames: string[]; notes: string[]; picture: boolean } {
  const names = run.plan.cover
    .filter((entry) => !goesEverywhere(entry) && entry.from !== entry.to)
    .map(({ from }) => from);
  const oldNames: string[] = [];
  const notes: string[] = [];
  for (const chapter of template.chapters) {
    if (chapter.level > 1 || touched.includes(chapter)) continue;
    const inTouched = (index: number) => touched.some((entry) => index >= entry.start && index < entry.end);
    const own = template.elements.slice(chapter.start, chapter.end).filter((_, at) => !inTouched(chapter.start + at));
    const words = own.map((el) => el.textContent ?? '').join('\n');
    const label = [chapter.number, chapter.title].filter(Boolean).join(' ');
    if (names.some((name) => words.includes(name))) oldNames.push(label);
    // Notes for the editors of the template are usually highlighted.
    if (own.some((el) => descendants(el, 'highlight').some((mark) => attr(mark, 'val') !== 'none'))) notes.push(label);
  }
  const cover = template.elements.slice(0, template.chapters[0]?.start ?? 0);
  return { oldNames, notes, picture: cover.some(hasPicture) };
}
