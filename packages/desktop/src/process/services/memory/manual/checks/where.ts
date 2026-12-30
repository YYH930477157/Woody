/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Where a piece of the check is to look. Every piece is a chat of its own that knows nothing of the
 * others, so it gets what is known: the notes about the module, what was cited for it before, and
 * the places the program found when it read the sources.
 */

import fs from 'fs';
import path from 'path';
import type { ModuleGuide } from '@/common/types/todo/docStandards';
import type { CodePlace, Evidence, ManualModule, ManualRun } from '../types';
import { matchGuides, sameName } from './guides';
import { isForeign } from './places';
import { itemsOf, rowsFor, tableOf, type CheckUnit } from './index';
import type { CodeSnapshot } from '../update/codeChanges';
import { filesText, purposeOf, type KnownCode } from './overview/texts';

/** A note about a module of the code, as module experts keep them. */
export type FeatureCard = { file: string; title: string };
export type WhereToLook = {
  /** What the document standards say about where things are in the code. */
  codeGuide: string;
  cards: FeatureCard[];
  /** The checklists of a module's chapter. */
  guidesOf: (module: ManualModule) => ModuleGuide[];
  /** The source files the build compiles; null when that is not known. */
  sources: readonly string[] | null;
  /** What every file is for; null when nobody has read the code through. */
  known: KnownCode | null;
};

const CARDS = '.woody/features';
const CARD_HEAD = 2000;
const CARDS_NAMED = 12;
const CITED_FILES = 12;
const CITED_LINES = 12;
const FOLDERS = 30;
const FILES_NAMED = 40;
/** Of all chapters together, and of each at least. */
const REST_PLACES = 60;
const REST_LEAST = 4;
const REST_FILES = 60;

/** The notes about modules in a project, with their titles. */
export async function featureCards(workspace: string): Promise<FeatureCard[]> {
  const dir = path.join(workspace, CARDS);
  const names = await fs.promises.readdir(dir).catch((): string[] => []);
  return Promise.all(
    names
      .filter((name) => name.toLowerCase().endsWith('.md'))
      .toSorted()
      .map(async (name) => {
        const text = await fs.promises.readFile(path.join(dir, name), 'utf8').catch(() => '');
        const title = /^#\s+(.+)$/m.exec(text.slice(0, CARD_HEAD))?.[1].trim() ?? '';
        return { file: `${CARDS}/${name}`, title };
      })
  );
}

/** The folders of a project with how many sources they have, those deep down with the ones above them. */
export function layoutOf({ files, sources }: CodeSnapshot, taken: ReadonlySet<string> | null): string[] {
  const all = Object.keys(files);
  const byFolder = (depth: number): Map<string, string[]> => {
    const folders = new Map<string, string[]>();
    for (const file of all) {
      const folder = file.split('/').slice(0, -1).slice(0, depth).join('/') || '.';
      folders.set(folder, [...(folders.get(folder) ?? []), file]);
    }
    return folders;
  };
  const folders = [4, 3, 2].map(byFolder).find(({ size }) => size <= FOLDERS) ?? byFolder(1);
  const shown = [...folders]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([folder, inside]) => {
      const built = taken ? inside.filter((file) => taken.has(file)).length : inside.length;
      return `${folder} ${inside.length}${built === inside.length ? '' : ` (${built || 'none'} in the build)`}`;
    });
  return [
    `Folders with how many sources and headers they have: ${shown.slice(0, FOLDERS).join(', ')}${shown.length > FOLDERS ? ' …' : ''}.`,
    ...(sources && sources.length > 0 && sources.length <= FILES_NAMED
      ? [`The build compiles ${sources.join(', ')}.`]
      : []),
  ];
}

const idOf = ({ file }: FeatureCard): string =>
  path.posix.basename(file, path.posix.extname(file)).replace(/[-_]/g, ' ');
/** The notes that are about a module, by the words of its checklists or by its name. */
const cardsFor = (module: ManualModule, { cards, guidesOf }: WhereToLook): FeatureCard[] => {
  const guides = guidesOf(module);
  const names = [module.name, ...module.from];
  return cards.filter(
    (card) =>
      matchGuides(guides, card.title, [idOf(card)]).length > 0 ||
      names.some((name) => sameName(name, card.title) || sameName(name, idOf(card)))
  );
};

/** What was cited for a module until now. */
function citedFor(run: ManualRun, module: ManualModule): Evidence[] {
  const refs = [
    ...itemsOf(run, module).map(({ ref }) => ref),
    ...module.tables.flatMap((id) => {
      const table = tableOf(run, id);
      return table ? rowsFor(run, table).map(({ ref }) => ref) : [];
    }),
  ];
  return [
    ...refs.flatMap((ref) => run.results[ref]?.evidence ?? []),
    ...(run.guides?.[module.chapter]?.questions ?? []).flatMap(({ id }) =>
      (run.answers?.[id] ?? []).flatMap(({ evidence }) => evidence)
    ),
    ...run.extras.filter((extra) => extra.module === module.name).flatMap(({ evidence }) => evidence),
  ];
}

function grouped<T extends { file: string }>(entries: readonly T[]): [string, T[]][] {
  const files = new Map<string, T[]>();
  for (const entry of entries) files.set(entry.file, [...(files.get(entry.file) ?? []), entry]);
  return [...files];
}
const citedText = (evidence: readonly Evidence[]): string[] =>
  grouped(evidence)
    .toSorted(([, a], [, b]) => b.length - a.length)
    .slice(0, CITED_FILES)
    .map(([file, entries]) => {
      const lines = [...new Set(entries.map(({ line }) => line))].slice(0, CITED_LINES).toSorted((a, b) => a - b);
      return `${file}: ${lines.join(', ')}`;
    });
const placesText = (places: readonly CodePlace[]): string[] =>
  grouped(places).map(
    ([file, entries]) =>
      `${file}: ${entries
        .map(
          ({ start, end, kind, name, value }) =>
            `${name || kind}${value ? ` = ${value}` : ''} ${end > start ? `${start}-${end}` : start}`
        )
        .join('; ')}`
  );

const TURNS =
  'Read what you need in few turns: ask for several files or ranges at once. Do not list folders or files, that is done above, and do not call doc_standard for this unit.';

/** For a piece about one module. */
export function whereText(run: ManualRun, { module }: CheckUnit, where: WhereToLook): string[] {
  const cards = cardsFor(module, where);
  const cited = citedText(citedFor(run, module));
  const places = placesText(run.places?.[module.chapter] ?? []);
  const absent = run.absent?.[module.chapter] ?? [];
  const guides = where.guidesOf(module);
  const names = [module.name, ...module.from].map((name) => name.trim().toLowerCase()).filter(Boolean);
  const isAbout = (text: string): boolean =>
    matchGuides(guides, text, []).length > 0 || names.some((name) => text.toLowerCase().includes(name));
  const likely = [...new Set((run.places?.[module.chapter] ?? []).map(({ file }) => file))];
  return [
    '',
    'Where to look:',
    ...(run.layout ?? []),
    ...(where.codeGuide.trim() ? [`What the user says about the code: ${where.codeGuide.trim()}`] : []),
    ...filesText(where.known, isAbout, likely),
    ...(cards.length
      ? [
          `Notes about this module, to be read first: ${cards.map(({ file }) => file).join(', ')}. They tell where things are, but may be out of date: evidence is always the code itself.`,
        ]
      : where.cards.length
        ? [
            `Notes about other modules, should one touch this: ${where.cards
              .slice(0, CARDS_NAMED)
              .map(({ file, title }) => (title ? `${file} (${title})` : file))
              .join(', ')}.`,
          ]
        : []),
    ...(cited.length ? ['Lines that were cited for this module before:', ...cited] : []),
    ...(places.length
      ? [
          'Functions, tables and settings whose names or comments speak of it, by file with their lines, the likeliest first. A program picked them: some have nothing to do with it, and something may be missing.',
          ...places,
          'Begin with these, and search for what they leave open.',
        ]
      : []),
    ...(absent.length
      ? [
          `No source of the build has any of these, not even as a part of a name or in a comment: ${absent.join(', ')}. Do not search for them again; in searched they count.`,
        ]
      : []),
    TURNS,
  ];
}

/** For the piece that asks, once for all chapters, what else there is: what nobody has cited yet. */
export function restPlacesText(run: ManualRun, { rest }: CheckUnit, where: WhereToLook): string[] {
  const modules = run.plan.modules.filter(({ chapter }) => rest.includes(chapter));
  const cited = run.plan.modules.flatMap((module) => citedFor(run, module));
  const isCited = ({ file, start, end }: CodePlace): boolean =>
    cited.some((entry) => entry.file === file && entry.line >= start && entry.line <= end);
  const most = Math.max(REST_LEAST, Math.floor(REST_PLACES / Math.max(1, modules.length)));
  const named = new Set<string>();
  const places = modules.flatMap(({ name, chapter }) => {
    const left = (run.places?.[chapter] ?? [])
      .filter((place) => !isForeign(place.file) && !isCited(place) && !named.has(`${place.file}:${place.start}`))
      .slice(0, most);
    for (const { file, start } of left) named.add(`${file}:${start}`);
    return left.length ? [`${name}:`, ...placesText(left).map((line) => `  ${line}`)] : [];
  });
  const known = new Set([...cited, ...Object.values(run.places ?? {}).flat()].map(({ file }) => file.toLowerCase()));
  const files = (where.sources ?? []).filter((file) => !known.has(file.toLowerCase()) && !isForeign(file));
  const purpose = purposeOf(where.known);
  return [
    ...(run.layout ? ['', ...run.layout] : []),
    ...(where.codeGuide.trim() ? ['', `What the user says about the code: ${where.codeGuide.trim()}`] : []),
    ...(places.length
      ? [
          '',
          'What speaks of a chapter by its name or comments and no answer cites, by file with its lines. A program picked it: much of it only serves what is told already.',
          ...places,
        ]
      : []),
    ...(files.length
      ? [
          '',
          `Source files of the build that nothing above and no answer is from: ${files
            .slice(0, REST_FILES)
            .map((file) => (purpose(file) ? `${file} (${purpose(file)})` : file))
            .join(', ')}${files.length > REST_FILES ? ` and ${files.length - REST_FILES} more` : ''}`,
        ]
      : []),
    '',
    TURNS,
  ];
}
