/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What the chats are told about the files of a project: when they read it through, and later when they need it. */

import type { BuiltinLanguage } from '@/common/types/todo/docStandards';
import type { CodeItem } from './digest';
import type { Described } from './document';

/** What is known about the files of a project, for those who look something up in them. */
export type KnownCode = {
  /** The document, as a path from the project folder. */
  file: string;
  about: string;
  /** The files as the document has them; empty when none of its words could be put down to a file. */
  entries: Described[];
};

const SHOWN = 30;
const TEXT_CHARS = 160;
const NAMES_SHOWN = 4;
const clip = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most)}…` : text);

const namesText = (files: readonly string[]): string =>
  files.length > NAMES_SHOWN
    ? `${files.slice(0, NAMES_SHOWN - 1).join(', ')} and ${files.length - NAMES_SHOWN + 1} more`
    : files.join(', ');
const entryLine = ({ files, text }: Described): string => `${namesText(files)}: ${clip(text, TEXT_CHARS)}`;

const inLanguage = (language: BuiltinLanguage): string => (language === 'zh' ? 'Chinese' : 'English');

const SUM = (language: BuiltinLanguage): string =>
  `about: two or three sentences in ${inLanguage(language)} on what the software is and how it is built up: its layers or parts and how they work together. folders: for each folder of the code one sentence on what its files do together; leave out one that says no more than its files.`;

export type ReadingPiece = {
  id: string;
  items: readonly CodeItem[];
  /** It also says what the software is as a whole. */
  sums: boolean;
};

/** A part of the files for a chat to say what each is for. */
export function readingText(
  { id, items, sums }: ReadingPiece,
  position: string,
  language: BuiltinLanguage,
  before: Readonly<Record<string, string>>
): string {
  return [
    `Unit ${id} (${position}): read the code through, so that it is known what each file is for before anything is looked up in it. Everybody who works on the manual gets what you write, to find the right file at once.`,
    '',
    'The files, with what a program took from them: what they say about themselves, and the names of what is in them.',
    ...items.map(({ id: name, files, digest }) => {
      const others = files.length > 1 && !name.endsWith('/') ? ` (with ${files.slice(1).join(', ')})` : '';
      const earlier = before[name] ? ` [before it changed: ${before[name]}]` : '';
      return `- ${name}${others}: ${digest}${earlier}`;
    }),
    '',
    'Mostly this is enough to tell. Open those where it is not, several at once and only as far as you need; do not search the project and do not call doc_standard. Values, limits and defaults are looked up later by others: do not look for them, and leave them out.',
    `Submit with unit "${id}" and data, all files in one call:`,
    `{"files": [{"path": "<as above>", "text": "..."}]${sums ? ', "about": "...", "folders": [{"path": "src/", "text": "..."}]' : ''}}`,
    `- text: one short sentence in ${inLanguage(language)}, about ${language === 'zh' ? '20 to 60 characters' : '10 to 30 words'}: what the file is responsible for in the product, named as a person would who looks for it. No lists of functions, no "this file", no guesses: when it cannot be told, say what it has.`,
    ...(sums ? [`- ${SUM(language)}`] : []),
  ].join('\n');
}

/** The last piece: what the files are together. */
export function summingText(id: string, position: string, language: BuiltinLanguage, entries: readonly Described[]) {
  return [
    `Unit ${id} (${position}): every file has been read. Say what they are together, without opening any.`,
    '',
    ...entries.map(entryLine),
    '',
    `Submit with unit "${id}" and data {"about": "...", "folders": [{"path": "src/", "text": "..."}]}.`,
    `- ${SUM(language)}`,
  ].join('\n');
}

const evidence = 'It was written beforehand and may be wrong in places: evidence is always the code itself.';

/**
 * What the files are for, for a piece about one subject. `isAbout`: whether words are about it;
 * `likely`: the files a program found for it, the likeliest first.
 */
export function filesText(
  known: KnownCode | null,
  isAbout: (text: string) => boolean,
  likely: readonly string[]
): string[] {
  if (!known) return [];
  const { file, about, entries } = known;
  if (entries.length === 0)
    return [`What the user wrote about the architecture of this software is in ${file}: read it first. ${evidence}`];
  const places = new Map(likely.map((name, index) => [name, index]));
  const rated = entries
    .map((entry) => {
      const found = Math.min(...entry.files.map((name) => places.get(name) ?? Number.POSITIVE_INFINITY));
      const says = isAbout(entry.text) || entry.files.some((name) => isAbout(name.slice(name.lastIndexOf('/') + 1)));
      return { entry, found, says };
    })
    .toSorted((a, b) => Number(b.says) - Number(a.says) || a.found - b.found);
  const shown =
    entries.length <= SHOWN ? rated : rated.filter(({ found, says }) => says || Number.isFinite(found)).slice(0, SHOWN);
  const isAll = shown.length === entries.length;
  return [
    ...(about ? [`The software: ${about}`] : []),
    `What ${isAll ? 'the files' : 'files that may have to do with it'} are for. ${evidence}${isAll ? '' : ` The others say nothing of it; they are in ${file}, for something that is in none of these.`}`,
    ...shown.map(({ entry }) => entryLine(entry)),
  ];
}

const SURVEY_CHARS = 6_000;
/** The same for the plan of a manual: all of it, as far as there is room. */
export function softwareText(known: KnownCode | null): string[] {
  if (!known) return [];
  const { file, about, entries } = known;
  if (entries.length === 0)
    return ['', `What the user wrote about the architecture of this software is in ${file}: read it.`];
  const lines: string[] = [];
  let room = SURVEY_CHARS;
  for (const line of entries.map(entryLine)) {
    if ((room -= line.length) < 0) break;
    lines.push(line);
  }
  return [
    '',
    'The code has been read through already, so do not look through it again. Only open a file for what is not said here, such as the name of the product.',
    ...(about ? [about] : []),
    ...lines,
    ...(lines.length < entries.length ? [`All ${entries.length} are in ${file}.`] : []),
  ];
}

/** What a file is for, by its name; empty when nothing is said about it. */
export function purposeOf(known: KnownCode | null): (file: string) => string {
  const texts = new Map(known?.entries.flatMap(({ files, text }) => files.map((name) => [name.toLowerCase(), text])));
  return (file) => clip(texts.get(file.toLowerCase()) ?? '', TEXT_CHARS);
}
