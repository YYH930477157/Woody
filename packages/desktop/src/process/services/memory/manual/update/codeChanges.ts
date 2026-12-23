/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * What changed in the code since the entries were checked. When a manual is started, a mark of every
 * definition in the project is kept (no source text), so that later each piece of evidence can be
 * held against the code as it is now: does the function, macro or table row it points to still say
 * the same, and do the macros and functions named there?
 */

import { createHash } from 'crypto';
import path from 'path';
import {
  C_SOURCE,
  definitionsIn,
  listSources,
  readSource,
  type Definition,
  type DefinitionPart,
} from '@process/services/cmake/workspace/compiled/definitions';
import type { BuildInputs } from '@process/services/cmake/workspace/compiled';
import type { Evidence } from '../types';
import {
  askedBy,
  conditionWords,
  guardOf,
  HEADER,
  includedIn,
  includeGraph,
  otherFiles,
  presence,
  takenInBy,
  wordsIn,
} from './headers';

type KeptPart = [start: number, end: number, mark: string];
type Kept = {
  kind: Definition['kind'];
  names: string[];
  /** Lines and mark. */
  at: KeptPart;
  rows?: KeptPart[];
  /** The rows are parts of one value, such as the members of a struct. */
  whole?: true;
  values?: Record<string, string>;
  /** Mark of the conditions around it. */
  under?: string;
};
export type CodeSnapshot = {
  version: 1;
  /** Label of the build the lines were checked against, and what its command line defines. */
  build: string | null;
  defines: Record<string, string>;
  /** The files it compiles and the folders of its headers, as paths from the project folder; null when not known. */
  sources: string[] | null;
  includes: string[] | null;
  /** By path from the project folder, with `/`. */
  files: Record<string, { mark: string; definitions: Kept[] }>;
};

/** A definition or table row that is new or says something else. */
export type ChangedPlace = { file: string; start: number; end: number; name: string; kind: string; isNew: boolean };

/** The build the code is for: `label` is null without one, `inputs` when they cannot be read. */
export type SnapshotBuild = { label: string | null; inputs: BuildInputs | null };

export type CodeChanges = {
  /** Another build: nothing that was found before holds for it. */
  otherBuild: boolean;
  /** Whether anything about the code or the build differs. */
  isDifferent: boolean;
  /** Files that say something else, or that the build takes in now or no longer. */
  files: string[];
  places: ChangedPlace[];
  /** Whether a word stands in code that is new or changed. */
  mentions: (word: string) => boolean;
  /**
   * The line where evidence is now, or null when what it shows may be different. `shared`: it stands
   * for several entries, so all of the table or function around it counts.
   */
  locate: (evidence: Evidence, shared: boolean) => Promise<number | null>;
  /** A place of an earlier comparison as it is now, or null when it is gone. */
  find: (place: ChangedPlace) => ChangedPlace | null;
};

/** For each place whether the build leaves it out: the line, or all of its `file`. */
export type IsOff = (places: { file: string; line: number }[]) => Promise<(false | 'line' | 'file')[]>;

/** Nothing a user would notice comes with one of these alone. */
const UNLISTED: ReadonlySet<Definition['kind']> = new Set(['declaration', 'type', 'include']);
const READ_AT_ONCE = 32;
/** A changed value reaches others through macros that use it, and macros that use those. */
const MAX_ROUNDS = 20;
const SHORTEST_WORD = 3;

/** A row that is an entry of its own, `{ 1, "Date" }` or `[LOG_A] = { 1 }`; others are parts of one value. */
const RECORD = /^(?:\[[^\]]*\]\s*=?\s*)?\{/;
/** Begins what a table of such entries means: the marks of all of them. */
const RECORDS = 'rows:';

const markOf = (text: string): string => createHash('sha1').update(text).digest('base64').slice(0, 12);
const squeezed = (text: string): string => text.replace(/\s+/g, ' ').trim();
const saying = ({ conditions, text }: Pick<Definition, 'conditions' | 'text'>): string =>
  [...conditions, text].join('\n');

const keptOf = (definition: Definition): Kept => {
  const { kind, names, start, end, conditions, rows, values } = definition;
  return {
    kind,
    names,
    at: [start, end, markOf(saying(definition))],
    ...(rows.length ? { rows: rows.map((row): KeptPart => [row.start, row.end, markOf(row.text)]) } : {}),
    ...(rows.length && !rows.every(({ text }) => RECORD.test(text)) ? { whole: true } : {}),
    ...(Object.keys(values).length ? { values } : {}),
    ...(conditions.length ? { under: markOf(conditions.join('\n')) } : {}),
  };
};

/** Marks of all C sources of a project; `visit` sees each file's definitions while they are at hand. */
export async function takeSnapshot(
  root: string,
  { label, inputs }: SnapshotBuild,
  visit?: (file: string, definitions: Definition[], source: string) => void
): Promise<CodeSnapshot> {
  const files = (await listSources(root)).filter((file) => C_SOURCE.test(file));
  const fromRoot = (file: string) => path.relative(root, file).replace(/\\/g, '/');
  const out: CodeSnapshot = {
    version: 1,
    build: label,
    defines: inputs?.defines ?? {},
    sources: inputs && inputs.sources.map(fromRoot).toSorted(),
    includes: inputs && inputs.includes.map(fromRoot),
    files: {},
  };
  for (let start = 0; start < files.length; start += READ_AT_ONCE) {
    // oxlint-disable-next-line no-await-in-loop -- a few files at a time, so the app stays usable
    await Promise.all(
      files.slice(start, start + READ_AT_ONCE).map(async (file) => {
        const source = await readSource(file);
        if (source === null) return;
        const definitions = definitionsIn(source);
        const name = fromRoot(file);
        visit?.(name, definitions, source);
        out.files[name] = { mark: markOf(source), definitions: definitions.map(keptOf) };
      })
    );
  }
  return out;
}

/** A constant, macro or plain value counts for what it is made of, a function only for itself. */
type NameKind = 'value' | 'function';
function namesIn({ kind, names, at, rows, whole, values }: Kept): { name: string; as: NameKind; meaning: string }[] {
  const constants = Object.entries(values ?? {}).map(([name, meaning]) => ({ name, as: 'value' as const, meaning }));
  if (kind !== 'macro' && kind !== 'function' && kind !== 'data') return constants;
  const as = kind === 'function' ? 'function' : 'value';
  const meaning = rows && !whole ? `${RECORDS}${rows.map(([, , mark]) => mark).join(' ')}` : at[2];
  return [...constants, ...names.map((name) => ({ name, as, meaning }) as const)];
}

/** Whether a name means the same: a new entry in a table changes nothing about the others. */
function isSame(before = '', now = ''): boolean {
  if (before === now) return true;
  const [old, fresh] = [before.split('\n'), now.split('\n')];
  const holds = (was: string): boolean => {
    if (fresh.includes(was)) return true;
    if (!was.startsWith(RECORDS)) return false;
    const wanted = was.slice(RECORDS.length).split(' ');
    return fresh.some((is) => {
      if (!is.startsWith(RECORDS)) return false;
      let found = 0;
      for (const mark of is.slice(RECORDS.length).split(' ')) if (mark === wanted[found]) found++;
      return found === wanted.length;
    });
  };
  return old.length === fresh.length && old.every(holds);
}

/** What each name is defined as over the whole project, as one text to compare. */
function meanings({ files, defines }: CodeSnapshot, wanted: NameKind): Map<string, string> {
  const found = new Map<string, string[]>();
  const add = (name: string, meaning: string) => {
    const known = found.get(name);
    if (known) known.push(meaning);
    else found.set(name, [meaning]);
  };
  if (wanted === 'value') for (const [name, value] of Object.entries(defines)) add(name, `-D${value}`);
  for (const { definitions } of Object.values(files))
    for (const entry of definitions)
      for (const { name, as, meaning } of namesIn(entry)) if (as === wanted) add(name, meaning);
  return new Map([...found].map(([name, parts]) => [name, parts.toSorted().join('\n')]));
}

/**
 * Names whose definitions differ only in code that is not compiled, such as the port of a library
 * for another processor: whoever uses the name does not get to see that.
 */
async function changedOutside(
  names: ReadonlySet<string>,
  files: readonly string[],
  before: CodeSnapshot,
  now: CodeSnapshot,
  isOff: IsOff
): Promise<Set<string>> {
  type Mark = { line: number; under: string };
  type Site = { name: string; file: string; added: Mark[]; removed: Mark[] };
  const sites = files.flatMap((file): Site[] => {
    const marksIn = (snapshot: CodeSnapshot) => {
      const found = new Map<string, Map<string, Mark>>();
      for (const entry of snapshot.files[file]?.definitions ?? []) {
        for (const { name, meaning } of namesIn(entry)) {
          if (names.has(name))
            found.set(
              name,
              (found.get(name) ?? new Map()).set(meaning, { line: entry.at[0], under: entry.under ?? '' })
            );
        }
      }
      return found;
    };
    const [old, fresh] = [marksIn(before), marksIn(now)];
    return [...new Set([...old.keys(), ...fresh.keys()])].flatMap((name) => {
      const [was, is] = [old, fresh].map((marks) => marks.get(name) ?? new Map<string, Mark>());
      const onlyIn = (marks: Map<string, Mark>, other: Map<string, Mark>) =>
        [...marks].flatMap(([meaning, mark]) => (other.has(meaning) ? [] : [mark]));
      const [added, removed] = [onlyIn(is, was), onlyIn(was, is)];
      return added.length + removed.length ? [{ name, file, added, removed }] : [];
    });
  });
  const places = sites.flatMap(({ file, added }) => [{ file, line: 1 }, ...added.map(({ line }) => ({ file, line }))]);
  const off = places.length ? await isOff(places) : [];
  const taken = files.some((file) => !(file in now.files)) ? takenInBy(before) : null;
  const inside = new Set<string>();
  let at = 0;
  for (const { name, file, added, removed } of sites) {
    const [fileOff, ...addedOff] = off.slice(at, (at += added.length + 1));
    // What is gone may have been compiled, unless one under the same condition took its place.
    const isReplaced = removed.every(({ under }) => added.some((mark) => mark.under === under));
    // A file that is gone is in no build now: what counts is whether the one before took it in.
    const isUnused = file in now.files ? fileOff === 'file' : taken !== null && !taken.has(file);
    const isOutside = isUnused || (isReplaced && addedOff.every(Boolean));
    if (!isOutside) inside.add(name);
  }
  const seen = new Set(sites.map(({ name }) => name));
  return new Set([...seen].filter((name) => !inside.has(name)));
}

const covers = ([start, end]: KeptPart, line: number): boolean => start <= line && end >= line;
const size = ([start, end]: KeptPart): number => end - start;
/** The smallest definition around a line: a macro can be defined inside a function. */
const around = (definitions: readonly Kept[], line: number): Kept | undefined =>
  definitions.filter(({ at }) => covers(at, line)).toSorted((a, b) => size(a.at) - size(b.at))[0];

/** Whether the rows that are in both versions still come in the same order. */
function keepsOrder(before: readonly KeptPart[], now: readonly KeptPart[]): boolean {
  const marks = (rows: readonly KeptPart[], other: readonly KeptPart[]) => {
    const known = new Set(other.map(([, , mark]) => mark));
    return rows.flatMap(([, , mark]) => (known.has(mark) ? [mark] : []));
  };
  return marks(before, now).join() === marks(now, before).join();
}

/** The definitions and rows of a file that were not there before in the same words. */
function changedPlaces(file: string, before: readonly Kept[], now: readonly Kept[]): ChangedPlace[] {
  const idOf = ({ kind, names }: Kept) => `${kind} ${names.join()}`;
  const known = new Set(before.map((entry) => `${idOf(entry)} ${entry.at[2]}`));
  const old = new Map(before.map((entry) => [idOf(entry), entry]));
  return now.flatMap((entry): ChangedPlace[] => {
    const { kind, names, at, rows } = entry;
    if (UNLISTED.has(kind) || known.has(`${idOf(entry)} ${at[2]}`)) return [];
    const was = old.get(idOf(entry));
    const place = { file, name: names.join(', '), kind, isNew: !was };
    const marks = new Set(was?.rows?.map(([, , mark]) => mark));
    const changed = was?.rows && rows ? rows.filter(([, , mark]) => !marks.has(mark)) : [];
    if (changed.length === 0) return [{ ...place, start: at[0], end: at[1] }];
    return changed.map(([start, end]) => ({ ...place, start, end, kind: 'table row' }));
  });
}

/** Compares a project with what it was when the answers were given. */
export async function compareCode(
  root: string,
  before: CodeSnapshot,
  build: SnapshotBuild,
  isOff: IsOff = async (places) => places.map(() => false)
): Promise<{ now: CodeSnapshot; changes: CodeChanges }> {
  /** What the values of macros, constants and plain data are made of. */
  const uses = new Map<string, Set<string>>();
  /** What decides whether they are defined, and the same of functions. */
  const valuesUnder = new Map<string, Set<string>>();
  const functionsUnder = new Map<string, Set<string>>();
  const note = (map: Map<string, Set<string>>, name: string, words: readonly string[]) => {
    const known = map.get(name) ?? new Set<string>();
    for (const word of words) if (word !== name && word !== presence(name)) known.add(word);
    if (known.size) map.set(name, known);
  };
  /** Definitions that a macro of the command line has a say in. */
  const ruled: { words: Set<string>; place: ChangedPlace }[] = [];
  const commandLine = new Set([...Object.keys(before.defines), ...Object.keys(build.inputs?.defines ?? {})]);
  /** The `#include` lines, with the words that decide about them. */
  const includes: { file: string; target: string; words: Set<string> }[] = [];
  /** Names an `#if` asks for: even a header that says nothing new changes something by being there. */
  const asked = new Set<string>();
  /** Definitions that take in the text of other files. */
  const composed: { names: string[]; files: string[] }[] = [];
  const now = await takeSnapshot(root, build, (file, definitions, source) => {
    const guard = guardOf(definitions);
    for (const word of conditionWords(source)) asked.add(word);
    for (const { kind, names, start, end, text, conditions, rows, values } of definitions) {
      const under = askedBy(conditions.filter((condition) => condition !== guard));
      if (kind === 'include') {
        const [target] = names;
        includes.push({ file, target, words: new Set([...under, ...(target.startsWith('*') ? wordsIn(target) : [])]) });
        continue;
      }
      const taken = includedIn(text);
      if (taken.length) composed.push({ names: [...names, ...Object.keys(values)], files: taken });
      const words = new Set(wordsIn([text, ...conditions].join(' ')).filter((word) => commandLine.has(word)));
      if (words.size && !UNLISTED.has(kind))
        ruled.push({ words, place: { file, start, end, name: names.join(', '), kind, isNew: false } });
      for (const [name, value] of Object.entries(values)) {
        note(uses, name, wordsIn(value));
        note(valuesUnder, name, under);
      }
      if (kind === 'function') for (const name of names) note(functionsUnder, name, under);
      if (kind === 'macro' || (kind === 'data' && !(rows.length > 0 && rows.every((row) => RECORD.test(row.text))))) {
        for (const name of names) {
          note(uses, name, wordsIn(text));
          note(valuesUnder, name, under);
        }
      }
    }
  });

  if (!build.inputs) {
    // Without a build now, the code is held against what the build of then was given.
    Object.assign(now, { build: before.build, defines: before.defines });
    Object.assign(now, { sources: before.sources, includes: before.includes });
  }
  const { entered, left, headers } = otherFiles(before, now);
  const edited = [...new Set([...Object.keys(before.files), ...Object.keys(now.files)])].filter(
    (file) => before.files[file]?.mark !== now.files[file]?.mark
  );
  const files = [...new Set([...edited, ...entered, ...left])].toSorted();
  const byKind = (kind: NameKind) => [meanings(before, kind), meanings(now, kind)] as const;
  const [ofValues, ofFunctions] = [byKind('value'), byKind('function')];
  const differing = ([old, fresh]: typeof ofValues): Set<string> =>
    new Set([...new Set([...old.keys(), ...fresh.keys()])].filter((name) => !isSame(old.get(name), fresh.get(name))));
  const [values, functions] = [differing(ofValues), differing(ofFunctions)];
  const outside = await changedOutside(new Set([...values, ...functions]), edited, before, now, isOff);
  for (const name of outside) {
    // What the command line defines is always seen.
    if (before.defines[name] === now.defines[name]) values.delete(name);
    functions.delete(name);
  }
  const conditionsOf = ({ files: all, defines }: CodeSnapshot) => {
    const found = new Map<string, string[]>(Object.keys(defines).map((name) => [name, ['-D']]));
    for (const { definitions } of Object.values(all))
      for (const entry of definitions)
        for (const { name, as } of namesIn(entry))
          if (as === 'value' && values.has(name)) found.set(name, [...(found.get(name) ?? []), entry.under ?? '']);
    return found;
  };
  const [definedThen, definedNow] = [before, now].map(conditionsOf);
  for (const name of values)
    if (definedThen.get(name)?.toSorted().join() !== definedNow.get(name)?.toSorted().join())
      values.add(presence(name));
  /** Names with more than one meaning in the project: which one holds depends on the files in use. */
  const several = new Set(
    [...ofValues, ...ofFunctions].flatMap((found) =>
      [...found].filter(([, meaning]) => new Set(meaning.split('\n')).size > 1).map(([name]) => name)
    )
  );
  type Names = { values: Set<string>; functions: Set<string> };
  const everywhere: Names = { values, functions };
  const doubt = (file: string, all: boolean, to = everywhere) => {
    for (const snapshot of [before, now])
      for (const entry of snapshot.files[file]?.definitions ?? [])
        for (const { name, as } of namesIn(entry))
          if (all || several.has(name) || asked.has(name)) {
            if (as === 'function') to.functions.add(name);
            else to.values.add(name).add(presence(name));
          }
  };
  // Another file of the build, or another header of the same name, may define these otherwise.
  for (const file of [...entered, ...left, ...headers]) doubt(file, true);
  const { direct, filesOf, switchedIn } = includeGraph(before.files, now.files);
  /** What a file that includes others now sees otherwise; for one that is no header only there. */
  const inFile = new Map<string, Names>();
  const switched = edited
    .filter((file) => before.files[file] && now.files[file])
    .map((file) => ({ file, targets: switchedIn(file) }))
    .filter(({ targets }) => targets.length > 0);
  const unused = switched.length ? await isOff(switched.map(({ file }) => ({ file, line: 1 }))) : [];
  switched.forEach(({ file, targets }, index) => {
    if (unused[index] === 'file') return;
    const to = HEADER.test(file) ? everywhere : { values: new Set<string>(), functions: new Set<string>() };
    if (to !== everywhere) inFile.set(file, to);
    for (const target of targets) {
      // A macro names the file, and what it named before is not known.
      if (target.startsWith('*')) for (const name of several) to.values.add(name);
      else for (const other of direct(target)) doubt(other, false, to);
    }
  });
  const isOther = new Set([...files, ...headers]);
  const takesOther = (text: string | string[]) =>
    (typeof text === 'string' ? includedIn(text) : text).some((target) =>
      [...filesOf(target)].some((file) => isOther.has(file))
    );
  for (const { names, files: taken } of composed) if (takesOther(taken)) for (const name of names) values.add(name);
  const anyOf = (words: ReadonlySet<string>, known: ReadonlySet<string>) => [...words].some((word) => known.has(word));
  /** Adds what is made of these values, or only defined because of them. */
  const spread = (found: Set<string>) => {
    for (const [name, words] of uses) if (!found.has(name) && anyOf(words, found)) found.add(name);
    for (const [name, words] of valuesUnder)
      if (!found.has(presence(name)) && anyOf(words, found)) found.add(name).add(presence(name));
  };
  const revealed = new Set<string>();
  for (let round = 0, count = 0; round < MAX_ROUNDS && count !== values.size; round++) {
    count = values.size;
    spread(values);
    const open = includes.filter(({ target, words }) => !revealed.has(target) && anyOf(words, values));
    // oxlint-disable-next-line no-await-in-loop -- what a header brings can switch the next one
    const states = open.length ? await isOff(open.map(({ file }) => ({ file, line: 1 }))) : [];
    for (const [index, { target }] of open.entries()) {
      if (states[index] === 'file' || revealed.has(target)) continue;
      revealed.add(target);
      if (target.startsWith('*')) for (const name of several) values.add(name);
      else for (const file of filesOf(target)) doubt(file, false);
    }
  }
  /** All that these names reach, and who calls a function that changed, also through one macro, but not the callers of those. */
  const reachOf = (from: Names): Set<string> => {
    const [ownValues, ownFunctions] = [new Set(from.values), new Set(from.functions)];
    for (let round = 0, count = 0; round < MAX_ROUNDS && count !== ownValues.size; round++) {
      count = ownValues.size;
      spread(ownValues);
    }
    for (const [name, words] of functionsUnder) if (anyOf(words, ownValues)) ownFunctions.add(name);
    const wrappers = [...uses].filter(([, words]) => anyOf(words, ownFunctions)).map(([name]) => name);
    return new Set([...ownValues, ...ownFunctions, ...wrappers]);
  };
  const changed = reachOf(everywhere);
  const reachIn = new Map<string, Set<string>>();
  const changedFor = (file: string): Set<string> => {
    const own = inFile.get(file);
    if (!own) return changed;
    const known =
      reachIn.get(file) ??
      reachOf({ values: new Set([...values, ...own.values]), functions: new Set([...functions, ...own.functions]) });
    reachIn.set(file, known);
    return known;
  };

  const places = files.flatMap((file) =>
    // All of a file that was not compiled before is new to the product.
    changedPlaces(
      file,
      entered.includes(file) ? [] : (before.files[file]?.definitions ?? []),
      now.files[file]?.definitions ?? []
    )
  );
  const redefined = new Set([...commandLine].filter((name) => before.defines[name] !== now.defines[name]));
  const isListed = new Set(places.map(({ file, start }) => `${file}:${start}`));
  for (const { words, place } of ruled)
    if (anyOf(words, redefined) && !isListed.has(`${place.file}:${place.start}`)) places.push(place);

  const sources = new Map<string, Promise<{ lines: string[]; definitions: Definition[] }>>();
  const open = (file: string) => {
    const known = sources.get(file);
    if (known) return known;
    const reading = readSource(path.join(root, file)).then((source) => ({
      lines: (source ?? '').split(/\r?\n/),
      definitions: C_SOURCE.test(file) ? definitionsIn(source ?? '') : [],
    }));
    sources.set(file, reading);
    return reading;
  };
  const changedText = (
    await Promise.all(
      [...new Set(places.map(({ file }) => file))].map(async (file) => {
        const { lines } = await open(file);
        return places
          .filter((place) => place.file === file)
          .map(({ start, end }) => lines.slice(start - 1, end).join('\n'));
      })
    )
  )
    .flat()
    .join('\n')
    .toLowerCase();
  const changedNames = [...changed].map((name) => name.toLowerCase());

  /** The line where the quoted text begins in a part of a file, the nearest to where it should be. */
  const lineOf = (lines: string[], part: Pick<DefinitionPart, 'start' | 'end'>, seen: string, wanted: number) => {
    const numbers = Array.from({ length: part.end - part.start + 1 }, (_, index) => part.start + index);
    const found = numbers
      .filter((n) => squeezed(lines[n - 1] ?? '').includes(seen))
      .toSorted((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))[0];
    if (found) return found;
    // A text over several lines begins on the last line from which all of it still follows.
    const rest = (n: number) => squeezed(lines.slice(n - 1, part.end).join('\n'));
    return numbers.findLast((n) => rest(n).includes(seen)) ?? null;
  };

  const locate: CodeChanges['locate'] = async ({ file, line, seen }, shared) => {
    const nearest = async (): Promise<number | null> => {
      const { lines } = await open(file);
      const found = lines.flatMap((text, index) => (squeezed(text).includes(seen) ? [index + 1] : []));
      return found.toSorted((a, b) => Math.abs(a - line) - Math.abs(b - line))[0] ?? null;
    };
    if (!C_SOURCE.test(file)) return nearest();
    const [was, is] = [before.files[file], now.files[file]];
    if (!was || !is) return null;
    const definition = around(was.definitions, line);
    // Such as an `#if` or `#include`: it holds as long as it is there and means the same.
    if (!definition) return wordsIn(seen).some((word) => changedFor(file).has(word)) ? null : nearest();
    const row = shared ? undefined : definition.rows?.find((entry) => covers(entry, line));
    const same = is.definitions.filter(
      ({ kind, names }) => kind === definition.kind && names.join() === definition.names.join()
    );
    const part = row
      ? same
          .filter(({ rows }) => rows && keepsOrder(definition.rows!, rows))
          .flatMap(({ rows }) => rows!)
          .find(([, , mark]) => mark === row[2])
      : same.find(({ at }) => at[2] === definition.at[2])?.at;
    if (!part) return null;
    const { lines, definitions } = await open(file);
    const owner = definitions.find(({ start, end }) =>
      row ? start <= part[0] && end >= part[1] : start === part[0] && end === part[1]
    );
    const text = row ? owner?.rows.find(({ start }) => start === part[0])?.text : owner && saying(owner);
    if (text === undefined || takesOther(text)) return null;
    if (wordsIn(text).some((word) => changedFor(file).has(word) && !definition.names.includes(word))) {
      return null;
    }
    const start = (row ?? definition.at)[0];
    return lineOf(lines, { start: part[0], end: part[1] }, seen, part[0] + line - start);
  };

  const changes: CodeChanges = {
    otherBuild: build.label !== null && before.build !== null && build.label !== before.build,
    isDifferent: files.length + headers.length + redefined.size > 0,
    files,
    places,
    mentions: (word) => {
      const wanted = squeezed(word).toLowerCase();
      if (wanted.length < SHORTEST_WORD) return false;
      return changedText.includes(wanted) || changedNames.some((name) => name.includes(wanted));
    },
    locate,
    find: (place) => {
      const here = now.files[place.file]?.definitions.filter(({ names }) => names.join(', ') === place.name) ?? [];
      const found = here.find(({ kind }) => kind === place.kind) ?? here[0];
      return found ? { ...place, start: found.at[0], end: found.at[1], kind: found.kind } : null;
    },
  };
  return { now, changes };
}
