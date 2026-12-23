/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Which headers a build sees is as good as a change to them: a product switch that includes another
 * configuration header changes every value in it, though no header was edited.
 */

import path from 'path';
import type { Definition } from '@process/services/cmake/workspace/compiled/definitions';

type Files = Record<
  string,
  { mark: string; definitions: { kind: string; names: string[]; at: [number, number, string]; under?: string }[] }
>;
type Paths = string[] | null;
/** What of a snapshot decides which files a name comes from. */
type Seen = { sources: Paths; includes: Paths; files: Files };

export const HEADER = /\.(?:h|hh|hpp|hxx|inc|inl|def|tbl)$/i;
const INCLUDED = /#include ?(?:"([^"]+)"|<([^>]+)>)/g;
const CONDITIONS = /^[ \t]*#[ \t]*(?:el)?if(?:n?def)?\b(?:[^\n\\]|\\\r?\n|\\)*/gm;

export const keyOf = (file: string): string => (process.platform === 'win32' ? file.toLowerCase() : file);
export const wordsIn = (text: string): string[] => text.match(/[A-Za-z_]\w*/g) ?? [];
/** Stands for whether a macro is defined, apart from its value. */
export const presence = (name: string): string => `?${name}`;
/** What conditions ask for: values by name, and with {@link presence} what only has to be defined. */
export const askedBy = (conditions: readonly string[]): string[] =>
  conditions.flatMap((condition) => {
    const present = [...condition.matchAll(/\bdefined ?\(? ?(\w+)\)?/g)].map(([, name]) => presence(name));
    return [...present, ...wordsIn(condition.replace(/\bdefined ?\(? ?\w+\)?/g, ' '))];
  });
/** Words that some `#if` of a source asks for. */
export const conditionWords = (source: string): string[] => (source.match(CONDITIONS) ?? []).flatMap(wordsIn);

/** The condition that only keeps a header from being read twice. */
export function guardOf(definitions: readonly Definition[]): string | null {
  const first = definitions.find(({ kind }) => kind !== 'include');
  if (first?.kind !== 'macro' || !/^#define \w+(?: 1)?$/.test(first.text)) return null;
  const guard = `!defined(${first.names[0]})`;
  return first.conditions.length === 1 && first.conditions[0] === guard ? guard : null;
}

const includesOf = (files: Files, file: string) =>
  (files[file]?.definitions ?? []).filter(({ kind }) => kind === 'include');
const targetsOf = (files: Files, file: string) => includesOf(files, file).flatMap(({ names }) => names);

/** Which files the `#include` lines of a project may mean, before and now. */
export function includeGraph(before: Files, now: Files) {
  const byName = new Map<string, string[]>();
  for (const file of new Set([...Object.keys(before), ...Object.keys(now)])) {
    const name = keyOf(path.posix.basename(file));
    byName.set(name, [...(byName.get(name) ?? []), file]);
  }
  /** Files with that name, by the end of their path. */
  const direct = (target: string): string[] => {
    const parts = target.split(/[\\/]/).filter((part) => part && part !== '.' && part !== '..');
    const candidates = byName.get(keyOf(parts.at(-1) ?? '')) ?? [];
    const exact = candidates.filter((file) => keyOf(`/${file}`).endsWith(`/${keyOf(parts.join('/'))}`));
    return exact.length ? exact : candidates;
  };
  /** The targets themselves and all that their files include. */
  const targetsFrom = (first: readonly string[], versions: readonly Files[]): Set<string> => {
    const found = new Set(first);
    // A set also gives what is added while it is read.
    for (const target of found)
      for (const file of direct(target))
        for (const files of versions) for (const next of targetsOf(files, file)) found.add(next);
    return found;
  };
  const known = new Map<string, ReadonlySet<string>>();
  const filesOf = (target: string): ReadonlySet<string> => {
    const files = known.get(target) ?? new Set([...targetsFrom([target], [before, now])].flatMap(direct));
    known.set(target, files);
    return files;
  };

  /**
   * What a file that says something else sees now and did not see before, or the other way round. A
   * line under a condition counts with all behind it, as it may only now be in force.
   */
  const switchedIn = (file: string): string[] => {
    const [old, fresh] = [includesOf(before, file), includesOf(now, file)];
    const marksOf = (lines: typeof old) => lines.map(({ at }) => at[2]);
    const [was, is] = [marksOf(old), marksOf(fresh)];
    if (was.join() === is.join()) return [];
    const guards = [before, now].map((files) => files[file]?.definitions.find(({ kind }) => kind === 'macro')?.under);
    const changed = [...old.filter(({ at }) => !is.includes(at[2])), ...fresh.filter(({ at }) => !was.includes(at[2]))];
    const conditional = changed.filter(({ under }) => under && !guards.includes(under)).flatMap(({ names }) => names);
    const [seen, sees] = [targetsFrom(targetsOf(before, file), [before]), targetsFrom(targetsOf(now, file), [now])];
    const inOne = [...[...seen].filter((name) => !sees.has(name)), ...[...sees].filter((name) => !seen.has(name))];
    // The first of two headers that define the same may win, so their order says something too.
    const isMoved = was.filter((mark) => is.includes(mark)).join() !== is.filter((mark) => was.includes(mark)).join();
    return [...new Set([...inOne, ...targetsFrom(conditional, [before, now]), ...(isMoved ? sees : [])])];
  };
  return { direct, filesOf, switchedIn };
}

/**
 * The files a build took in: its sources and all that they include, the branches of an `#if` not
 * told apart. Null when that cannot be known.
 */
export function takenInBy({ files, sources, includes }: Seen): ReadonlySet<string> | null {
  if (!sources || !includes) return null;
  const { direct } = includeGraph(files, files);
  const names = new Map(Object.keys(files).map((name) => [keyOf(name), name]));
  const found = new Set(sources.flatMap((file): string | string[] => names.get(keyOf(file)) ?? []));
  // A set also gives what is added while it is read.
  for (const file of found) {
    for (const target of targetsOf(files, file)) {
      if (target.startsWith('*')) return null;
      const places = [path.posix.dirname(file), ...includes].map((folder) =>
        names.get(keyOf(path.posix.normalize(path.posix.join(folder, target.replace(/\\/g, '/')))))
      );
      const known = places.filter((name): name is string => name !== undefined);
      for (const name of known.length ? known : direct(target)) found.add(name);
    }
  }
  return found;
}

/** Files whose text goes into a definition, such as the entries of a table. */
export const includedIn = (text: string): string[] =>
  [...text.matchAll(INCLUDED)].map(([, quoted, system]) => quoted ?? system);

/**
 * What the build takes besides the text of the sources: files that joined or left it, and headers
 * that exist more than once when other folders are searched, as another of them may be in use now.
 */
export function otherFiles(before: Seen, now: Seen): { entered: string[]; left: string[]; headers: string[] } {
  // The build system and the disk may write a name in different case.
  const names = new Map([...Object.keys(before.files), ...Object.keys(now.files)].map((name) => [keyOf(name), name]));
  const missingIn = (from: Paths, other: Paths): string[] => {
    const known = new Set(other?.map(keyOf));
    return other && from ? from.filter((name) => !known.has(keyOf(name))) : [];
  };
  const known = (files: string[]) =>
    files.flatMap((file): string[] => (names.has(keyOf(file)) ? [names.get(keyOf(file))!] : []));
  const [entered, left] = [missingIn(now.sources, before.sources), missingIn(before.sources, now.sources)].map(known);

  const folders = [...missingIn(now.includes, before.includes), ...missingIn(before.includes, now.includes)].map(keyOf);
  const kept = (own: Paths, other: Paths) =>
    own?.map(keyOf).filter((folder) => other?.some((entry) => keyOf(entry) === folder)) ?? [];
  const isReordered = kept(before.includes, now.includes).join('\n') !== kept(now.includes, before.includes).join('\n');
  if (folders.length === 0 && !isReordered) return { entered, left, headers: [] };
  const sameName = new Map<string, string[]>();
  for (const file of Object.keys(now.files)) {
    if (!HEADER.test(file)) continue;
    const name = keyOf(path.posix.basename(file));
    sameName.set(name, [...(sameName.get(name) ?? []), file]);
  }
  const isIn = (file: string) => folders.some((folder) => !folder || keyOf(file).startsWith(`${folder}/`));
  return {
    entered,
    left,
    headers: [...sameName.values()].filter((copies) => copies.length > 1 && (isReordered || copies.some(isIn))).flat(),
  };
}
