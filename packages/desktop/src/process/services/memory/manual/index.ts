/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Writing a user manual in pieces: an agent asks for the next piece of work, does it and hands it
 * in; this service cuts the work, checks what comes back and keeps it in the project's
 * `.woody/manual`, so a new session goes on where the last one stopped. The order is: survey and
 * start, check the list against the code, let the user decide once, write the chapters, build.
 */

import { createHash } from 'crypto';
import dayjs from 'dayjs';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import type { DocFormat } from '@/common/types/todo/docFormat';
import type { BuiltinLanguage, ChapterLabel, ModuleGuideView } from '@/common/types/todo/docStandards';
import {
  isDateBlank,
  typesAlone,
  type ManualBuilds,
  type ManualChanges,
  type ManualDecisions,
  type ManualDetail,
  type ManualListInfo,
  type ManualOverview,
  type ManualOverviewText,
  type ManualQuestions,
  type ManualView,
} from '@/common/types/todo/manualRun';
import { acceptCheck, checkUnits, type CheckUnit } from './checks';
import { acceptAnswers, openQuestions } from './checks/answers';
import type { CompiledLines } from './checks/evidence';
import { areaNames, chaptersWithoutBeyond, matchGuides, planGuides, sameName } from './checks/guides';
import { createCodeOverview } from './checks/overview';
import { softwareText } from './checks/overview/texts';
import { chatOf, pickUnit, type Picking } from './checks/pick';
import { createPlaceFinder, topicsOf } from './checks/places';
import { rowsForNone, typesOfPlan } from './checks/variants';
import { featureCards, layoutOf, type WhereToLook } from './checks/where';
import {
  chaptersToDecide,
  differenceMap,
  differenceMarks,
  emptyModules,
  readConfirmation,
  refsOf,
  writeConfirmation,
  type Translate,
  worthALook,
  writtenModules,
} from './confirmation';
import { checkManual, coverLeft, leftFromTemplate } from './office/finalCheck';
import { readRequirementList } from './list';
import { chapterSources } from './office/sources';
import { builtinHeadings } from './office/builtin';
import { chapterText, coverTexts, hollowChapters, openWord, type Chapter, type WordFile } from './office/template';
import { writeTrace } from './office/trace';
import { buildWord, type Built } from './office/word';
import {
  chapterLabel,
  checkText,
  codeSurveyText,
  factsText,
  isAmong,
  namelessOf,
  notCovered,
  onlyChapters,
  placeText,
  problemsText,
  otherChapters,
  reviewText,
  surveyText,
  typesFor,
  wordsSoFar,
  writeText,
} from './texts';
import {
  blanksIn,
  isBlank,
  inNewNames,
  isFromCode,
  NO_LIST,
  withoutNulls,
  VERDICTS,
  type ChapterText,
  type GuideAnswer,
  type ManualModule,
  type ManualPlan,
  type ManualRun,
} from './types';
import { compareCode, takeSnapshot, type CodeSnapshot, type IsOff, type SnapshotBuild } from './update/codeChanges';
import { takenInBy } from './update/headers';
import { countRecheck, inChapters, outlineOf, rebase, restoreDecisions, type UpdateInput } from './update/rebase';
import { detailOf, pointsIn } from './workbench/detail';
import { listInfoOf, questionsOf, viewOf } from './workbench/view';
import { changedSince, factsBy, owedRefs, prepareChapter, readChapter, submissionProblems } from './writing';

export type ManualDependencies = {
  /** The template of the user manual: the company's from the document standards, or the built-in one. */
  template: (language?: BuiltinLanguage) => string | null | Promise<string | null>;
  /** Which of its chapters are written or filled in by hand; without any, the agent chooses. */
  chapters?: (language?: BuiltinLanguage) => ChapterLabel[];
  /** The language of the built-in template for a manual that names none; undefined with a template of the user. */
  language?: () => BuiltinLanguage | undefined;
  /** What the user asks of every manual, in their words. */
  rules?: () => string;
  /** What chapters about display, load profile and so on have to tell. */
  guides?: () => ModuleGuideView[];
  /** What is asked beyond them when there is no requirement list: of a chapter without any, else once for all. */
  beyond?: () => string;
  /** What the document standards say about where things are in the code. */
  codeGuide?: () => string;
  /** How many chats check a new manual at the same time; its pieces are cut for one without it. */
  chats?: () => number;
  /** What the user speaks, for questions to them in a manual of another language. */
  spoken?: () => BuiltinLanguage;
  /** Fonts, headings and tables as ticked in the document standards. */
  format?: () => DocFormat | undefined;
  /** The name of the chosen build, of the configured one when none is chosen, or null without one. */
  build: (workspace: string, chosen?: string) => Promise<string | null>;
  /** Keil and IAR targets of the project, by the names they are chosen by. */
  builds?: (workspace: string) => Promise<string[]>;
  /** What the command lines of the build define. */
  inputs?: (workspace: string, chosen?: string) => Promise<SnapshotBuild['inputs']>;
  compiled: (workspace: string, chosen?: string) => CompiledLines;
  t: Translate;
  now?: () => number;
};

export type ManualRequest = {
  /** `write` asks Woody to hand out all of the work; see workbench/handOver. */
  op: 'write' | 'survey' | 'start' | 'next' | 'submit' | 'decide' | 'update' | 'status';
  list?: string;
  sheet?: string;
  unit?: string;
  data?: unknown;
  /** decide: the workbook the user filled in. */
  file?: string;
  /** decide: the user wants to see a draft before deciding. */
  /** start: give up the unfinished manual of this project. */
  restart?: boolean;
};

export type Reply = { text: string; error?: boolean };

/** What the user chose in the workbench; the agent's plan only adds the modules. */
export type ManualOrder = {
  /** Empty to write it from the code alone. */
  list: string;
  sheet?: string;
  types: string[];
  /** Only these modules of the list, or checklists without one; all of them when left out. */
  modules?: string[];
  output: string;
  review: boolean;
  /** A Keil or IAR target; the configured build when left out. */
  build?: string;
  /** Of the built-in template; that of the document standards when left out. */
  language?: BuiltinLanguage;
  /** Gives up the manual in work. */
  restart?: boolean;
  /** What the user asked for this one manual, in their words. */
  wishes?: string;
};

/** The next piece of work; `group` is what one conversation can do in a row. */
export type ManualStep =
  /** `wait`: what is left to check builds on the pieces others are working on. */
  | { kind: 'plan' | 'decide' | 'build' | 'wait' }
  | {
      kind: 'read' | 'place' | 'check' | 'write' | 'review';
      unit: string;
      group: string;
      title: string;
      position: number;
      total: number;
      /** Entries of a check that have no result yet; 0 for a chapter. */
      left: number;
      /** The chapter it is for, and what a check looks for there, or the files that are read through. */
      part: string;
      points: string[];
    };

const KEY = 'team.workbench.docs.manualRun';
/** Longer texts for the writer go in a file beside the run. */
const INLINE_CHARS = { facts: 14_000, template: 7_000, rules: 6_000 };
/** Cover texts named in one message. */
const COVER_NAMED = 8;

const coverSchema = z.array(
  z.object({
    from: z.string().trim().min(2).max(200),
    to: z.string().max(200),
    everywhere: z.boolean().optional(),
  })
);
const moduleSchema = z.object({
  name: z.string().trim().min(1).max(100),
  from: z.array(z.string().trim().min(1)).default([]),
  tables: z.array(z.string().trim().min(1)).default([]),
  chapter: z.string().trim().min(1).max(20),
});
const leavesOut = {
  not_covered: z
    .array(
      z
        .object({
          from: z.array(z.string().trim().min(1)).default([]),
          tables: z.array(z.string().trim().min(1)).default([]),
          why: z.string().trim().min(3).max(500),
        })
        .refine(({ from, tables }) => from.length + tables.length > 0, 'give from or tables')
    )
    .default([]),
  no_entries: z
    .array(z.object({ chapter: z.string().trim().min(1).max(20), why: z.string().trim().min(3).max(500) }))
    .default([]),
};
const planSchema = z.object({
  types: z.array(z.string().trim().min(1)).default([]),
  output: z.string().trim().min(1).max(1024),
  modules: z.array(moduleSchema).min(1).max(40),
  only: z.array(z.string().trim().min(1)).max(200).optional(),
  cover: coverSchema.default([]),
  build: z.string().trim().min(1).max(1024).optional(),
  wishes: z.string().trim().max(4000).optional(),
  ...leavesOut,
});
/** What an update adds to the plan: more for a module there is, or a module of its own. */
const placeSchema = z.object({
  modules: z
    .array(moduleSchema.extend({ chapter: z.string().trim().min(1).max(20).optional() }))
    .max(40)
    .default([]),
  ...leavesOut,
});
const updateSchema = z.object({
  output: z.string().trim().min(1).max(1024).optional(),
  cover: coverSchema.optional(),
  build: z.string().trim().min(1).max(1024).optional(),
  /** For a manual of only some modules: those to write as well, or all that are left. */
  add: z.union([z.literal('all'), z.array(z.string().trim().min(1)).max(200)]).optional(),
  wishes: z.string().trim().max(4000).optional(),
});

const reviewSchema = z.object({
  problems: z
    .array(
      z
        .object({
          quote: z.string().trim().max(1000).optional(),
          missing: z.string().trim().max(1000).optional(),
          why: z.string().trim().min(3).max(1000),
        })
        .refine(({ quote, missing }) => Boolean(quote) !== Boolean(missing), 'give quote or missing')
    )
    .max(30),
});

/** The end of an answer to an agent that works on its own. */
export const CALL_NEXT = 'Call next.';

const squeezed = (text: string): string => text.replace(/\s+/g, ' ').trim();
const inside = (chapter: Chapter, other: Chapter): boolean => other.start <= chapter.start && other.end >= chapter.end;

class Refusal extends Error {}
const refuse = (text: string): never => {
  throw new Refusal(text);
};

const exists = (file: string): Promise<boolean> =>
  fs.promises.stat(file).then(
    () => true,
    () => false
  );

const isWordPath = (file: string): boolean => path.isAbsolute(file) && /\.docx$/i.test(file);
const reviewUnit = (writeUnit: string): string => writeUnit.replace('write-', 'review-');

/** `C:\out\a.docx` with a suffix before the extension, and with another extension. */
const beside = (file: string, suffix: string, extension = path.extname(file)): string =>
  path.join(path.dirname(file), `${path.basename(file, path.extname(file))}${suffix}${extension}`);

export function createManualService(deps: ManualDependencies) {
  const { t, now = Date.now } = deps;
  const queues = new Map<string, Promise<unknown>>();
  const orders = new Map<string, ManualOrder>();
  /** Projects where Woody hands out the pieces, so an agent ends its turn after each. */
  const driven = new Set<string>();
  /** Projects whose code is to be read through before the work begins. */
  const unread = new Set<string>();
  const overview = createCodeOverview({
    language: () => deps.spoken?.() ?? 'en',
    words: () => ({
      title: t(`${KEY}.overview.title`),
      origin: t(`${KEY}.overview.origin`),
      folder: (count) => t(`${KEY}.overview.folder`, { count }),
      separator: t(`${KEY}.overview.separator`),
    }),
    chats: () => deps.chats?.() ?? 1,
  });

  const keyOf = (workspace: string): string => path.resolve(workspace).toLowerCase();
  const goOn = (workspace: string): string =>
    driven.has(keyOf(workspace))
      ? 'End your turn here with the one word "done", nobody reads a summary: Woody hands out the next piece.'
      : CALL_NEXT;

  /** What the user chose holds for the agent Woody gave the plan to, not for one they talk to themselves. */
  const orderOf = (workspace: string): ManualOrder | undefined =>
    driven.has(keyOf(workspace)) ? orders.get(keyOf(workspace)) : undefined;

  const folderOf = (workspace: string) => path.join(workspace, '.woody', 'manual');
  const runFile = (workspace: string) => path.join(folderOf(workspace), 'run.json');

  const load = async (workspace: string): Promise<ManualRun | null> => {
    const text = await fs.promises.readFile(runFile(workspace), 'utf8').catch((): null => null);
    if (text === null) return null;
    const run = JSON.parse(text) as ManualRun;
    if (run.version !== 1) return null;
    const { language } = run.plan;
    return language ? inChapters(run, builtinHeadings(language)) : run;
  };
  const save = async (workspace: string, run: ManualRun): Promise<void> => {
    const file = runFile(workspace);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(`${file}.tmp`, JSON.stringify(run), 'utf8');
    await fs.promises.rename(`${file}.tmp`, file);
  };
  const current = async (workspace: string): Promise<ManualRun> =>
    (await load(workspace)) ??
    refuse('No manual is started in this project. Call survey first, with list when there is a requirement list.');

  /** `run`: the manual it is opened for, whose chapters have to be where they were. */
  const openTemplate = async (run?: ManualRun, language = run?.plan.language): Promise<WordFile> => {
    const file = await deps.template(language);
    if (!file) {
      return refuse(
        'There is no template for the user manual. Ask the user to choose one in Settings > Document standards.'
      );
    }
    const word = await openWord(file);
    if (run?.outline) {
      const now = outlineOf(word.chapters);
      const used = [...run.plan.modules.map(({ chapter }) => chapter), ...Object.keys(run.chapters)];
      const placeOfId = (id: string) => Number(id.slice(1)) - 1;
      // A chapter is known by its place, so in another template it would be some other one.
      if (used.some((id) => run.outline![placeOfId(id)] !== now[placeOfId(id)]))
        throw new Error('manualRun.otherTemplate');
    }
    return word;
  };
  const chapterOf = (word: WordFile, module: ManualModule): Chapter =>
    word.chapters.find((chapter) => chapter.id === module.chapter) ??
    refuse(`The template has no chapter ${module.chapter} any more. Start again with restart.`);

  const stampOf = (file: string): Promise<string | null> =>
    fs.promises.stat(file).then(
      (stat) => `${stat.size}:${stat.mtimeMs}`,
      (): null => null
    );
  /** A free name, or a file this run wrote that nobody has changed since. */
  const outputPath = async (run: ManualRun, wanted: string): Promise<string> => {
    for (let n = 1; ; n++) {
      const file = n === 1 ? wanted : beside(wanted, `-${n}`);
      // oxlint-disable-next-line no-await-in-loop -- stops at the first free name
      const stamp = await stampOf(file);
      if (stamp === null || run.outputs[file] === stamp) return file;
    }
  };
  /** Writes a file for the user; one that is open in Word or Excel gets the next free name. */
  const writeOutput = async (run: ManualRun, wanted: string, write: (file: string) => Promise<void>) => {
    await fs.promises.mkdir(path.dirname(wanted), { recursive: true });
    let file = await outputPath(run, wanted);
    try {
      await write(file);
    } catch (error) {
      if (!['EBUSY', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      delete run.outputs[file];
      file = await outputPath(run, wanted);
      await write(file);
    }
    run.outputs[file] = (await stampOf(file)) ?? '';
    return file;
  };

  const readList = async (file: string, sheet?: string) =>
    file ? readRequirementList(file, sheet) : { ...NO_LIST, candidates: [] as string[] };
  /** The checklists that ask something. */
  const checklists = (): ModuleGuideView[] => (deps.guides?.() ?? []).filter(({ text }) => text.trim());
  /** Without a list, what a chapter is asked beyond its checklists. */
  const beyondFor = (plan: Pick<ManualPlan, 'list'>): string | undefined =>
    isFromCode(plan) ? (deps.beyond?.() ?? '') : undefined;

  /** The chapters whose checklists do not ask what else there is: that is the last piece of the check. */
  const restFor = (plan: Pick<ManualPlan, 'list'>, guides: ManualRun['guides'] = {}): string[] =>
    beyondFor(plan) ? chaptersWithoutBeyond(guides) : [];
  /** The checklists a module's chapter goes by. */
  const guidesOf = ({ guides = {} }: ManualRun) => {
    const all = checklists();
    return (module: ManualModule): ModuleGuideView[] => {
      const from = new Set(guides[module.chapter]?.from.map((entry) => entry.split(':')[0]));
      return all.filter(({ id }) => from.has(id));
    };
  };
  /** The marks of the code; on the way the run learns where the code of each chapter probably is. */
  const readCode = async (workspace: string, run: ManualRun, build: SnapshotBuild): Promise<CodeSnapshot> => {
    const finder = createPlaceFinder(topicsOf(run.plan.modules, guidesOf(run)));
    const code = await takeSnapshot(workspace, build, finder.visit);
    const taken = takenInBy(code);
    run.places = finder.places(taken);
    run.absent = finder.absent(taken);
    run.layout = layoutOf(code, taken);
    return code;
  };
  /** Where a piece of the check is to look. */
  const whereFor = async (workspace: string, run: ManualRun, unit: CheckUnit): Promise<WhereToLook> => {
    // An update has other lines, and a manual from an earlier version none.
    if (!run.places && !unit.places.length && !unit.extras.length) {
      const inputs = (await deps.inputs?.(workspace, run.plan.build)) ?? null;
      await readCode(workspace, run, { label: null, inputs });
      await save(workspace, run);
    }
    const [cards, code, known] = await Promise.all([
      featureCards(workspace),
      unit.module.chapter ? null : readSnapshot(workspace, run),
      overview.known(workspace),
    ]);
    const sources = code?.sources ?? null;
    return { codeGuide: deps.codeGuide?.() ?? '', cards, guidesOf: guidesOf(run), sources, known };
  };

  const survey = async (workspace: string, request: ManualRequest): Promise<Reply> => {
    const order = orderOf(workspace);
    const given = order?.list ?? request.list ?? '';
    const [list, word, build, builds, known] = await Promise.all([
      readList(given && path.resolve(workspace, given), order ? order.sheet : request.sheet),
      openTemplate(undefined, order?.language),
      deps.build(workspace, order?.build),
      deps.builds?.(workspace) ?? [],
      overview.known(workspace),
    ]);
    const software = softwareText(known).join('\n');
    const run = order ? null : await load(workspace);
    const note = order
      ? `${software}\n\nThe manual is for all types of the product together${order.types.length ? ` (${order.types.join(', ')})` : ''}, and the user already chose the output file (${path.basename(order.output)}): leave types and output out of data and do not ask.`
      : run
        ? `\n\nThis project already has a manual in work (${run.plan.output}): call next to go on with it, update to bring it to a new list or new code, or start with restart: true to give it up.`
        : '';
    const sources = chapterSources(word.chapters, deps.chapters?.(order?.language) ?? []);
    if (given) return { text: surveyText(list, word, build, sources, builds, order?.modules) + note };
    const { wanted } = markedChapters(word, order?.language);
    const places = wanted.length > 0 ? wanted : word.chapters.filter(({ level }) => level === 1);
    const guides = checklists().map((guide) => {
      const chapter = places.find(({ title }) => matchGuides([guide], title, []).length > 0);
      return { name: guide.name, ...(chapter ? { chapter } : {}) };
    });
    return { text: codeSurveyText(guides, word, build, sources, builds, order?.modules) + note };
  };

  /** The main chapters the document standards mark: those to write, and those a person fills in. */
  const markedChapters = (word: WordFile, language?: BuiltinLanguage) => {
    const sources = chapterSources(word.chapters, deps.chapters?.(language) ?? []);
    const top = (source: string) =>
      word.chapters.filter((_, index) => sources[index].source === source && !sources[index].inherited);
    return { wanted: top('generated'), byHand: top('by_hand') };
  };

  /** A plan without a list, with the checklists by what they are called now. */
  const withGuideNames = <T extends Pick<ManualPlan, 'list' | 'modules' | 'only' | 'not_covered'>>(plan: T): T => {
    if (!isFromCode(plan)) return plan;
    const guides = checklists();
    const named = (names: readonly string[]) => areaNames(guides, names);
    return {
      ...plan,
      modules: plan.modules.map((module) => ({ ...module, from: named(module.from) })),
      ...(plan.only ? { only: named(plan.only) } : {}),
      ...(plan.not_covered
        ? { not_covered: plan.not_covered.map((entry) => ({ ...entry, from: named(entry.from) })) }
        : {}),
    };
  };

  /**
   * Modules of the list with something to say, and detail tables, that no module of the plan takes.
   * Without a list these are the checklists, or what the user asked for.
   */
  const uncovered = (plan: ManualPlan, list: ManualRun['list']) => {
    const taken = new Set(
      [...plan.modules, ...(plan.not_covered ?? [])].flatMap(({ from }) => from.map((name) => name.toLowerCase()))
    );
    const modules = new Map<string, number>();
    if (isFromCode(plan)) {
      const names = plan.only ?? checklists().map(({ name }) => name);
      for (const name of names) if (!taken.has(name.toLowerCase())) modules.set(name, 0);
      return { modules, tables: [] };
    }
    for (const { module, supported, struck } of list.items) {
      const name = module.trim();
      if (plan.only && !isAmong(plan.only, name)) continue;
      if (name && supported !== false && !struck && !taken.has(name.toLowerCase()))
        modules.set(name, (modules.get(name) ?? 0) + 1);
    }
    const placed = new Set([...plan.modules, ...(plan.not_covered ?? [])].flatMap(({ tables }) => tables ?? []));
    return { modules, tables: list.tables.filter(({ id }) => !placed.has(id)) };
  };

  /** What a plan has no place for yet: parts of the list, and chapters that are to be written. */
  const withoutPlace = (plan: ManualPlan, list: ManualRun['list'], word: WordFile): string[] => {
    const { modules, tables } = uncovered(plan, list);
    const none = new Set(plan.no_entries?.map((entry) => entry.chapter));
    return [
      ...[...modules].map(([name, count]) =>
        isFromCode(plan)
          ? `"${name}" is in no module: add it to from of one${plan.only ? '' : ', or name it in not_covered with the reason'}`
          : `the list's module "${name}" (${count} entries) is in no module: add it to from of one, or name it in not_covered with the reason`
      ),
      ...tables.map(
        ({ id, title }) =>
          `the detail table ${id} "${title}" is in no module: add it to tables of one, or name it in tables of not_covered with the reason`
      ),
      ...(plan.only ? [] : markedChapters(word, plan.language).wanted)
        .filter(({ id }) => !none.has(id) && !plan.modules.some(({ chapter }) => chapter === id))
        .map(
          (chapter) =>
            `${chapter.id} ${chapterLabel(chapter)} is to be written: give it a module, or put it in no_entries`
        ),
    ];
  };

  /** What does not fit in a plan. An update only looks at the modules it was given. */
  const planProblems = (plan: ManualPlan, list: ManualRun['list'], word: WordFile, given = plan.modules): string[] => {
    const { not_covered = [], no_entries = [], only } = plan;
    const fromCode = isFromCode(plan);
    const names = fromCode
      ? [...checklists().map(({ name }) => name), ...(only ?? [])]
      : list.items.map((item) => item.module.trim());
    const known = new Set(names.map((name) => name.toLowerCase()));
    const strange = (name: string) =>
      fromCode ? `"${name}" is not among the names that survey shows` : `the list has no module "${name}"`;
    const chapterFor = ({ chapter }: ManualModule) => word.chapters.find(({ id }) => id === chapter);
    const { wanted, byHand } = markedChapters(word, plan.language);
    const toWrite = wanted.map((chapter) => `${chapter.id} ${chapterLabel(chapter)}`).join(', ');
    const noModule = (from: readonly string[]) => from.filter((name) => !known.has(name.toLowerCase()));
    const noTable = (tables: readonly string[]) => tables.filter((id) => !list.tables.some((table) => table.id === id));
    return [
      ...noModule(only ?? []).map((name) => `only: ${strange(name)}`),
      ...given.flatMap(({ name, from }) =>
        from
          .filter((entry) => only && !isAmong(only, entry))
          .map((entry) => `${name}: the user only wants ${only!.join(', ')} now; take "${entry}" out`)
      ),
      ...given.flatMap((module) => [
        ...noModule(module.from).map((name) => `${module.name}: ${strange(name)}`),
        ...noTable(module.tables).map((id) => `${module.name}: no detail table ${id}`),
        ...(module.from.length + module.tables.length
          ? []
          : [`${module.name}: give from${fromCode ? '' : ' or tables'}`]),
        ...(chapterFor(module) ? [] : [`${module.name}: the template has no chapter ${module.chapter}`]),
      ]),
      ...given.flatMap((module) => {
        const chapter = chapterFor(module);
        const holds = plan.modules.some((entry) => {
          const other = entry === module ? undefined : chapterFor(entry);
          return chapter && other && (inside(other, chapter) || inside(chapter, other));
        });
        return holds ? [`${module.name}: its chapter holds the chapter of another module; put them in one module`] : [];
      }),
      ...(new Set(plan.modules.map((module) => module.name.toLowerCase())).size === plan.modules.length
        ? []
        : ['modules: every module needs its own name']),
      ...not_covered.flatMap(({ from, tables = [] }) => [
        ...noModule(from).map((name) => `not_covered: ${strange(name)}`),
        ...noTable(tables).map((id) => `not_covered: no detail table ${id}`),
      ]),
      ...no_entries
        .filter(({ chapter }) => !word.chapters.some((entry) => entry.id === chapter))
        .map(({ chapter }) => `no_entries: the template has no chapter ${chapter}`),
      ...given.flatMap((module) => {
        const chapter = chapterFor(module);
        if (!chapter) return [];
        const filled = byHand.find((entry) => inside(chapter, entry) || inside(entry, chapter));
        if (filled)
          return [`${module.name}: a person fills in ${filled.id} ${chapterLabel(filled)}; take another chapter`];
        return wanted.length && !wanted.includes(chapter)
          ? [
              `${module.name}: the document standards do not mark ${chapter.id} ${chapterLabel(chapter)} to be written; take one of ${toWrite}`,
            ]
          : [];
      }),
      ...withoutPlace(plan, list, word),
    ];
  };

  const codeFile = (workspace: string, run: ManualRun): string | null =>
    run.code ? path.join(folderOf(workspace), run.code) : null;
  /** The marks of the code the answers were given for; null when they are not known. */
  const readSnapshot = async (workspace: string, run: ManualRun): Promise<CodeSnapshot | null> => {
    const file = codeFile(workspace, run);
    const text = file && (await fs.promises.readFile(file, 'utf8').catch((): null => null));
    if (!text) return null;
    try {
      const snapshot = JSON.parse(text) as CodeSnapshot;
      return snapshot.version === 1 ? snapshot : null;
    } catch {
      return null;
    }
  };
  /** Saves a run with the marks of its code; those of the run before are of no more use. */
  const saveWithCode = async (workspace: string, run: ManualRun, code: CodeSnapshot, before: ManualRun | null) => {
    run.code = `code-${run.update?.at ?? run.created_at}.json`;
    await fs.promises.mkdir(folderOf(workspace), { recursive: true });
    await fs.promises.writeFile(codeFile(workspace, run)!, JSON.stringify(code), 'utf8');
    if (before) {
      const archive = path.join(folderOf(workspace), `run-${before.update?.at ?? before.created_at}.json`);
      await fs.promises.copyFile(runFile(workspace), archive);
    }
    await save(workspace, run);
    const old = before && before.code !== run.code ? codeFile(workspace, before) : null;
    if (old) await fs.promises.rm(old, { force: true });
  };

  const start = async (workspace: string, given: ManualRequest): Promise<Reply> => {
    const order = orderOf(workspace);
    const request: ManualRequest = order
      ? {
          ...given,
          list: order.list,
          sheet: order.sheet,
          restart: order.restart,
          data: {
            ...(given.data as object | undefined),
            types: order.types,
            only: order.modules,
            output: order.output,
            build: order.build,
            wishes: order.wishes,
          },
        }
      : given;
    const before = await load(workspace);
    if (before && !request.restart) {
      return refuse(
        `A manual is already in work (${before.plan.output}). Call next to go on with it, or update to bring it to a new list or new code. Only when the user wants to give it up: start with restart: true.`
      );
    }
    const parsed = planSchema.safeParse(request.data);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'data'}: ${issue.message}`);
      return refuse(`The plan is not complete:\n${problemsText(issues)}`);
    }
    const { output, modules, cover, build, wishes } = parsed.data;
    const only = parsed.data.only?.length ? parsed.data.only : undefined;
    // What the user did not ask for is left out without a word.
    const not_covered = parsed.data.not_covered
      .map((entry) => ({ ...entry, from: entry.from.filter((name) => !only || isAmong(only, name)) }))
      .filter(({ from, tables }) => from.length + tables.length > 0);
    const no_entries = only ? [] : parsed.data.no_entries;
    const plan = withGuideNames({
      list: request.list ? path.resolve(workspace, request.list) : '',
      ...(request.list && request.sheet ? { sheet: request.sheet } : {}),
      types: [],
      shared: true,
      modules,
      ...(only ? { only } : {}),
      output,
      cover,
      not_covered,
      no_entries,
      ...(build ? { build } : {}),
      ...(order?.review ? { review: true } : {}),
      ...(wishes ? { wishes } : {}),
    } as ManualPlan);
    const language = order?.language ?? deps.language?.();
    if (language) plan.language = language;
    const [{ candidates: _candidates, ...list }, word, builds] = await Promise.all([
      readList(plan.list, request.sheet),
      openTemplate(undefined, plan.language),
      deps.builds?.(workspace) ?? [],
    ]);
    plan.cover = datedCover(plan.cover ?? [], word, now());
    plan.by_hand = markedChapters(word, plan.language).byHand.map((chapter) => chapter.id);
    plan.types = typesOfPlan(list, parsed.data.types, order !== undefined);
    const run: ManualRun = {
      version: 1,
      created_at: now(),
      plan,
      list,
      results: {},
      units_done: [],
      ...(deps.chats ? { chats: deps.chats() } : {}),
      extras: [],
      confirm: null,
      decisions: null,
      outline: outlineOf(word.chapters),
      chapters: {},
      written: {},
      outputs: {},
      ...(deps.guides ? { guides: planGuides(deps.guides(), plan.modules, word.chapters, {}, beyondFor(plan)) } : {}),
    };
    run.rest = restFor(plan, run.guides);
    const problems = [
      ...(isWordPath(output) ? [] : ['output: give a full path ending in .docx']),
      ...(build && !builds.includes(build) ? [`build: there is no "${build}"; give one of ${builds.join('; ')}`] : []),
      ...planProblems(plan, list, word),
      ...((request.data as { cover?: unknown }).cover === undefined && coverTexts(word).length > 0
        ? [
            `cover: the template has ${coverTexts(word)
              .slice(0, COVER_NAMED)
              .map((text) => `"${text}"`)
              .join(
                ', '
              )} there. Give those that name its product or model with what they become; leave out what you do not know, such as the version. [] when all of them stay`,
          ]
        : []),
    ];
    if (problems.length) return refuse(`The plan does not fit:\n${problemsText(problems)}`);
    const [label, inputs] = await Promise.all([deps.build(workspace, build), deps.inputs?.(workspace, build) ?? null]);
    await saveWithCode(workspace, run, await readCode(workspace, run, { label, inputs }), before);
    orders.delete(keyOf(workspace));
    const units = checkUnits(run);
    const entries = units.reduce((sum, unit) => sum + unit.refs.length, 0);
    const lists = Object.keys(run.guides ?? {}).length;
    const nameless = namelessOf(run).length;
    return {
      text: [
        isFromCode(plan)
          ? `Started without a requirement list: the checklists of ${lists} chapters to answer from the code in ${units.length} units, then the chapters.`
          : `Started. ${entries} entries to check against the code${lists ? ` and the checklists of ${lists} chapters to answer` : ''} in ${units.length} units, then ${plan.modules.length} chapters.`,
        ...(nameless ? [`${nameless} entries of the list have no module and are left out; tell the user.`] : []),
        goOn(workspace),
      ].join('\n'),
    };
  };

  /** The cover with the day in the blanks for it: nobody has to be asked for that. */
  const datedCover = (cover: ManualPlan['cover'], word: WordFile, at: number): ManualPlan['cover'] => {
    const filled = cover.filter(({ from, to }) => from !== to || !isDateBlank(from));
    const open = new Set(coverTexts(word).flatMap(blanksIn).filter(isDateBlank));
    const day = dayjs(at).format('YYYY-MM-DD');
    return [
      // "Date: [Date]" beside "[Date]" says it twice, and would not be found any more.
      ...filled.filter(({ from, to }) => {
        const own = filled.filter((other) => other.from !== from && isBlank(other) && from.includes(other.from));
        return own.length === 0 || own.reduce((text, blank) => text.replaceAll(blank.from, blank.to), from) !== to;
      }),
      ...[...open].flatMap((blank) =>
        filled.some(({ from }) => from.includes(blank)) ? [] : [{ from: blank, to: day }]
      ),
    ];
  };

  /** Chapters only made to be written, for which nothing is: they are left out. */
  const hollowIn = (run: ManualRun, word: WordFile): Chapter[] => {
    const byHand = word.chapters.filter(({ id }) => run.plan.by_hand?.includes(id));
    return hollowChapters(word, [...writtenModules(run).map((module) => chapterOf(word, module)), ...byHand]);
  };

  /** Chapters with no part in a manual of only some modules: they neither hold nor are in one of its own. */
  const outsideOf = (run: ManualRun, word: WordFile): Chapter[] => {
    if (!run.plan.only) return [];
    const own = run.plan.modules.map((module) => chapterOf(word, module));
    return word.chapters.filter((chapter) => !own.some((other) => inside(chapter, other) || inside(other, chapter)));
  };

  /** Rows of the list that no type of the product has, by table. */
  const noTypeText = (run: ManualRun): string => {
    const byTable = new Map<string, string[]>();
    for (const ref of rowsForNone(run)) {
      const [id, row] = ref.split(':');
      byTable.set(id, [...(byTable.get(id) ?? []), row]);
    }
    return [...byTable]
      .map(([id, rows]) => {
        const title = run.list.tables.find((table) => table.id === id)?.title ?? id;
        return `${title} (${rows.slice(0, 20).join(', ')}${rows.length > 20 ? ' …' : ''})`;
      })
      .join('; ');
  };

  /** Names in a sentence for the user. */
  const listed = (names: readonly string[]): string => names.join(t(`${KEY}.and`));

  /** Chapters of which the code has nothing to tell. */
  const emptyIn = (run: ManualRun, word: WordFile): Chapter[] =>
    emptyModules(run).map((module) => chapterOf(word, module));

  /** What the plan leaves out of the manual, in the user's words. */
  const leftOut = (run: ManualRun, word: WordFile): string[] => {
    const nothing = emptyIn(run, word);
    const hollow = run.plan.only ? [] : hollowIn(run, word).filter((chapter) => !nothing.includes(chapter));
    /** Without a list the reasons are others. */
    const note = (name: string) => `${KEY}.note.${name}${isFromCode(run.plan) ? '_code' : ''}`;
    const isHollow = (id: string) => hollow.some((chapter) => chapter.id === id);
    // One line for all of them, by reason: with the built-in template there are usually several.
    const byReason = new Map<string, string[]>();
    for (const chapter of hollow.filter(({ id }) => run.chapters[id] !== 'delete')) {
      const why = run.plan.no_entries?.find((entry) => entry.chapter === chapter.id)?.why ?? '';
      byReason.set(why, [...(byReason.get(why) ?? []), chapterLabel(chapter)]);
    }
    const emptied = word.chapters
      .filter(({ id }) => run.update?.emptied.includes(id) && run.chapters[id] === 'delete')
      .map(chapterLabel);
    const empty = [...byReason].map(([why, names]) => (why ? `${listed(names)} (${why})` : listed(names)));
    return [
      ...(run.plan.only ? [t(`${KEY}.note.only`, { modules: listed(run.plan.only) })] : []),
      ...notCovered(run).map(({ modules, why }) => t(note('not_covered'), { modules: listed(modules), why })),
      ...(nothing.length > 0 ? [t(`${KEY}.note.nothing`, { list: listed(nothing.map(chapterLabel)) })] : []),
      ...(run.plan.no_entries ?? [])
        .filter(({ chapter }) => !isHollow(chapter))
        .map(({ chapter, why }) => {
          const found = word.chapters.find((entry) => entry.id === chapter);
          return t(note('no_entries'), { chapter: found ? chapterLabel(found) : chapter, why });
        }),
      ...(emptied.length > 0 ? [t(`${KEY}.note.emptied`, { list: listed(emptied) })] : []),
      ...(empty.length > 0 ? [t(note('hollow'), { list: empty.join(t(`${KEY}.andLong`)) })] : []),
      ...(rowsForNone(run).length ? [t(`${KEY}.note.no_type`, { list: noTypeText(run) })] : []),
      ...(namelessOf(run).length
        ? [t(`${KEY}.note.nameless`, { list: namelessOf(run).join(t(`${KEY}.andLong`)) })]
        : []),
    ];
  };

  /** The differences as a workbook, for a user who goes through them in Excel. */
  const writeWorkbook = async (run: ManualRun, word: WordFile): Promise<void> => {
    const modules = new Map(run.plan.modules.map((module) => [module.chapter, module.name]));
    const chapters = chaptersToDecide(run, word.chapters).map((chapter) => ({
      id: chapter.id,
      label: chapterLabel(chapter),
      module: modules.get(chapter.id) ?? null,
      byHand: run.plan.by_hand?.includes(chapter.id) ?? false,
    }));
    run.confirm = await writeOutput(
      run,
      beside(run.plan.output, t(`${KEY}.file.${isFromCode(run.plan) ? 'openQuestions' : 'confirm'}`), '.xlsx'),
      (file) => writeConfirmation(run, file, chapters, t)
    );
  };

  /** Everything written so far, ready for Word, with what is wrong with it. */
  const chaptersFor = (run: ManualRun, word: WordFile) => {
    const known = differenceMap(run);
    return writtenModules(run).map((module) => {
      const chapter = chapterOf(word, module);
      const text = run.written[module.chapter];
      const ready = text ? prepareChapter(run, module, text, word, chapter, t) : null;
      const changed = text ? changedSince(run, module, text, known) : [];
      if (changed.length)
        ready!.problems.unshift(`${changed.join(', ')}: something else holds since this was written (see the facts)`);
      if (text?.gone?.length)
        ready!.problems.unshift(
          ...text.gone.map((entry) => `no longer in the list, take it out of the text: ${entry}`)
        );
      if (Array.isArray(text?.review))
        ready!.problems.unshift(...text.review.map((problem) => `a second reader: ${problem}`));
      if (text?.wishes) ready!.problems.unshift(`the user wants this to be otherwise: ${text.wishes}`);
      return { module, chapter, unit: `write-${run.plan.modules.indexOf(module) + 1}`, ready, text };
    });
  };

  const deletedIn = (run: ManualRun, word: WordFile): Chapter[] =>
    word.chapters.filter((chapter) => run.chapters[chapter.id] === 'delete');
  const removedIn = (run: ManualRun, word: WordFile): Chapter[] => {
    const marked = [
      ...new Set([
        ...deletedIn(run, word),
        ...hollowIn(run, word),
        ...outsideOf(run, word),
        ...emptyIn(run, word).filter(({ id }) => run.chapters[id] !== 'keep'),
      ]),
    ];
    const rewritten = writtenModules(run).map((module) => chapterOf(word, module));
    return marked.filter(
      (chapter) => ![...marked, ...rewritten].some((other) => other !== chapter && inside(chapter, other))
    );
  };

  const build = async (workspace: string, run: ManualRun): Promise<Reply> => {
    const word = await openTemplate(run);
    const chapters = chaptersFor(run, word);
    const written = chapters.map(({ chapter, ready }) => ({ chapter, content: ready!.content, tables: ready!.tables }));
    const removed = removedIn(run, word).toSorted((a, b) => a.start - b.start);
    const open = chapters.reduce((sum, { text }) => sum + text!.markdown.split(t(`${KEY}.open`)).length - 1, 0);
    const wanted = open ? beside(run.plan.output, t(`${KEY}.file.draft`)) : run.plan.output;
    const byHand = word.chapters.filter(
      (chapter) => run.plan.by_hand?.includes(chapter.id) && !removed.some((other) => inside(chapter, other))
    );
    let built: Built = { notFound: [], lost: [] };
    const file = await writeOutput(run, wanted, async (target) => {
      // Building changes the opened template, so every try starts from a fresh one.
      built = await buildWord(await openTemplate(run), target, {
        written,
        removed,
        cover: run.plan.cover,
        byHand: { chapters: byHand, mark: t(`${KEY}.by_hand`) },
        format: deps.format?.(),
        picture: (shows) => t(`${KEY}.newFigure`, { shows }),
        ...(open ? { mark: t(`${KEY}.draft`) } : {}),
      });
    });
    const trace = await writeOutput(run, beside(run.plan.output, t(`${KEY}.file.trace`), '.xlsx'), (target) =>
      writeTrace(run, target, word, t)
    );
    await writeWorkbook(run, word);
    const toLookAt = worthALook(run);
    const problems = await checkManual(run, word, file, written, removed, t(`${KEY}.by_hand`));
    const tables = written.flatMap((entry) => Object.values(entry.tables));
    const oldCover = coverLeft(run, word);
    const isForSome = (text: string) => typesAlone(text, run.plan.types).length > 0;
    const left = leftFromTemplate(run, word, [...written.map(({ chapter }) => chapter), ...removed]);
    const note = (name: string, found: readonly string[]) =>
      found.length ? [t(`${KEY}.note.${name}`, { list: found.join(t(`${KEY}.andLong`)) })] : [];
    const pictures = written.flatMap(({ chapter, content }) =>
      content.flatMap((part) => (part.kind === 'new_figure' ? [`${chapterLabel(chapter)}: ${part.shows}`] : []))
    );
    const updated = chapters.filter(({ text }) => text?.updated).map(({ chapter }) => chapterLabel(chapter));
    const notes = [
      ...(run.update
        ? [updated.length ? t(`${KEY}.note.updated`, { list: listed(updated) }) : t(`${KEY}.note.nothing_updated`)]
        : []),
      ...note('by_hand', byHand.map(chapterLabel)),
      ...note('new_figures', pictures),
      ...leftOut(run, word),
      ...note(
        'not_reviewed',
        chapters.filter(({ text }) => text?.review === 'skipped').map(({ chapter }) => chapterLabel(chapter))
      ),
      ...note('old_names', left.oldNames),
      ...note('highlighted', left.notes),
      ...note('lost', built.lost),
      ...note('not_found', built.notFound),
      ...(oldCover.length ? [t(`${KEY}.note.cover_left`, { list: listed(oldCover.slice(0, COVER_NAMED)) })] : []),
      ...note(
        'cover_type',
        run.plan.shared ? run.plan.cover.filter(({ to }) => isForSome(to)).map(({ to }) => to) : []
      ),
      ...(left.picture ? [t(`${KEY}.note.picture`)] : []),
    ];
    run.built = { file, trace, draft: open > 0, notes, problems, cover_left: oldCover };
    if (run.update) run.update.asked = true;
    await save(workspace, run);
    return {
      error: problems.length > 0,
      text: [
        `${open ? 'Draft' : 'Manual'}: ${file}`,
        `Internal trace table (never for customers): ${trace}`,
        `${written.length} chapters written, ${removed.length} removed, ${tables.length} tables with ${tables.reduce((sum, table) => sum + table.rows.length, 0)} rows filled from the list.`,
        ...(open ? [`It is a draft: ${open} places in the text are marked ${t(`${KEY}.open`)}.`] : []),
        ...(toLookAt.length && isFromCode(run.plan)
          ? [
              `${toLookAt.length} lines of the checklists that the code cannot answer, so the manual says nothing about them. Tell the user to look at them, in the workbench or in ${run.confirm}; what they write there goes into the manual.`,
            ]
          : []),
        ...(toLookAt.length && !isFromCode(run.plan)
          ? [
              `${toLookAt.length} points where list and code do not agree. The manual follows the code: what the code does is in it, what the code lacks is not, and what the code cannot tell is as the list says. Tell the user to look at them, in the workbench or in ${run.confirm}; when they want something otherwise there, call decide with that file.`,
            ]
          : []),
        ...(notes.length ? ['Tell the user to look at this:', ...notes.map((entry) => `- ${entry}`)] : []),
        problems.length
          ? `The check found:\n${problemsText(problems)}\nSubmit the chapters concerned again, then call next.`
          : 'The check found nothing wrong: tables equal the saved rows, chapters that were not written equal the template, no code names or keys.',
        'Look at it once with officecli validate and officecli view outline (errors the template has too are not yours), then report the files and the most important of these points.',
      ].join('\n'),
    };
  };

  const factsOf = (run: ManualRun, module: ManualModule): string => {
    const known = differenceMap(run);
    return factsText(run, module, owedRefs(run, module, known), known);
  };
  const markOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

  /** A text for the agent as it is, or the file it is in when it is long. */
  const handOut = async (
    workspace: string,
    unit: string,
    name: keyof typeof INLINE_CHARS,
    text: string,
    what: string
  ): Promise<string> => {
    if (text.length <= INLINE_CHARS[name]) return text;
    const file = path.join(folderOf(workspace), `${unit}-${name}.md`);
    await fs.promises.writeFile(file, text, 'utf8');
    return `${what} in ${file}. Read all of it first.`;
  };
  const factsFor = (workspace: string, run: ManualRun, module: ManualModule, unit: string): Promise<string> =>
    handOut(workspace, unit, 'facts', factsOf(run, module), 'The facts for this chapter are');
  /** The user's rules for every manual, and what they asked for this one. */
  const rulesFor = (workspace: string, run: ManualRun, unit: string): Promise<string> => {
    const { wishes } = run.plan;
    const rules = [deps.rules?.().trim() ?? '', wishes ? `For this manual the user asked: ${wishes}` : ''];
    return handOut(workspace, unit, 'rules', rules.filter(Boolean).join('\n'), 'They are');
  };

  /** The rest of the manual as the writer and the second reader of a chapter see it. */
  const othersOf = (
    run: ManualRun,
    word: WordFile,
    module: ManualModule
  ): { others: string[]; shared: boolean; types: string[] } => {
    const chapters = otherChapters(run, module, new Map(word.chapters.map((chapter) => [chapter.id, chapter])));
    const written = writtenModules(run).map((entry) => chapterOf(word, entry));
    const byHand = word.chapters.filter(({ id }) => run.plan.by_hand?.includes(id));
    // Without the other modules, only the chapters that would stay tell how the manual speaks.
    const unwritten = run.plan.only ? markedChapters(word, run.plan.language).wanted : [];
    const gone = [...hollowIn(run, word), ...deletedIn(run, word), ...emptyIn(run, word)];
    const others = [...gone, ...unwritten, ...written, ...byHand];
    const stays = word.chapters.filter(
      (chapter) => !others.some((other) => inside(chapter, other) || inside(other, chapter))
    );
    const outer = stays.filter((chapter) => !stays.some((other) => other !== chapter && inside(chapter, other)));
    const sample = inNewNames(run, outer.map((chapter) => chapterText(word, chapter)).join('\n'));
    const inFile = onlyChapters(run, written.map(chapterLabel));
    const isFirst = word.chapters.find((chapter) => written.includes(chapter)) === chapterOf(word, module);
    return {
      others: [...chapters, ...wordsSoFar(run, module, sample), ...inFile],
      shared: chapters.length > 0,
      types: typesFor(run, module, isFirst),
    };
  };

  /** A chapter for the second reader. */
  const review = async (workspace: string, run: ManualRun, unit: string): Promise<Reply> => {
    const word = await openTemplate(run);
    const piece = chaptersFor(run, word).find((entry) => reviewUnit(entry.unit) === unit);
    const text = piece && run.written[piece.module.chapter];
    if (!text) return refuse(`Nothing to read for ${unit} yet.`);
    const [facts, rules] = await Promise.all([
      factsFor(workspace, run, piece.module, piece.unit),
      rulesFor(workspace, run, piece.unit),
    ]);
    return {
      text: reviewText(
        unit,
        piece.chapter,
        text.markdown,
        Object.entries(piece.ready?.tables ?? {}),
        facts,
        rules,
        othersOf(run, word, piece.module).others
      ),
    };
  };

  /** The chats that read the code through; null when the call is about something else. */
  const reading = async (workspace: string, { op, unit = '', data }: ManualRequest): Promise<Reply | null> => {
    if (!unit.startsWith('read-')) {
      if (!overview.isReading(workspace) || !driven.has(keyOf(workspace))) return null;
      return refuse('The code is being read through. Give unit: the one your message names, such as "read-1".');
    }
    if (op === 'next')
      return {
        text: (await overview.next(workspace, unit)) ?? `There is nothing to read for ${unit}. ${goOn(workspace)}`,
      };
    const problems = await overview.submit(workspace, unit, data);
    return problems.length > 0
      ? { error: true, text: `What fits is saved. Submit the rest again:\n${problemsText(problems)}` }
      : { text: `Saved, ${unit} is done. ${goOn(workspace)}` };
  };

  const next = async (workspace: string, request: ManualRequest): Promise<Reply> => {
    const aboutFiles = await reading(workspace, request);
    if (aboutFiles) return aboutFiles;
    const run = await current(workspace);
    if (request.unit?.startsWith('review-')) return review(workspace, run, request.unit);
    if (run.update && !run.update.placed) {
      const word = await openTemplate(run);
      return { text: placeText(run, word, withoutPlace(run.plan, run.list, word)) };
    }
    const units = checkUnits(run);
    const open = units.filter((entry) => !run.units_done.includes(entry.id));
    const asked = units.find((entry) => entry.id === request.unit);
    if (asked && !open.includes(asked)) return { text: `${asked.id} is done. ${goOn(workspace)}` };
    if (!asked && open.length > 1 && driven.has(keyOf(workspace)))
      return refuse('Give unit: the one your message names. Other chats check the other units at this moment.');
    const unit = asked ?? open[0];
    if (unit) {
      const position = `check ${units.indexOf(unit) + 1} of ${units.length}`;
      const [label, where] = await Promise.all([deps.build(workspace, run.plan.build), whereFor(workspace, run, unit)]);
      return { text: checkText(run, unit, label, position, where, deps.spoken?.()) };
    }
    const word = await openTemplate(run);
    const chapters = chaptersFor(run, word);
    if (chapters.length === 0 && emptyModules(run).length > 0) throw new Error('manualRun.nothing');
    const piece = chapters.find(({ ready }) => !ready || ready.problems.length > 0);
    if (!piece) return build(workspace, run);
    const [facts, rules, template] = await Promise.all([
      factsFor(workspace, run, piece.module, piece.unit),
      rulesFor(workspace, run, piece.unit),
      handOut(workspace, piece.unit, 'template', inNewNames(run, chapterText(word, piece.chapter)), 'It is'),
    ]);
    const before = path.join(folderOf(workspace), `${piece.unit}-before.json`);
    if (piece.ready) {
      const {
        facts: _facts,
        gone: _gone,
        updated: _updated,
        review: _review,
        wishes: _wishes,
        ...handedIn
      } = run.written[piece.module.chapter];
      await fs.promises.writeFile(before, JSON.stringify(handedIn, null, 1), 'utf8');
    }
    run.handed = { ...run.handed, [piece.module.chapter]: markOf(factsOf(run, piece.module)) };
    await save(workspace, run);
    const position = `chapter ${chapters.indexOf(piece) + 1} of ${chapters.length}`;
    const { unit: name, chapter, module } = piece;
    const mark = t(`${KEY}.open`);
    const guide = run.guides?.[module.chapter];
    const rest = othersOf(run, word, module);
    const entries = !isFromCode(run.plan) || owedRefs(run, module, differenceMap(run)).length > 0;
    const own = { unit: name, chapter, module, template, facts, rules, position, mark, guide, entries };
    const text = writeText({ ...own, ...rest });
    return {
      text: piece.ready
        ? `This chapter was handed in, but no longer fits:\n${problemsText(piece.ready.problems)}\nWhat was handed in is in ${before}: correct it and submit all of it again. What a second reader says may be wrong: check it first, and keep what is right. What the user wants, you do: wording, order, length, what to add or leave out; keep the rest of the text as it is. Only values stay those of the facts.\n\n${text}`
        : text,
    };
  };

  const acceptReview = async (workspace: string, run: ManualRun, text: ChapterText, data: unknown): Promise<Reply> => {
    const parsed = reviewSchema.safeParse(data);
    if (!parsed.success)
      return { error: true, text: 'Not saved: give data {"problems": [{"quote" or "missing", "why"}]}.' };
    const words = squeezed(text.markdown);
    const wrong = parsed.data.problems.filter(({ quote }) => quote && !words.includes(squeezed(quote)));
    if (wrong.length) {
      return {
        error: true,
        text: `Not saved. These words are not in the chapter; quote it exactly:\n${problemsText(wrong.map(({ quote = '' }) => quote))}`,
      };
    }
    const found = parsed.data.problems.map(({ quote, missing, why }) =>
      quote ? `"${squeezed(quote)}": ${why}` : `missing: ${squeezed(missing!)} (${why})`
    );
    text.review = found.length ? found : 'done';
    run.built = null;
    await save(workspace, run);
    return { text: `Saved ${found.length} problems. ${goOn(workspace)}` };
  };

  /** Gives what is new in the list a chapter, or a reason why it has none. */
  const place = async (workspace: string, run: ManualRun, data: unknown): Promise<Reply> => {
    const { update } = run;
    if (!update || update.placed) return refuse('Everything has its place. Call next.');
    const parsed = placeSchema.safeParse(data);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'data'}: ${issue.message}`);
      return { error: true, text: `Not saved:\n${problemsText(issues)}` };
    }
    const { modules } = parsed.data;
    const { not_covered, no_entries } = parsed.data as Required<Pick<ManualPlan, 'not_covered' | 'no_entries'>>;
    const plan = structuredClone(run.plan);
    const moved: string[] = [];
    const named = withGuideNames({ list: plan.list, modules: modules as ManualModule[], not_covered });
    const given = named.modules.map(({ name, from, tables, chapter = '' }) => {
      const known = plan.modules.find((module) => module.name.toLowerCase() === name.toLowerCase());
      if (!known) {
        const added = { name, from, tables, chapter };
        plan.modules.push(added);
        return added;
      }
      if (chapter && chapter !== known.chapter)
        moved.push(`${name}: is written in ${known.chapter}; leave chapter out`);
      known.from = [...new Set([...known.from, ...from])];
      known.tables = [...new Set([...known.tables, ...tables])];
      return known;
    });
    // What was left out until now and has a chapter from here on.
    const taken = new Set(
      named.modules.flatMap(({ from, tables }) => [...from, ...tables]).map((name) => name.toLowerCase())
    );
    const isLeft = (name: string) => !taken.has(name.toLowerCase());
    plan.not_covered = [
      ...(plan.not_covered ?? [])
        .map((entry) => ({ ...entry, from: entry.from.filter(isLeft), tables: entry.tables?.filter(isLeft) ?? [] }))
        .filter(({ from, tables }) => from.length + tables.length > 0),
      ...(named.not_covered ?? []),
    ];
    plan.no_entries = [...(plan.no_entries ?? []), ...no_entries];
    const word = await openTemplate(run);
    const problems = [...moved, ...planProblems(plan, run.list, word, given)];
    if (problems.length) return { error: true, text: `Not saved, this does not fit:\n${problemsText(problems)}` };
    const entriesOf = (of: ManualPlan) =>
      checkUnits({ ...run, plan: of, update: undefined }).flatMap(({ refs, unsupported }) => [...refs, ...unsupported]);
    const known = new Set(entriesOf(run.plan));
    // Only the chapters that are new get a checklist: the others have theirs. Without a list one can get more.
    if (run.guides) {
      const before = new Set(Object.values(run.guides).flatMap(({ questions }) => questions.map(({ id }) => id)));
      const added = isFromCode(plan)
        ? given
        : plan.modules.filter(({ chapter }) => !run.plan.modules.some((module) => module.chapter === chapter));
      const guides = planGuides(deps.guides?.() ?? [], added, word.chapters, run.guides, beyondFor(plan));
      const known = new Set([...Object.keys(run.guides), ...(run.rest ?? [])]);
      run.rest = [...(run.rest ?? []), ...restFor(plan, guides).filter((chapter) => !known.has(chapter))];
      run.guides = { ...run.guides, ...guides };
      const lines = Object.values(guides).flatMap(({ questions }) =>
        questions.filter(({ id }) => !before.has(id)).map(({ id }): [string, GuideAnswer[]] => [id, []])
      );
      update.questions = { ...update.questions, ...Object.fromEntries(lines) };
    }
    for (const ref of entriesOf(plan))
      if (!known.has(ref) && !run.results[ref] && !update.recheck[ref]) update.recheck[ref] = 'open';
    // A chapter that was to go for want of entries has some again.
    for (const { chapter } of given) {
      if (!update.emptied.includes(chapter)) continue;
      update.emptied = update.emptied.filter((id) => id !== chapter);
      delete run.chapters[chapter];
    }
    run.plan = plan;
    delete run.places;
    update.placed = true;
    Object.assign(update.changes, countRecheck(run, word.chapters, chapterLabel), { unplaced: [] });
    await save(workspace, run);
    return { text: `Saved. ${goOn(workspace)}` };
  };

  const submit = async (workspace: string, request: ManualRequest): Promise<Reply> => {
    const aboutFiles = await reading(workspace, request);
    if (aboutFiles) return aboutFiles;
    const run = await current(workspace);
    if (request.unit === 'place') return place(workspace, run, request.data);
    const unit = checkUnits(run).find((entry) => entry.id === request.unit);
    if (unit) {
      if (run.decisions && (!run.update || run.update.asked))
        return refuse('The user has already looked at the differences. A changed check needs their word: ask them.');
      const accept = unit.questions.length ? acceptAnswers : acceptCheck;
      const { saved, extras, problems, open } = await accept(
        run,
        unit,
        request.data,
        workspace,
        deps.compiled(workspace, run.plan.build)
      );
      restoreDecisions(run, [...saved, ...extras]);
      // New answers make a workbook that was written before them out of date.
      run.confirm = null;
      run.built = null;
      await save(workspace, run);
      return {
        error: problems.length > 0,
        text: [
          `Saved ${saved.length} ${unit.questions.length ? 'lines' : 'entries'}${extras.length ? ` and ${extras.length} extra features` : ''}.`,
          ...(problems.length ? [`Not saved:\n${problemsText(problems)}`] : []),
          ...(open.length
            ? [`Still open in ${unit.id}: ${open.slice(0, 40).join(', ')}${open.length > 40 ? ' …' : ''}`]
            : []),
          ...(problems.length || open.length ? [] : [`${unit.id} is done. ${goOn(workspace)}`]),
        ].join('\n'),
      };
    }
    if (!isChecked(run)) return refuse(`No unit ${request.unit ?? '(none given)'}. Call next for the current one.`);
    const word = await openTemplate(run);
    const pieces = chaptersFor(run, word);
    const reviewed = pieces.find((entry) => reviewUnit(entry.unit) === request.unit);
    if (reviewed?.text) return acceptReview(workspace, run, reviewed.text, request.data);
    const piece = pieces.find((entry) => entry.unit === request.unit);
    if (!piece) return refuse(`No unit ${request.unit ?? '(none given)'}. Call next for the current one.`);
    const handed = run.handed?.[piece.module.chapter];
    if (handed && handed !== markOf(factsOf(run, piece.module))) {
      return {
        error: true,
        text: `Not saved: the user decided otherwise since you were given ${piece.unit}. Call next to get it with the facts as they are now, and correct your text.`,
      };
    }
    const read = readChapter(request.data);
    if ('problems' in read) return { error: true, text: `Not saved:\n${problemsText(read.problems)}` };
    const ready = prepareChapter(run, piece.module, read.text, word, piece.chapter, t);
    const { covered } = ready;
    const writtenChapters = pieces.map(({ chapter }) => chapter);
    const problems = [
      ...ready.problems,
      ...submissionProblems(
        run,
        piece.module,
        read.text,
        ready,
        word,
        piece.chapter,
        writtenChapters,
        removedIn(run, word)
      ),
    ];
    if (problems.length) return { error: true, text: `Not saved:\n${problemsText(problems)}` };
    // One round of corrections is enough: a second reader always finds something.
    const again = piece.text?.review === 'skipped' ? ('skipped' as const) : ('done' as const);
    // A chapter that an update changes is read once more.
    const isRead = piece.text?.review && (!run.update || piece.text.updated);
    run.written[piece.module.chapter] = {
      ...read.text,
      facts: factsBy(run, piece.module, differenceMap(run)),
      ...(run.update ? { updated: true } : {}),
      ...(isRead ? { review: again } : {}),
    };
    run.built = null;
    await save(workspace, run);
    return { text: `${piece.unit} is saved; it covers ${covered.length} entries. ${goOn(workspace)}` };
  };

  const markLooked = (run: ManualRun): void => {
    if (run.update) run.update.seen = differenceMarks(run);
    else run.looked = differenceMarks(run);
  };

  /** Takes the user's decisions; what a chapter rests on tells whether it still holds. */
  const applyDecisions = async (workspace: string, run: ManualRun, read: ManualDecisions): Promise<void> => {
    const word = await openTemplate(run);
    const removed = word.chapters.filter(({ id }) => read.chapters[id] === 'delete');
    run.decisions = read.decisions;
    run.chapters = read.chapters;
    markLooked(run);
    if (read.cover) run.plan.cover = read.cover;
    run.removed_with = word.chapters
      .filter((chapter) => removed.some((other) => other !== chapter && inside(chapter, other)))
      .map(({ id }) => id);
    // The user goes on with this manual, not with a new one that was never planned.
    orders.delete(keyOf(workspace));
    run.built = null;
    await save(workspace, run);
  };

  const isChecked = (run: ManualRun): boolean =>
    (!run.update || run.update.placed) && checkUnits(run).every((unit) => run.units_done.includes(unit.id));

  const decide = async (workspace: string, request: ManualRequest): Promise<Reply> => {
    const run = await current(workspace);
    if (!isChecked(run)) return refuse('Not everything is checked yet. Call next.');
    const file = request.file ? path.resolve(workspace, request.file) : run.confirm;
    if (!file || !(await exists(file))) return refuse('Give file: the workbook the user filled in.');
    const read = await readConfirmation(run, file, t);
    if (read.problems.length) {
      return { error: true, text: `The workbook cannot be used yet; ask the user:\n${problemsText(read.problems)}` };
    }
    await applyDecisions(workspace, run, read);
    return {
      text: `Decisions read: ${Object.keys(read.decisions).length} differences, ${Object.keys(read.chapters).length} chapters. ${goOn(workspace)}`,
    };
  };

  const status = async (workspace: string): Promise<Reply> => {
    const run = await current(workspace);
    const units = checkUnits(run);
    const chapters = writtenModules(run);
    const stat = await fs.promises.stat(run.plan.list).catch((): null => null);
    const count = (verdict: string) => Object.values(run.results).filter((entry) => entry.verdict === verdict).length;
    return {
      text: [
        `Manual: ${run.plan.output}; ${isFromCode(run.plan) ? 'from the code alone, without a requirement list' : `list ${run.plan.list}`}${run.plan.types.length ? `; types ${run.plan.types.join(', ')}` : ''}.`,
        ...(stat && stat.mtimeMs > (run.update?.at ?? run.created_at)
          ? ['The list was changed since; this run still uses the old one. Tell the user; update takes the new one.']
          : []),
        `Checked: ${units.filter((unit) => run.units_done.includes(unit.id)).length} of ${units.length} units (${VERDICTS.map((verdict) => `${verdict} ${count(verdict)}`).join(', ')}, extra ${run.extras.length}).`,
        `${isFromCode(run.plan) ? 'Lines the code cannot answer' : 'Points where list and code do not agree'}: ${worthALook(run).length}.`,
        `Written: ${chapters.filter((module) => run.written[module.chapter]).length} of ${chapters.length} chapters.`,
        ...(Object.keys(run.outputs).length ? [`Files: ${Object.keys(run.outputs).join('; ')}`] : []),
      ].join('\n'),
    };
  };

  /** The manual for the list and code as they are now; nothing is saved yet. */
  const prepareUpdate = async (workspace: string, input: UpdateInput) => {
    const run = await current(workspace);
    const standard = deps.language?.();
    const language = standard ? (run.plan.language ?? standard) : undefined;
    const [{ candidates: _candidates, ...list }, word, before, build] = await Promise.all([
      readList(input.list, input.sheet),
      openTemplate(undefined, language),
      readSnapshot(workspace, run),
      deps.build(workspace, input.build),
    ]);
    // Without a build now, the code is held against what the build of then defined.
    const inputs = build === null ? null : ((await deps.inputs?.(workspace, input.build)) ?? null);
    const compiled = deps.compiled(workspace, input.build);
    const isOff: IsOff = async (places) => {
      const states = await compiled(places);
      return places.map((_, index) => {
        const { state } = states?.[index] ?? {};
        return state === 'unused' ? 'file' : state === 'skipped' ? 'line' : false;
      });
    };
    const compared = before && (await compareCode(workspace, before, { label: build, inputs }, isOff));
    const code = compared?.now ?? (await takeSnapshot(workspace, { label: build, inputs }));
    const next = await rebase(run, input, {
      at: now(),
      list,
      chapters: word.chapters,
      code: compared?.changes ?? null,
      build,
      buildBefore: before?.build ?? null,
      compiled,
      ...(run.guides
        ? {
            guides: (modules, before) =>
              planGuides(deps.guides?.() ?? [], modules, word.chapters, before, beyondFor(input)),
          }
        : {}),
    });
    next.plan = withGuideNames(next.plan);
    if (deps.chats) next.chats = deps.chats();
    if (input.wishes) next.plan.wishes = input.wishes;
    const update = next.update!;
    if (language) next.plan.language = language;
    else delete next.plan.language;
    next.plan.by_hand = markedChapters(word, language).byHand.map((chapter) => chapter.id);
    update.placed = withoutPlace(next.plan, list, word).length === 0;
    const { modules, tables } = uncovered(next.plan, list);
    Object.assign(update.changes, countRecheck(next, word.chapters, chapterLabel), {
      unplaced: [...modules.keys(), ...tables.map(({ title }) => title)],
    });
    return { run, next, code };
  };
  const applyUpdate = async (workspace: string, input: UpdateInput): Promise<ManualRun> => {
    const { run, next, code } = await prepareUpdate(workspace, input);
    await saveWithCode(workspace, next, code, run);
    orders.delete(keyOf(workspace));
    // The files that changed; a project without the document gets it with its next manual.
    if (await overview.isKept(workspace)) unread.add(keyOf(workspace));
    return next;
  };

  const update = async (workspace: string, request: ManualRequest): Promise<Reply> => {
    if (driven.has(keyOf(workspace)))
      return refuse('Woody hands out the work on this manual now; only the user can update it.');
    const { plan } = await current(workspace);
    const parsed = updateSchema.safeParse(request.data ?? {});
    if (!parsed.success) return refuse('Give data {"output": "<full path>.docx", "cover": [...]}, or leave it out.');
    const { add, wishes } = parsed.data;
    const { output, cover, build } = {
      ...plan,
      ...(parsed.data as Partial<Pick<ManualPlan, 'output' | 'cover' | 'build'>>),
    };
    if (!isWordPath(output)) return refuse('output: give a full path ending in .docx');
    const builds = build ? ((await deps.builds?.(workspace)) ?? []) : [];
    if (build && !builds.includes(build))
      return refuse(`build: there is no "${build}"; give one of ${builds.join('; ')}`);
    const given = request.list ?? plan.list;
    const list = given && path.resolve(workspace, given);
    const sheet = request.sheet ?? (request.list ? undefined : plan.sheet);
    const next = await applyUpdate(workspace, {
      list,
      ...(sheet ? { sheet } : {}),
      output,
      cover,
      ...(build ? { build } : {}),
      ...(add?.length ? { add } : {}),
      ...(wishes ? { wishes } : {}),
    });
    const { list: entries, code, build: other, recheck, places, chapters, unplaced } = next.update!.changes;
    return {
      text: [
        `Updated. ${list ? `The list: ${entries.added} entries new, ${entries.changed} changed, ${entries.removed} gone. ` : ''}${code === null ? 'The code of then is not known, so everything is checked again.' : `Source files changed: ${code}.`}`,
        ...(other ? [`The build was ${other.before} and is ${other.now ?? 'not configured'} now: tell the user.`] : []),
        `${recheck} entries to check again${chapters.length ? `, in ${chapters.join('; ')}` : ''}. Everything else stays as it was checked, decided and written.`,
        ...(places ? [`${places} new or changed places in the code to look through for what the list lacks.`] : []),
        ...(unplaced.length ? [`New in the list and without a chapter: ${unplaced.join('; ')}.`] : []),
        goOn(workspace),
      ].join('\n'),
    };
  };

  const answer = (workspace: string, request: ManualRequest): Promise<Reply> => {
    switch (request.op) {
      case 'survey':
        return survey(workspace, request);
      case 'start':
        return start(workspace, request);
      case 'next':
        return next(workspace, request);
      case 'submit':
        return submit(workspace, request);
      case 'decide':
        return decide(workspace, request);
      case 'update':
        return update(workspace, request);
      default:
        return status(workspace);
    }
  };

  /** One after another per project: every answer reads and writes the same state. */
  const inTurn = <T>(workspace: string, work: () => Promise<T>): Promise<T> => {
    const key = keyOf(workspace);
    const turn = (queues.get(key) ?? Promise.resolve()).then(work);
    queues.set(
      key,
      turn.catch((): undefined => undefined)
    );
    return turn;
  };

  /** The next piece of work, for the one who hands it out; `picking`: beside what others do. */
  const step = async (
    workspace: string,
    picking: Picking = { taken: [], unit: null, group: null }
  ): Promise<ManualStep> => {
    const order = orders.get(keyOf(workspace));
    const run = order ? null : await load(workspace);
    if (unread.delete(keyOf(workspace))) {
      const inputs = (await deps.inputs?.(workspace, order?.build ?? run?.plan.build)) ?? null;
      await overview.begin(workspace, { label: null, inputs }).catch((error: unknown) => {
        // The document helps to look things up; a manual can be written without it.
        console.warn('[Manual] the code could not be read through:', error);
      });
    }
    const files = overview.step(workspace, picking);
    if (files === 'wait') return { kind: 'wait' };
    if (files) {
      // What the files are together is told by a chat that has read some of them already.
      const isSum = files.points.length === 0 && picking.group?.startsWith('read-');
      return { kind: 'read', group: isSum ? picking.group! : files.unit, part: '', ...files };
    }
    if (!run) return { kind: 'plan' };
    if (run.update && !run.update.placed) {
      const only = { title: '', position: 1, total: 1, left: 0, part: '' };
      return { kind: 'place', unit: 'place', group: 'place', ...only, points: [] };
    }
    const picked = pickUnit(run, picking);
    if (picked === 'wait') return { kind: 'wait' };
    if (picked) {
      const { id, module, rest, refs, questions } = picked;
      const units = checkUnits(run).map((unit) => unit.id);
      return {
        kind: 'check',
        unit: id,
        group: chatOf(id),
        title: module.name || t(`${KEY}.${rest.length > 0 ? 'rest' : 'changedCode'}`),
        position: units.indexOf(id) + 1,
        total: units.length,
        left: refs.filter((ref) => !run.results[ref]).length + openQuestions(run, questions).length,
        part: module.chapter,
        points: pointsIn(picked),
      };
    }
    const chapters = chaptersFor(run, await openTemplate(run));
    // The code had nothing of what was asked for: a file without chapters would not say so.
    if (chapters.length === 0 && emptyModules(run).length > 0) throw new Error('manualRun.nothing');
    const piece = (kind: 'write' | 'review', index: number): ManualStep => {
      const unit = kind === 'write' ? chapters[index].unit : reviewUnit(chapters[index].unit);
      const title = chapterLabel(chapters[index].chapter);
      const place = { position: index + 1, total: chapters.length, left: 0 };
      return { kind, unit, group: unit, title, ...place, part: chapters[index].module.chapter, points: [] };
    };
    const open = chapters.findIndex(
      ({ ready, text }) => !ready || ready.problems.length > 0 || (run.plan.review && !text.review)
    );
    if (open < 0) return { kind: 'build' };
    const { ready } = chapters[open];
    return piece(ready && ready.problems.length === 0 ? 'review' : 'write', open);
  };

  return {
    /** What the user chose in the workbench, for the plan an agent makes next; null takes it back. */
    order(workspace: string, order: ManualOrder | null): void {
      if (order) unread.add(keyOf(workspace));
      else unread.delete(keyOf(workspace));
      if (!order) orders.delete(keyOf(workspace));
      else if (order.list || !order.modules) orders.set(keyOf(workspace), order);
      else orders.set(keyOf(workspace), { ...order, modules: areaNames(checklists(), order.modules) });
    },
    /** While Woody hands out the pieces, an agent ends its turn after each. */
    setDriven(workspace: string, on: boolean): void {
      if (on) driven.add(keyOf(workspace));
      else driven.delete(keyOf(workspace));
    },
    step: (workspace: string, picking?: Picking): Promise<ManualStep> =>
      inTurn(workspace, () => step(workspace, picking)),
    /** Goes on without a review that never came: it is a help, not a condition. */
    skipReview: (workspace: string, unit: string): Promise<void> =>
      inTurn(workspace, async () => {
        const run = await current(workspace);
        const piece = chaptersFor(run, await openTemplate(run)).find((entry) => reviewUnit(entry.unit) === unit);
        if (!piece?.text || piece.text.review) return;
        piece.text.review = 'skipped';
        await save(workspace, run);
      }),
    /** Goes on without files that nobody could tell the purpose of. */
    skipReading: (workspace: string, unit: string): Promise<void> =>
      inTurn(workspace, async () => overview.skip(workspace, unit)),
    /** The document on what every file is for; null without one. */
    overview: (workspace: string): Promise<ManualOverview | null> => inTurn(workspace, () => overview.view(workspace)),
    overviewText: (workspace: string): Promise<ManualOverviewText> => inTurn(workspace, () => overview.text(workspace)),
    /** Takes a document of the user, or gives up the one there is. */
    setOverview: (workspace: string, file: string | null): Promise<void> =>
      inTurn(workspace, () => (file ? overview.import(workspace, file) : overview.forget(workspace))),
    /** The manual in work as the workbench shows it; null without one. */
    view: (workspace: string): Promise<ManualView | null> =>
      inTurn(workspace, async () => {
        const run = await load(workspace);
        const file = run?.built?.file;
        const stamp = file ? await stampOf(file) : null;
        return run && viewOf(run, stamp !== null && stamp !== run.outputs[file!]);
      }),
    /** Every part of the manual in work; null without one, or when it is still as `known` says. */
    detail: (workspace: string, known?: string): Promise<ManualDetail | null> =>
      inTurn(workspace, async () => {
        const stamp = orders.has(keyOf(workspace)) ? null : await stampOf(runFile(workspace));
        if (!stamp || stamp === known) return null;
        const run = await load(workspace);
        if (!run) return null;
        const word = await openTemplate(run);
        return detailOf(run, stamp, (module) => {
          const chapter = chapterOf(word, module);
          const text = run.written[module.chapter];
          const ready = text ? prepareChapter(run, module, text, word, chapter, t) : null;
          const isBehind = text && (text.gone?.length || text.wishes || Array.isArray(text.review));
          const changed = text ? changedSince(run, module, text, differenceMap(run)) : [];
          if (ready && (isBehind || changed.length)) ready.problems.push('to be written again');
          return { title: chapterLabel(chapter), ready };
        });
      }),
    /** The differences and chapters the user looks through. */
    questions: (workspace: string): Promise<ManualQuestions> =>
      inTurn(workspace, async () => {
        const run = await current(workspace);
        return questionsOf(run, await openTemplate(run));
      }),
    /** The user went through the differences and wants nothing otherwise. */
    looked: (workspace: string): Promise<void> =>
      inTurn(workspace, async () => {
        const run = await current(workspace);
        markLooked(run);
        await save(workspace, run);
      }),
    /** Takes decisions made in the app. */
    decided: (workspace: string, given: ManualDecisions): Promise<void> =>
      inTurn(workspace, async () => {
        const run = await current(workspace);
        if (!isChecked(run)) throw new Error('manualRun.notChecked');
        const known = differenceMap(run);
        const decisions = Object.fromEntries(
          Object.entries(given.decisions).filter(
            ([ref, { choice, value }]) =>
              known.get(ref)?.choices.includes(choice) && (choice !== 'value' || value.trim())
          )
        );
        await applyDecisions(workspace, run, { decisions, chapters: given.chapters, cover: given.cover });
      }),
    /** Has chapters written again as the user wants them; the others stay. */
    revise: (workspace: string, wishes: Record<string, string>): Promise<void> =>
      inTurn(workspace, async () => {
        const run = await current(workspace);
        const asked = writtenModules(run).filter(({ chapter }) => run.written[chapter] && wishes[chapter]?.trim());
        if (!isChecked(run) || asked.length === 0) throw new Error('manualRun.notWritten');
        for (const { chapter } of asked) run.written[chapter].wishes = wishes[chapter].trim();
        orders.delete(keyOf(workspace));
        run.built = null;
        await save(workspace, run);
      }),
    /**
     * The same for the chapters that are about these areas, or all of them without a name, as the
     * user says it in a chat. Answers what they are about; nothing when no such chapter is written.
     */
    wish: (workspace: string, names: readonly string[], wish: string): Promise<string[]> =>
      inTurn(workspace, async () => {
        const run = await current(workspace);
        const wanted = isFromCode(run.plan) ? areaNames(checklists(), names) : names;
        const isMeant = ({ name, from }: ManualModule) =>
          wanted.length === 0 || [name, ...from].some((known) => wanted.some((entry) => sameName(known, entry)));
        const asked = writtenModules(run).filter((module) => run.written[module.chapter] && isMeant(module));
        if (asked.length === 0) return [];
        for (const { chapter } of asked) run.written[chapter].wishes = wish;
        orders.delete(keyOf(workspace));
        run.built = null;
        await save(workspace, run);
        return asked.map(({ name }) => name);
      }),
    /** What an update would look at again; nothing is changed. */
    changes: (workspace: string, input: UpdateInput): Promise<ManualChanges> =>
      inTurn(workspace, async () => (await prepareUpdate(workspace, input)).next.update!.changes),
    /** Brings the manual to the list and code as they are now. What still holds stays. */
    update: (workspace: string, input: UpdateInput): Promise<void> =>
      inTurn(workspace, async () => {
        await applyUpdate(workspace, input);
      }),
    /** What the evidence can be checked against. */
    builds: async (workspace: string): Promise<ManualBuilds> => {
      const [current, choices] = await Promise.all([deps.build(workspace), deps.builds?.(workspace) ?? []]);
      return { current, choices };
    },
    /** What the start dialog needs to know about a list. */
    listInfo: async (file: string, sheet?: string): Promise<ManualListInfo> =>
      listInfoOf(await readRequirementList(file, sheet)),

    /** Answers one call. Calls for one project run one after another. */
    async answer(workspace: string | undefined, request: ManualRequest): Promise<Reply> {
      if (!workspace || !path.isAbsolute(workspace)) {
        return { text: 'This session has no project folder, so it cannot write a manual.', error: true };
      }
      try {
        const given = request.data === undefined ? request : { ...request, data: withoutNulls(request.data) };
        return await inTurn(workspace, () => answer(workspace, given));
      } catch (error) {
        if (error instanceof Refusal) return { text: error.message, error: true };
        const message = error instanceof Error ? error.message : String(error);
        const known: Record<string, string> = {
          'manual.noMainSheet':
            'No sheet looks like a requirement list: it needs columns for the module (功能模块), whether it is supported (是否支持) and the requirement (需求).',
          'manual.noSuchSheet': 'No sheet of that name has the columns of a requirement list.',
          'manualRun.nothing':
            'The code has nothing of what this manual was to be about, so there is no file. Tell the user.',
          'manualRun.otherTemplate':
            'The template is another one than when this manual was started, so its chapters are not where they were. Ask the user to choose the earlier template again in Settings > Document standards, or call update.',
          'manual.unreadable': 'The file cannot be read as a Word or Excel document.',
          unreadable: 'The list cannot be read; save it as .xlsx.',
        };
        if (!known[message]) console.warn('[ManualRun] failed:', error);
        return { text: known[message] ?? `manual_run could not do that: ${message}`, error: true };
      }
    },
  };
}

export type ManualService = ReturnType<typeof createManualService>;
