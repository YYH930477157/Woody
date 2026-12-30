/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * What stands in every file of a project, short enough to be read as a whole: how it introduces
 * itself, and what its functions and tables are called. A model tells from that what most files are
 * for, and only opens those it cannot tell.
 */

import { createHash } from 'crypto';
import path from 'path';
import type { Definition } from '@process/services/cmake/workspace/compiled/definitions';
import { takeSnapshot, type SnapshotBuild } from '../../update/codeChanges';
import { takenInBy } from '../../update/headers';
import { foreignFolder } from '../places';

/** A source with its header, a header of its own, or a folder that is told as one. */
export type CodeItem = {
  /** Its first file, or the folder with a slash at the end. */
  id: string;
  files: string[];
  digest: string;
  /** Another one when the file may be for something else now. */
  mark: string;
};

const INTRO_CHARS = 260;
const NAMES_CHARS = 460;
const NOTE_CHARS = 60;
/** Lines above a function that can say what it does. */
const NOTE_LINES = 3;
const FOLDER_NAMES = 40;
/** A folder of others with more files than this is told as one. */
const FOLDED_FROM = 8;
/** More than this many are not read one by one: the largest folders are told as one then. */
export const MOST_ITEMS = 400;

const SOURCE = /\.(?:c|cc|cpp|cxx)$/i;
const markOf = (text: string): string => createHash('sha1').update(text).digest('base64').slice(0, 12);
const cut = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most)}…` : text);

/** Lines of a file's first comment that say nothing about what it is for. */
const FORMAL =
  /copyright|licen[cs]e|all rights|spdx|warranty|redistribut|https?:|^\W*(?:author|date|version|e?mail|history|modif\w*|created?|作者|日期|版本|修改\S*|版权|公司)\s*(?:[:：]|$)/i;
/** The words of a comment, without its frame. */
const wordsOf = (comment: string): string =>
  comment
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^[\s/*!=#-]+|[\s/*=#-]+$/g, '')
        .replace(/^[@\\](?:brief|file|details|note)\s*:?\s*/i, '')
        .trim()
    )
    .filter((line) => line && !FORMAL.test(line))
    .join(' ');

/** What a file says about itself at its top. */
function introOf(source: string): string {
  const comments = source.slice(0, 4000).matchAll(/\/\*[\s\S]*?\*\/|(?:^[ \t]*\/\/.*(?:\r?\n|$))+/gm);
  for (const { 0: comment, index } of comments) {
    // Behind the first definition a comment is about that, not about the file.
    if (/[;{]/.test(source.slice(0, index).replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ''))) break;
    const words = wordsOf(comment);
    if (words.length > 3) return cut(words, INTRO_CHARS);
  }
  return '';
}

/** What a comment right above a definition says first. */
function noteAbove(lines: readonly string[], start: number): string {
  const above = lines.slice(Math.max(0, start - 1 - NOTE_LINES), start - 1);
  const last = above.at(-1)?.trim() ?? '';
  if (!last.startsWith('//') && !last.endsWith('*/')) return '';
  const comment = above.slice(above.findLastIndex((line) => /\/\*|^\s*\/\//.test(line))).join('\n');
  return cut(wordsOf(comment), NOTE_CHARS);
}

/** The names of what a file has, those that others can use first. */
function namesOf(definitions: readonly Definition[], source: string, isHeader: boolean): string {
  const lines = source.split(/\r?\n/);
  const isOwn = ({ start, end }: Definition) =>
    /\bstatic\b/.test(
      lines
        .slice(start - 1, end)
        .join(' ')
        .slice(0, 200)
    );
  const wanted = definitions.filter(
    ({ kind, text }) =>
      kind === 'function' || kind === 'data' || (isHeader && (kind === 'declaration' || kind === 'enum') && text)
  );
  const named = wanted.map((definition) => {
    const { kind, names, text, start } = definition;
    const name = kind === 'declaration' ? (/(\w+)\s*(?:\(|\[|;|$)/.exec(text)?.[1] ?? '') : names.join(', ');
    const note = noteAbove(lines, start);
    return { name: note && name ? `${name} (${note})` : name, own: isOwn(definition) };
  });
  const all = [...named.filter(({ own }) => !own), ...named.filter(({ own }) => own)].map(({ name }) => name);
  return cut([...new Set(all.filter(Boolean))].join(', '), NAMES_CHARS);
}

type Seen = { file: string; intro: string; names: string; lines: number };

const stemOf = (file: string): string => path.posix.basename(file, path.posix.extname(file)).toLowerCase();

/** Sources with the headers that belong to them; a header without a source stands for itself. */
function pairs(files: readonly Seen[]): Seen[][] {
  const sources = files.filter(({ file }) => SOURCE.test(file));
  const byStem = new Map<string, Seen[]>();
  for (const seen of sources) byStem.set(stemOf(seen.file), [...(byStem.get(stemOf(seen.file)) ?? []), seen]);
  const groups = new Map(sources.map((seen) => [seen.file, [seen]]));
  for (const seen of files) {
    if (SOURCE.test(seen.file)) continue;
    const same = byStem.get(stemOf(seen.file)) ?? [];
    const beside = same.find(({ file }) => path.posix.dirname(file) === path.posix.dirname(seen.file));
    const owner = beside ?? (same.length === 1 ? same[0] : undefined);
    if (owner) groups.get(owner.file)!.push(seen);
    else groups.set(seen.file, [seen]);
  }
  return [...groups.values()];
}

function itemOf(group: readonly Seen[]): CodeItem {
  const [{ file, intro, names, lines }, ...others] = group;
  const said = [intro, ...others.map((other) => other.intro)].find(Boolean) ?? '';
  const has = names || others.map((other) => other.names).find(Boolean) || '';
  const digest = [`${lines} lines`, ...(said ? [`says: ${said}`] : []), ...(has ? [`has: ${has}`] : [])].join('; ');
  return { id: file, files: group.map((seen) => seen.file), digest, mark: markOf(`${said}\n${has}`) };
}

function folderItem(folder: string, files: readonly string[]): CodeItem {
  const names = files.map((file) => file.slice(folder.length));
  const shown = names.slice(0, FOLDER_NAMES).join(', ');
  return {
    id: folder,
    files: [...files],
    digest: `a folder with ${files.length} files, to be told as one: ${shown}${names.length > FOLDER_NAMES ? ', …' : ''}`,
    // What a whole folder is for does not change with one file.
    mark: 'folder',
  };
}

const folderOf = (file: string): string => {
  const at = file.lastIndexOf('/');
  return at < 0 ? './' : file.slice(0, at + 1);
};

/** Takes groups of files that `folderFor` puts in the same folder together, when there are enough of them. */
function folded(groups: readonly Seen[][], folderFor: (group: readonly Seen[]) => string | null, from: number) {
  const byFolder = new Map<string, Seen[][]>();
  for (const group of groups) {
    const folder = folderFor(group);
    if (folder) byFolder.set(folder, [...(byFolder.get(folder) ?? []), group]);
  }
  const large = new Map([...byFolder].filter(([, inside]) => inside.length > from));
  const isIn = (group: readonly Seen[]): boolean => large.has(folderFor(group) ?? '');
  return {
    folders: [...large].map(([folder, inside]) =>
      folderItem(
        folder,
        inside
          .flat()
          .map(({ file }) => file)
          .toSorted()
      )
    ),
    rest: groups.filter((group) => !isIn(group)),
  };
}

/** Everything there is to say something about, by folder. */
export async function codeItems(workspace: string, build: SnapshotBuild): Promise<CodeItem[]> {
  const seen: Seen[] = [];
  const code = await takeSnapshot(workspace, build, (file, definitions, source) => {
    const names = namesOf(definitions, source, !SOURCE.test(file));
    seen.push({ file, intro: introOf(source), names, lines: source.split('\n').length });
  });
  const taken = takenInBy(code);
  const all = pairs(seen.toSorted((a, b) => a.file.localeCompare(b.file)));
  const foreign = folded(all, ([{ file }]) => foreignFolder(file), FOLDED_FROM);
  const isUnused = (group: readonly Seen[]) => taken !== null && !group.some(({ file }) => taken.has(file));
  const unused = folded(foreign.rest, (group) => (isUnused(group) ? folderOf(group[0].file) : null), FOLDED_FROM);
  const folders = [...foreign.folders, ...unused.folders];
  let { rest } = unused;
  while (rest.length + folders.length > MOST_ITEMS) {
    const sizes = new Map<string, number>();
    for (const [{ file }] of rest) sizes.set(folderOf(file), (sizes.get(folderOf(file)) ?? 0) + 1);
    const [largest, size] = [...sizes].toSorted((a, b) => b[1] - a[1])[0];
    if (size < 2) break;
    const next = folded(rest, ([{ file }]) => (folderOf(file) === largest ? largest : null), 1);
    folders.push(...next.folders);
    ({ rest } = next);
  }
  // A folder can be told twice, for the files of it that are built and for those that are not.
  const once = new Map<string, CodeItem>();
  for (const folder of folders)
    once.set(folder.id, folderItem(folder.id, [...(once.get(folder.id)?.files ?? []), ...folder.files]));
  return [...rest.map(itemOf), ...once.values()].toSorted((a, b) => a.id.localeCompare(b.id));
}
