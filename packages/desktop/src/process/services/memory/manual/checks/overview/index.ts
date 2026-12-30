/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * What every file of a project is for, known before anything is looked up in the code. Woody has the
 * files read through when a manual starts, and keeps the answers in a document beside the code: from
 * then on only files that changed are read again. A document the user imported or changed is used as
 * it is, and never written to.
 */

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import type { BuiltinLanguage } from '@/common/types/todo/docStandards';
import type { ManualOverview, ManualOverviewText } from '@/common/types/todo/manualRun';
import { C_SOURCE, decodeSource, listSources } from '@process/services/cmake/workspace/compiled/definitions';
import type { SnapshotBuild } from '../../update/codeChanges';
import type { Picking } from '../pick';
import { codeItems, type CodeItem } from './digest';
import { describedIn, documentText, withoutPictures, type Described, type DocumentWords } from './document';
import { readingText, summingText, type KnownCode, type ReadingPiece } from './texts';

/** From the project folder; beside what Woody keeps there of its own. */
export const OVERVIEW_FILE = '.woody/code-overview.md';
const BACKUP_FILE = '.woody/code-overview.bak.md';
const KEPT_FILE = '.woody/manual/overview.json';
const ALL = 'read-all';
/** With the pictures in it, which are left out. */
const IMPORT_BYTES = 20 * 1024 * 1024;
const PIECE = { items: 30, chars: 15_000 };
/** Fewer files than this are not worth a chat of their own. */
const LEAST_ITEMS = 10;
const TEXT_CHARS = 400;
/** With this part of the files changed, what they are together may be something else as well. */
const MUCH = 1 / 3;

type KeptItem = { files: string[]; text: string; mark: string };
type Kept = {
  version: 1;
  /** The name of the document the user imported. */
  from: string;
  about: string;
  folders: Record<string, string>;
  items: Record<string, KeptItem>;
  /** Files of code there are. */
  total: number;
  /** Tells the document as Woody wrote it from one that somebody changed. */
  written: string;
};
type Reading = { items: CodeItem[]; pieces: ReadingPiece[]; done: Set<string>; before: Record<string, string> };

export type CodeOverviewOptions = {
  /** The language the document is written in. */
  language: () => BuiltinLanguage;
  words: () => DocumentWords;
  chats: () => number;
};
export type ReadingStep = {
  unit: string;
  title: string;
  position: number;
  total: number;
  left: number;
  points: string[];
};

const submitSchema = z.object({
  files: z.array(z.object({ path: z.string().trim().min(1), text: z.string().trim() })).default([]),
  about: z.string().trim().max(2000).optional(),
  folders: z.array(z.object({ path: z.string().trim().min(1), text: z.string().trim() })).default([]),
});

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const markOf = (text: string): string => createHash('sha1').update(text.replace(/\r\n/g, '\n')).digest('base64');
const norm = (file: string): string => file.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
const fresh = (): Kept => ({ version: 1, from: '', about: '', folders: {}, items: {}, total: 0, written: '' });
const countFiles = (items: readonly { files: readonly string[] }[]): number =>
  items.reduce((sum, { files }) => sum + files.length, 0);

/** The files in pieces of about the same size, enough of them for every chat to have one. */
export function piecesOf(items: readonly CodeItem[], chats: number): CodeItem[][] {
  const chars = items.reduce((sum, { digest }) => sum + digest.length, 0);
  const count = Math.max(
    1,
    Math.ceil(items.length / PIECE.items),
    Math.ceil(chars / PIECE.chars),
    Math.min(chats, Math.floor(items.length / LEAST_ITEMS))
  );
  const size = Math.ceil(items.length / count);
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size)
  );
}

/** The folder most of these are in; pieces are cut by size, so one rarely ends where a folder does. */
function mainFolder(names: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const name of names) {
    const folder = name.replace(/\/?[^/]*\/?$/, '');
    counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }
  return [...counts].toSorted(([, a], [, b]) => b - a)[0]?.[0] ?? '';
}

export function createCodeOverview({ language, words, chats }: CodeOverviewOptions) {
  const readings = new Map<string, Reading>();
  /** What a document of the user says, as long as it stays the same. */
  const parsed = new Map<string, { mark: string; total: number; about: string; entries: Described[] }>();
  const keyOf = (workspace: string): string => path.resolve(workspace).toLowerCase();
  const inside = (workspace: string, file: string): string => path.join(workspace, ...file.split('/'));

  const load = async (workspace: string): Promise<Kept | null> => {
    const text = await fs.promises.readFile(inside(workspace, KEPT_FILE), 'utf8').catch((): null => null);
    if (text === null) return null;
    try {
      const kept = JSON.parse(text) as Kept;
      return kept.version === 1 ? kept : null;
    } catch {
      return null;
    }
  };
  const write = async (file: string, text: string): Promise<void> => {
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(`${file}.tmp`, text, 'utf8');
    await fs.promises.rename(`${file}.tmp`, file);
  };
  const save = async (workspace: string, kept: Kept): Promise<void> => {
    const items = Object.entries(kept.items)
      .map(([id, { files, text }]) => ({ id, files, text }))
      .toSorted((a, b) => a.id.localeCompare(b.id));
    if (items.length > 0) {
      const text = documentText(words(), kept.about, kept.folders, items);
      await write(inside(workspace, OVERVIEW_FILE), text);
      kept.written = markOf(text);
    }
    await write(inside(workspace, KEPT_FILE), JSON.stringify(kept));
  };

  type State =
    | { source: 'none' }
    | { source: 'generated'; kept: Kept; text: string }
    | { source: 'imported' | 'edited'; kept: Kept | null; text: string };
  const stateOf = async (workspace: string): Promise<State> => {
    const [bytes, kept] = await Promise.all([
      fs.promises.readFile(inside(workspace, OVERVIEW_FILE)).catch((): null => null),
      load(workspace),
    ]);
    if (!bytes)
      return kept && readings.has(keyOf(workspace)) ? { source: 'generated', kept, text: '' } : { source: 'none' };
    const text = decodeSource(bytes);
    if (kept?.from) return { source: 'imported', kept, text };
    return kept && kept.written === markOf(text)
      ? { source: 'generated', kept, text }
      : { source: 'edited', kept, text };
  };
  const ownWords = async (workspace: string, text: string) => {
    const mark = markOf(text);
    const known = parsed.get(keyOf(workspace));
    if (known?.mark === mark) return known;
    const files = (await listSources(workspace))
      .filter((file) => C_SOURCE.test(file))
      .map((file) => path.relative(workspace, file).replace(/\\/g, '/'));
    const found = { mark, total: files.length, ...describedIn(text, files) };
    parsed.set(keyOf(workspace), found);
    return found;
  };
  const generatedEntries = (kept: Kept): Described[] =>
    Object.entries(kept.items)
      .toSorted(([a], [b]) => a.localeCompare(b))
      // A folder that is told as one is named as such.
      .map(([id, { files, text }]) => ({ files: id.endsWith('/') ? [id] : files, text }));

  /** Moves what a person wrote out of the way instead of throwing it away. */
  const putAside = async (workspace: string): Promise<void> => {
    const state = await stateOf(workspace);
    if (state.source === 'edited')
      await fs.promises.copyFile(inside(workspace, OVERVIEW_FILE), inside(workspace, BACKUP_FILE));
  };

  const openPieces = ({ pieces, done }: Reading): ReadingPiece[] => pieces.filter(({ id }) => !done.has(id));

  const readingOf = (workspace: string, unit: string): { reading: Reading; piece: ReadingPiece } | null => {
    const reading = readings.get(keyOf(workspace));
    const piece = reading?.pieces.find(({ id }) => id === unit);
    return reading && piece ? { reading, piece } : null;
  };

  return {
    /** Finds out which files have to be read, all of them the first time. Nothing with a document of the user. */
    async begin(workspace: string, build: SnapshotBuild): Promise<void> {
      const key = keyOf(workspace);
      readings.delete(key);
      parsed.delete(key);
      const state = await stateOf(workspace);
      if (state.source === 'imported' || state.source === 'edited') return;
      const items = await codeItems(workspace, build);
      if (items.length === 0) return;
      const kept = state.source === 'generated' ? state.kept : fresh();
      const known = new Set(items.map(({ id }) => id));
      const gone = Object.keys(kept.items).filter((id) => !known.has(id));
      const before = Object.fromEntries(Object.entries(kept.items).map(([id, { text }]) => [id, text]));
      for (const id of gone) delete kept.items[id];
      const open = items.filter(({ id, mark }) => kept.items[id]?.mark !== mark);
      kept.total = countFiles(items);
      const sums = !kept.about || open.length > items.length * MUCH;
      const cut = open.length > 0 ? piecesOf(open, Math.max(1, chats())) : [];
      const isOne = sums && cut.length === 1 && open.length === items.length;
      const pieces: ReadingPiece[] = cut.map((part, index) => ({ id: `read-${index + 1}`, items: part, sums: isOne }));
      if (sums && !isOne) pieces.push({ id: ALL, items: [], sums: true });
      if (pieces.length === 0 && gone.length === 0) return;
      await save(workspace, kept);
      if (pieces.length > 0) readings.set(key, { items, pieces, done: new Set(), before });
    },
    isReading: (workspace: string): boolean => readings.has(keyOf(workspace)),
    /** The next files to be read, beside what others read; null when all are. */
    step(workspace: string, { taken, unit }: Picking): ReadingStep | 'wait' | null {
      const reading = readings.get(keyOf(workspace));
      if (!reading) return null;
      const open = openPieces(reading);
      if (open.length === 0) {
        readings.delete(keyOf(workspace));
        return null;
      }
      const free = open.filter(({ id }) => !taken.includes(id) && (id !== ALL || open.length === 1));
      const piece = free.find(({ id }) => id === unit) ?? free[0];
      if (!piece) return 'wait';
      return {
        unit: piece.id,
        title: mainFolder(piece.items.map(({ id }) => id)),
        position: reading.pieces.indexOf(piece) + 1,
        total: reading.pieces.length,
        left: piece.items.length,
        points: piece.items.map(({ id }) => id),
      };
    },
    /** What a chat reads; null for a unit there is none of. */
    async next(workspace: string, unit: string): Promise<string | null> {
      const found = readingOf(workspace, unit);
      if (!found || found.reading.done.has(unit)) return null;
      const { reading, piece } = found;
      const position = `${reading.pieces.indexOf(piece) + 1} of ${reading.pieces.length}`;
      const kept = (await load(workspace)) ?? fresh();
      return unit === ALL
        ? summingText(unit, position, language(), generatedEntries(kept))
        : readingText(piece, position, language(), reading.before);
    },
    /** Keeps what a chat found out; answers what is missing or wrong, empty when nothing is. */
    async submit(workspace: string, unit: string, data: unknown): Promise<string[]> {
      const found = readingOf(workspace, unit);
      if (!found) return [`there is no unit ${unit}`];
      const given = submitSchema.safeParse(data ?? {});
      if (!given.success)
        return given.error.issues.map((issue) => `${issue.path.join('.') || 'data'}: ${issue.message}`);
      const { reading, piece } = found;
      if (reading.done.has(unit)) return [];
      const kept = (await load(workspace)) ?? fresh();
      const problems: string[] = [];
      const byName = new Map(piece.items.flatMap((item) => [item.id, ...item.files].map((name) => [norm(name), item])));
      for (const { path: name, text } of given.data.files) {
        const item = byName.get(norm(name)) ?? byName.get(`${norm(name)}/`);
        const said = oneLine(text);
        if (!item) problems.push(`${name} is none of the files of ${unit}`);
        else if (said.length < 2) problems.push(`${name}: text is empty`);
        else if (said.length > TEXT_CHARS)
          problems.push(`${name}: one or two sentences, not ${said.length} characters`);
        else kept.items[item.id] = { files: item.files, text: said, mark: item.mark };
      }
      const missing = piece.items.filter(({ id, mark }) => kept.items[id]?.mark !== mark);
      if (missing.length > 0) problems.push(`Not told yet: ${missing.map(({ id }) => id).join(', ')}`);
      if (piece.sums) {
        if (given.data.about) kept.about = oneLine(given.data.about);
        const names = Object.keys(kept.items);
        for (const { path: name, text } of given.data.folders) {
          const folder = `${norm(name).replace(/\/$/, '')}/`;
          const known = names.find((file) => norm(file).startsWith(folder));
          if (known && text) kept.folders[known.slice(0, folder.length)] = oneLine(text).slice(0, TEXT_CHARS);
          else if (['./', '.'].includes(name) && text) kept.folders['./'] = oneLine(text).slice(0, TEXT_CHARS);
        }
        if (!kept.about) problems.push('about is missing');
      }
      await save(workspace, kept);
      if (missing.length === 0 && (!piece.sums || kept.about)) {
        reading.done.add(unit);
        return [];
      }
      return problems;
    },
    /** Goes on without a piece that never came: the document helps, but nothing depends on it. */
    skip(workspace: string, unit: string): void {
      readings.get(keyOf(workspace))?.done.add(unit);
    },
    /** Whether Woody keeps the document up to date. */
    isKept: async (workspace: string): Promise<boolean> => (await stateOf(workspace)).source === 'generated',
    async view(workspace: string): Promise<ManualOverview | null> {
      const state = await stateOf(workspace);
      if (state.source === 'none') return null;
      const file = inside(workspace, OVERVIEW_FILE);
      const stat = await fs.promises.stat(file).catch((): null => null);
      const base = { file, source: state.source, name: state.kept?.from ?? '', updated_at: stat?.mtimeMs ?? 0 };
      if (state.source === 'generated') {
        const { items, total } = state.kept;
        const wanted = readings.get(keyOf(workspace))?.pieces.flatMap((piece) => piece.items);
        const done = wanted?.filter(({ id, mark }) => items[id]?.mark === mark).length ?? 0;
        const reading = wanted ? { done, total: wanted.length } : null;
        return { ...base, described: countFiles(Object.values(items)), total, reading };
      }
      const { total, entries } = await ownWords(workspace, state.text);
      return { ...base, described: countFiles(entries), total, reading: null };
    },
    /** The document as it is, and what it says by file. */
    async text(workspace: string): Promise<ManualOverviewText> {
      const state = await stateOf(workspace);
      if (state.source === 'none') return { text: '', entries: [] };
      const entries =
        state.source === 'generated' ? generatedEntries(state.kept) : (await ownWords(workspace, state.text)).entries;
      return { text: state.text, entries };
    },
    /** What is known, for a chat that looks something up; null without a document. */
    async known(workspace: string): Promise<KnownCode | null> {
      const state = await stateOf(workspace);
      if (state.source === 'none' || !state.text) return null;
      if (state.source === 'generated')
        return { file: OVERVIEW_FILE, about: state.kept.about, entries: generatedEntries(state.kept) };
      const { about, entries } = await ownWords(workspace, state.text);
      return { file: OVERVIEW_FILE, about, entries };
    },
    /** Takes a document the user has; from then on it is theirs. */
    async import(workspace: string, source: string): Promise<void> {
      const bytes = await fs.promises.readFile(source).catch((): null => null);
      const text = bytes && bytes.length <= IMPORT_BYTES && !bytes.includes(0) ? decodeSource(bytes) : '';
      const plain = withoutPictures(text.replace(/^\uFEFF/, ''));
      if (!plain.trim()) throw new Error('manualRun.overviewUnreadable');
      await putAside(workspace);
      readings.delete(keyOf(workspace));
      await write(inside(workspace, OVERVIEW_FILE), plain);
      const kept: Kept = { ...fresh(), from: path.basename(source), written: markOf(plain) };
      await write(inside(workspace, KEPT_FILE), JSON.stringify(kept));
    },
    /** Gives the document up, so that the next manual begins with reading everything. */
    async forget(workspace: string): Promise<void> {
      await putAside(workspace);
      readings.delete(keyOf(workspace));
      await Promise.all(
        [OVERVIEW_FILE, KEPT_FILE].map((file) => fs.promises.rm(inside(workspace, file), { force: true }))
      );
    },
  };
}

export type CodeOverview = ReturnType<typeof createCodeOverview>;
