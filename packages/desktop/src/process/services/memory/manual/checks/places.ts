/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Where the code of a chapter's subject probably is. A model that only gets questions looks through
 * the whole project again for every piece, one search after another. All sources are read when a
 * manual starts anyway, so the functions, tables and settings whose names and comments speak of a
 * subject are noted then, and each piece begins with them.
 */

import type { ModuleGuide } from '@/common/types/todo/docStandards';
import type { Definition } from '@process/services/cmake/workspace/compiled/definitions';
import type { CodePlace, ManualModule } from '../types';
import { CODE_WORDS, SIDE_WORDS } from './guides/codeWords';

/** A subject by the chapter it is told in; `abc*` stands for every word that begins so. */
export type Topic = {
  chapter: string;
  words: readonly string[];
  /** Only looked for to tell whether the code has them. */
  side: readonly string[];
};

const MAX_PLACES = 48;
const MAX_PER_FILE = 12;
/** What is this much weaker than the best place says no more than chance. */
const WEAKEST = 0.12;
const COMMENT_LINES = 4;
const READ_LINES = 400;
/** A number or a text; anything else has to be read where it stands. */
const PLAIN_VALUE = /^\(?(?:-?[\w.]{1,20}|"[^"]{1,40}")\)?$/;
const IN_NAME = 3;
/** Tables and variables lead further than what works with them; a macro without a value is only a mark. */
const WEIGHT_OF: Partial<Record<Definition['kind'], number>> = { data: 1.2, declaration: 1.2 };
const EMPTY_MACRO = 0.2;
const HAN = /\p{Script=Han}/u;
/** Folders of code that a product takes over from others, or that only drives its chip. */
const FOREIGN =
  /(?:^|\/)(?:third[-_ ]?part(?:y|ies)|vendors?|externals?|libs?|librar(?:y|ies)|middlewares?|cmsis|[^/]*rtos|(?:hal|drivers?)(?=[/_-])|startup)[^/]*\//i;

export const isForeign = (file: string): boolean => FOREIGN.test(file);
/** The folder of others a file is in, up to the one that says so; null for code of the product. */
export function foreignFolder(file: string): string | null {
  const found = FOREIGN.exec(file);
  return found && file.slice(0, found.index + found[0].length);
}

/** The words of an identifier or text: `energyImport_wh` has energy, import and wh. */
const wordsOf = (text: string): string[] =>
  (text.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? []).map((word) => word.toLowerCase());

/** All variables of `extern int a[3], b;`. */
const declared = (text: string): string[] =>
  text
    .replace(/\[[^\]]*\]/g, '')
    .split(',')
    .flatMap((part): string[] => {
      const name = /(\w+)\W*$/.exec(part)?.[1];
      return name ? [name] : [];
    });

/** What a macro stands for, from its line in the file: there a space tells `X (3)` from `X(a)`. */
const valueOf = (line: string): string =>
  line
    .replace(/^\s*#\s*define\s+\w+(?:\([^)]*\))?/, '')
    .replace(/\/\*.*?(?:\*\/|$)|\/\/.*$/g, '')
    .trim();

/** What to look for in the code for each module: the words of its checklists, or else its own names. */
export function topicsOf(
  modules: readonly ManualModule[],
  guidesFor: (module: ManualModule) => ModuleGuide[]
): Topic[] {
  return modules.map((module) => {
    const guides = guidesFor(module);
    const names = [module.name, ...module.from, ...guides.flatMap(({ name, words }) => [name, ...words])];
    const known = guides.flatMap(({ id }) => CODE_WORDS[id] ?? []);
    // A subject Woody knows no words for: those it is called by have to do.
    const own = known.length > 0 ? [] : names.flatMap(wordsOf).filter((word) => word.length > 2);
    const spoken = names.filter((name) => HAN.test(name)).map((name) => name.trim());
    return {
      chapter: module.chapter,
      words: [...new Set([...known, ...own.map((word) => (word.length > 3 ? `${word}*` : word)), ...spoken])],
      side: guides.flatMap(({ id }) => SIDE_WORDS[id] ?? []),
    };
  });
}

type Seen = Omit<CodePlace, 'kind'> & { kind: Definition['kind']; named: Set<string>; told: Set<string> };

/** Gets every definition of a project once, and tells for each subject where to look first. */
export function createPlaceFinder(topics: readonly Topic[]) {
  const all = [...new Set(topics.flatMap(({ words }) => words))];
  const spoken = all.filter((word) => HAN.test(word));
  const whole = new Set(all.filter((word) => !HAN.test(word) && !word.endsWith('*')));
  const begins = all.filter((word) => word.endsWith('*')).map((word) => word.slice(0, -1));
  const known = new Map<string, readonly string[]>();
  const matches = (word: string): readonly string[] => {
    const before = known.get(word);
    if (before) return before;
    const found = [
      ...(whole.has(word) ? [word] : []),
      ...begins.filter((start) => word.startsWith(start)).map((start) => `${start}*`),
    ];
    known.set(word, found);
    return found;
  };
  const wanted = (text: string): Set<string> =>
    new Set([
      ...wordsOf(text).flatMap(matches),
      ...(spoken.length > 0 && HAN.test(text) ? spoken.filter((word) => text.includes(word)) : []),
    ]);

  const stems = [...new Set([...whole, ...begins, ...topics.flatMap(({ side }) => side)])];
  const inside = new Map<string, readonly string[]>();
  /** The words of the subjects that a source has anywhere, also in the middle of a name. */
  const anywhere = (source: string): Set<string> => {
    const found = new Set<string>();
    for (const word of new Set(source.toLowerCase().match(/[a-z0-9]{2,}/g))) {
      let has = inside.get(word);
      if (!has) inside.set(word, (has = stems.filter((stem) => word.includes(stem))));
      for (const stem of has) found.add(stem);
    }
    return found;
  };
  const inFiles = new Map<string, Set<string>>();

  const seen: Seen[] = [];
  /** In how many definitions each word stands: one that is everywhere tells nothing. */
  const counts = new Map<string, number>();
  let total = 0;

  const visit = (file: string, definitions: readonly Definition[], source: string): void => {
    if (all.length === 0) return;
    inFiles.set(file, anywhere(source));
    const lines = source.split(/\r?\n/);
    let last = 0;
    for (const { kind, names, start, end, text } of definitions) {
      const above = Math.max(last, start - 1 - COMMENT_LINES);
      last = end;
      // A prototype says nothing that its function does not; a variable of another file is a way to it.
      if (kind === 'include' || kind === 'call' || (kind === 'declaration' && text.includes('('))) continue;
      total++;
      const called = (kind === 'declaration' ? declared(text) : names).join(', ');
      const named = wanted(called);
      const told = wanted(lines.slice(above, Math.min(end, start + READ_LINES)).join('\n'));
      if (named.size + told.size === 0) continue;
      for (const word of new Set([...named, ...told])) counts.set(word, (counts.get(word) ?? 0) + 1);
      const value = kind === 'macro' ? valueOf(lines[start - 1] ?? '') : '';
      seen.push({ file, start, end, kind, name: called, ...(value ? { value } : {}), named, told });
    }
  };

  const weightOf = (word: string): number => Math.log((total + 1) / (counts.get(word) ?? 1));

  /** By chapter, the best places first. `taken`: the files the build takes in, when that is known. */
  const places = (taken: ReadonlySet<string> | null): Record<string, CodePlace[]> => {
    const inBuild = taken ? seen.filter(({ file }) => taken.has(file)) : seen;
    return Object.fromEntries(
      topics.flatMap(({ chapter, words }): [string, CodePlace[]][] => {
        const rated = inBuild
          .map((place) => {
            const { file, kind, value = '', named, told } = place;
            const weight = words.reduce(
              (sum, word) => sum + (named.has(word) ? IN_NAME : told.has(word) ? 1 : 0) * weightOf(word),
              0
            );
            const isAbout = wordsOf(file.slice(file.lastIndexOf('/') + 1)).some((word) =>
              matches(word).some((match) => words.includes(match))
            );
            const says = kind === 'macro' && !value ? EMPTY_MACRO : (WEIGHT_OF[kind] ?? 1);
            return { place, weight: weight * says * (isAbout ? 1.5 : 1) * (isForeign(file) ? 0.25 : 1) };
          })
          .filter(({ weight }) => weight > 0)
          // Files are read several at a time: which one came first must not matter.
          .toSorted(
            (a, b) => b.weight - a.weight || a.place.file.localeCompare(b.place.file) || a.place.start - b.place.start
          );
        const least = (rated[0]?.weight ?? 0) * WEAKEST;
        const perFile = new Map<string, number>();
        const best = rated
          .filter(({ place: { file }, weight }) => {
            const used = perFile.get(file) ?? 0;
            if (weight < least || used >= MAX_PER_FILE) return false;
            perFile.set(file, used + 1);
            return true;
          })
          .slice(0, MAX_PLACES)
          .map(({ place: { named: _named, told: _told, value, ...place } }) => ({
            ...place,
            ...(value && PLAIN_VALUE.test(value) ? { value } : {}),
          }));
        return best.length > 0 ? [[chapter, best]] : [];
      })
    );
  };
  /** By chapter, the words that no source has at all: whoever looks for them loses time. */
  const absent = (taken: ReadonlySet<string> | null): Record<string, string[]> => {
    const files = [...inFiles].filter(([file]) => !taken || taken.has(file));
    if (files.length === 0) return {};
    const found = new Set(files.flatMap(([, words]) => [...words]));
    return Object.fromEntries(
      topics.map(({ chapter, words, side }) => {
        const latin = words.filter((word) => !HAN.test(word)).map((word) => word.replace('*', ''));
        return [chapter, [...latin, ...side].filter((stem) => !found.has(stem))];
      })
    );
  };
  return { visit, places, absent };
}
