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
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import type { ChapterLabel } from '@/common/types/todo/docStandards';
import type { ManualDecisions, ManualListInfo, ManualQuestions, ManualView } from '@/common/types/todo/manualRun';
import { acceptCheck, checkUnits, type CompiledLines } from './checking';
import {
  conditionSheet,
  differenceMap,
  differences,
  evidenceText,
  outcomeOf,
  readConfirmation,
  refsOf,
  requirementText,
  undecided,
  writeConfirmation,
  type Outcome,
  type Translate,
  writtenModules,
} from './confirmation';
import { checkManual, leftFromTemplate } from './finalCheck';
import { readRequirementList } from './list';
import { chapterSources, LABEL_LEVELS } from './office/sources';
import { chapterText, openWord, type Chapter, type WordFile } from './office/template';
import { workbookEntries } from './office/workbook';
import { buildWord, type Built } from './office/word';
import { writeZip } from './office/zip';
import {
  chapterLabel,
  checkText,
  factsText,
  namelessOf,
  notCovered,
  problemsText,
  reviewText,
  surveyText,
  writeText,
} from './texts';
import { VERDICTS, type ChapterText, type ManualModule, type ManualPlan, type ManualRun } from './types';
import { listInfoOf, questionsOf, viewOf } from './workbench/view';
import { owedRefs, prepareChapter, readChapter } from './writing';

export type ManualDependencies = {
  /** The company template of the user manual, from the document standards. */
  template: () => string | null;
  /** Which of its chapters are written or filled in by hand; without any, the agent chooses. */
  chapters?: () => ChapterLabel[];
  /** The configured build's name, or null without one. */
  build: (workspace: string) => Promise<string | null>;
  compiled: (workspace: string) => CompiledLines;
  t: Translate;
  now?: () => number;
};

export type ManualRequest = {
  op: 'survey' | 'start' | 'next' | 'submit' | 'decide' | 'status';
  list?: string;
  sheet?: string;
  unit?: string;
  data?: unknown;
  /** decide: the workbook the user filled in. */
  file?: string;
  /** decide: the user wants to see a draft before deciding. */
  skip?: boolean;
  /** start: give up the unfinished manual of this project. */
  restart?: boolean;
};

export type Reply = { text: string; error?: boolean };

/** What the user chose in the workbench; the agent's plan only adds the modules. */
export type ManualOrder = {
  list: string;
  sheet?: string;
  types: string[];
  output: string;
  review: boolean;
  /** Gives up the manual in work. */
  restart?: boolean;
};

/** The next piece of work; `group` is what one conversation can do in a row. */
export type ManualStep =
  | { kind: 'plan' | 'decide' | 'build' }
  | {
      kind: 'check' | 'write' | 'review';
      unit: string;
      group: string;
      title: string;
      position: number;
      total: number;
      /** Entries of a check that have no result yet; 0 for a chapter. */
      left: number;
    };

const KEY = 'team.workbench.docs.manualRun';
const FACTS_INLINE_CHARS = 14_000;

const planSchema = z.object({
  types: z.array(z.string().trim().min(1)).default([]),
  output: z.string().trim().min(1).max(1024),
  modules: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(100),
        from: z.array(z.string().trim().min(1)).default([]),
        tables: z.array(z.string().trim().min(1)).default([]),
        chapter: z.string().trim().min(1).max(20),
      })
    )
    .min(1)
    .max(40),
  cover: z
    .array(
      z.object({
        from: z.string().trim().min(2).max(200),
        to: z.string().max(200),
        everywhere: z.boolean().optional(),
      })
    )
    .default([]),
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
});

const reviewSchema = z.object({
  problems: z
    .array(z.object({ quote: z.string().trim().min(2).max(1000), why: z.string().trim().min(3).max(1000) }))
    .max(30),
});

const squeezed = (text: string): string => text.replace(/\s+/g, ' ').trim();
const inside = (chapter: Chapter, other: Chapter): boolean => other.start <= chapter.start && other.end >= chapter.end;

/** Why something is left out does not matter to the text. */
const shownAs = (outcome: Outcome): string => (outcome.write ? JSON.stringify(outcome) : '');

class Refusal extends Error {}
const refuse = (text: string): never => {
  throw new Refusal(text);
};

const exists = (file: string): Promise<boolean> =>
  fs.promises.stat(file).then(
    () => true,
    () => false
  );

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

  const keyOf = (workspace: string): string => path.resolve(workspace).toLowerCase();
  const goOn = (workspace: string): string =>
    driven.has(keyOf(workspace)) ? 'End your turn here: Woody hands out the next piece.' : 'Call next.';

  /** What the user chose holds for the agent Woody gave the plan to, not for one they talk to themselves. */
  const orderOf = (workspace: string): ManualOrder | undefined =>
    driven.has(keyOf(workspace)) ? orders.get(keyOf(workspace)) : undefined;

  const folderOf = (workspace: string) => path.join(workspace, '.woody', 'manual');
  const runFile = (workspace: string) => path.join(folderOf(workspace), 'run.json');

  const load = async (workspace: string): Promise<ManualRun | null> => {
    const text = await fs.promises.readFile(runFile(workspace), 'utf8').catch((): null => null);
    if (text === null) return null;
    const run = JSON.parse(text) as ManualRun;
    return run.version === 1 ? run : null;
  };
  const save = async (workspace: string, run: ManualRun): Promise<void> => {
    const file = runFile(workspace);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(`${file}.tmp`, JSON.stringify(run), 'utf8');
    await fs.promises.rename(`${file}.tmp`, file);
  };
  const current = async (workspace: string): Promise<ManualRun> =>
    (await load(workspace)) ?? refuse('No manual is started in this project. Call survey with list first.');

  const openTemplate = async (): Promise<WordFile> => {
    const file = deps.template();
    if (!file) {
      return refuse(
        'The document standards have no template for the user manual. Ask the user to choose one in Settings > Document standards.'
      );
    }
    return openWord(file);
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

  const survey = async (workspace: string, request: ManualRequest): Promise<Reply> => {
    const order = orderOf(workspace);
    const given = order?.list ?? request.list;
    if (!given) return refuse('Give list: the standard requirement list (.xlsx).');
    const file = path.resolve(workspace, given);
    const [list, word, build] = await Promise.all([
      readRequirementList(file, order ? order.sheet : request.sheet),
      openTemplate(),
      deps.build(workspace),
    ]);
    const run = order ? null : await load(workspace);
    const note = order
      ? `\n\nThe user already chose the types (${order.types.join(', ') || 'none'}) and the output file: leave them out of data and do not ask.`
      : run
        ? `\n\nThis project already has a manual in work (${run.plan.output}): call next to go on with it, or start with restart: true to give it up.`
        : '';
    return { text: surveyText(list, word, build, chapterSources(word.chapters, deps.chapters?.() ?? [])) + note };
  };

  /** The chapters to write as the document standards mark them, and what is wrong with a plan's choice. */
  const sourceProblems = (word: WordFile, plan: ManualPlan, chosen: (Chapter | undefined)[]): string[] => {
    const sources = chapterSources(word.chapters, deps.chapters?.() ?? []);
    const top = (source: string) =>
      word.chapters.filter((_, index) => sources[index].source === source && !sources[index].inherited);
    const wanted = top('generated');
    const byHand = top('by_hand');
    plan.by_hand = byHand.map((chapter) => chapter.id);
    const none = new Set(plan.no_entries?.map((entry) => entry.chapter));
    const names = wanted.map((chapter) => `${chapter.id} ${chapterLabel(chapter)}`).join(', ');
    return [
      ...chosen.flatMap((chapter, index) => {
        if (!chapter) return [];
        const { name } = plan.modules[index];
        const filled = byHand.find((entry) => inside(chapter, entry) || inside(entry, chapter));
        if (filled) return [`${name}: a person fills in ${filled.id} ${chapterLabel(filled)}; take another chapter`];
        return wanted.length && !wanted.includes(chapter)
          ? [
              `${name}: the document standards do not mark ${chapter.id} ${chapterLabel(chapter)} to be written; take one of ${names}`,
            ]
          : [];
      }),
      ...wanted
        .filter((chapter) => !chosen.includes(chapter) && !none.has(chapter.id))
        .map(
          (chapter) =>
            `${chapter.id} ${chapterLabel(chapter)} is to be written: give it a module, or put it in no_entries`
        ),
    ];
  };

  /** Modules of the list with something to say, and detail tables, that no module of the plan takes. */
  const uncovered = (plan: ManualPlan, list: ManualRun['list']): string[] => {
    const taken = new Set(
      [...plan.modules, ...(plan.not_covered ?? [])].flatMap(({ from }) => from.map((name) => name.toLowerCase()))
    );
    const counts = new Map<string, number>();
    for (const { module, supported, struck } of list.items) {
      const name = module.trim();
      if (name && supported !== false && !struck && !taken.has(name.toLowerCase()))
        counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const placed = new Set([...plan.modules, ...(plan.not_covered ?? [])].flatMap(({ tables }) => tables ?? []));
    return [
      ...[...counts].map(
        ([name, count]) =>
          `the list's module "${name}" (${count} entries) is in no module: add it to from of one, or name it in not_covered with the reason`
      ),
      ...list.tables
        .filter(({ id }) => !placed.has(id))
        .map(
          ({ id, title }) =>
            `the detail table ${id} "${title}" is in no module: add it to tables of one, or name it in tables of not_covered with the reason`
        ),
    ];
  };

  const start = async (workspace: string, given: ManualRequest): Promise<Reply> => {
    const order = orderOf(workspace);
    const request: ManualRequest = order
      ? {
          ...given,
          list: order.list,
          sheet: order.sheet,
          restart: order.restart,
          data: { ...(given.data as object | undefined), types: order.types, output: order.output },
        }
      : given;
    if (!request.list) return refuse('Give list: the standard requirement list (.xlsx).');
    const before = await load(workspace);
    if (before && !request.restart) {
      return refuse(
        `A manual is already in work (${before.plan.output}). Call next to go on with it. Only when the user wants to give it up: start with restart: true.`
      );
    }
    const parsed = planSchema.safeParse(request.data);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'data'}: ${issue.message}`);
      return refuse(`The plan is not complete:\n${problemsText(issues)}`);
    }
    const { types, output, modules, cover, not_covered, no_entries } = parsed.data;
    const plan = {
      list: path.resolve(workspace, request.list),
      ...(request.sheet ? { sheet: request.sheet } : {}),
      types,
      modules,
      output,
      cover,
      not_covered,
      no_entries,
      ...(order?.review ? { review: true } : {}),
    } as ManualPlan;
    const [{ candidates: _candidates, ...list }, word] = await Promise.all([
      readRequirementList(plan.list, request.sheet),
      openTemplate(),
    ]);
    const run: ManualRun = {
      version: 1,
      created_at: now(),
      plan,
      list,
      results: {},
      units_done: [],
      extras: [],
      confirm: null,
      decisions: null,
      chapters: {},
      written: {},
      outputs: {},
    };
    const marks = new Set(list.tables.flatMap((table) => table.marks));
    const chosen = plan.modules.map((module) => word.chapters.find((chapter) => chapter.id === module.chapter));
    const known = new Set(list.items.map((item) => item.module.trim().toLowerCase()));
    const problems = [
      ...(path.isAbsolute(output) && /\.docx$/i.test(output) ? [] : ['output: give a full path ending in .docx']),
      ...types.filter((type) => !marks.has(type)).map((type) => `types: no table has a tick column "${type}"`),
      ...plan.modules.flatMap((module, index) => [
        ...module.from
          .filter((name) => !known.has(name.toLowerCase()))
          .map((name) => `${module.name}: the list has no module "${name}"`),
        ...module.tables
          .filter((id) => !list.tables.some((table) => table.id === id))
          .map((id) => `${module.name}: no detail table ${id}`),
        ...(module.from.length + module.tables.length ? [] : [`${module.name}: give from or tables`]),
        ...(chosen[index] ? [] : [`${module.name}: the template has no chapter ${module.chapter}`]),
      ]),
      ...chosen.flatMap((chapter, index) =>
        chosen.some(
          (other, at) => at !== index && chapter && other && other.start >= chapter.start && other.end <= chapter.end
        )
          ? [`${plan.modules[index].name}: its chapter holds the chapter of another module; put them in one module`]
          : []
      ),
      ...(new Set(plan.modules.map((module) => module.name.toLowerCase())).size === plan.modules.length
        ? []
        : ['modules: every module needs its own name']),
      ...not_covered.flatMap(({ from }) =>
        from
          .filter((name) => !known.has(name.toLowerCase()))
          .map((name) => `not_covered: the list has no module "${name}"`)
      ),
      ...not_covered.flatMap(({ tables }) =>
        tables
          .filter((id) => !list.tables.some((table) => table.id === id))
          .map((id) => `not_covered: no detail table ${id}`)
      ),
      ...no_entries
        .filter(({ chapter }) => !word.chapters.some((entry) => entry.id === chapter))
        .map(({ chapter }) => `no_entries: the template has no chapter ${chapter}`),
      ...uncovered(plan, list),
      ...sourceProblems(word, plan, chosen),
    ];
    if (problems.length) return refuse(`The plan does not fit:\n${problemsText(problems)}`);
    if (before) {
      await fs.promises.rename(runFile(workspace), path.join(folderOf(workspace), `run-${before.created_at}.json`));
    }
    await save(workspace, run);
    orders.delete(keyOf(workspace));
    const units = checkUnits(run);
    const entries = units.reduce((sum, unit) => sum + unit.refs.length, 0);
    const nameless = namelessOf(run).length;
    return {
      text: [
        `Started. ${entries} entries to check against the code in ${units.length} units, then the user decides, then ${plan.modules.length} chapters.`,
        ...(nameless ? [`${nameless} entries of the list have no module and are left out; tell the user.`] : []),
        goOn(workspace),
      ].join('\n'),
    };
  };

  /** What the plan leaves out of the manual, in the user's words. */
  const leftOut = (run: ManualRun, word: WordFile): string[] => [
    ...notCovered(run).map(({ modules, why }) => t(`${KEY}.note.not_covered`, { modules: modules.join(', '), why })),
    ...(run.plan.no_entries ?? []).map(({ chapter, why }) => {
      const found = word.chapters.find((entry) => entry.id === chapter);
      return t(`${KEY}.note.no_entries`, { chapter: found ? chapterLabel(found) : chapter, why });
    }),
    ...(namelessOf(run).length ? [t(`${KEY}.note.nameless`, { list: namelessOf(run).join('; ') })] : []),
  ];

  /** The workbook for the user's decisions, once everything is checked. */
  const askUser = async (workspace: string, run: ManualRun): Promise<Reply> => {
    const word = await openTemplate();
    const modules = new Map(run.plan.modules.map((module) => [module.chapter, module.name]));
    const chapters = word.chapters
      .filter((chapter) => chapter.level <= LABEL_LEVELS || modules.has(chapter.id))
      .map((chapter) => ({
        id: chapter.id,
        label: chapterLabel(chapter),
        module: modules.get(chapter.id) ?? null,
        byHand: run.plan.by_hand?.includes(chapter.id) ?? false,
      }));
    if (!run.confirm || !(await exists(run.confirm))) {
      run.confirm = await writeOutput(run, beside(run.plan.output, t(`${KEY}.file.confirm`), '.xlsx'), (file) =>
        writeConfirmation(run, file, chapters, t)
      );
      // The user's decisions go in there: it is never written again.
      delete run.outputs[run.confirm];
      await save(workspace, run);
    }
    const open = undecided(run).length;
    const all = differences(run).length;
    return {
      text: [
        `Everything is checked: ${all} differences, ${open} of them need the user's decision.`,
        ...leftOut(run, word).map((note) => `Tell the user: ${note}`),
        `Stop here and give the user this workbook: ${run.confirm}`,
        'They choose for each difference (what the code does, what the requirement says, leave out, or a text of their own), and can remove chapters on the second sheet.',
        'When they have filled it in, call decide with file. When they want to see a draft first, call decide with skip: true. Never decide for them.',
      ].join('\n'),
    };
  };

  /** Everything written so far, ready for Word, with what is wrong with it. */
  const chaptersFor = (run: ManualRun, word: WordFile) =>
    writtenModules(run).map((module) => {
      const chapter = chapterOf(word, module);
      const text = run.written[module.chapter];
      const ready = text ? prepareChapter(run, module, text, word, chapter, t) : null;
      if (text?.changed?.length)
        ready!.problems.unshift(`${text.changed.join(', ')}: decided otherwise by the user since`);
      if (Array.isArray(text?.review))
        ready!.problems.unshift(...text.review.map((problem) => `a second reader: ${problem}`));
      return { module, chapter, unit: `write-${run.plan.modules.indexOf(module) + 1}`, ready, text };
    });

  const removedIn = (run: ManualRun, word: WordFile): Chapter[] => {
    const marked = word.chapters.filter((chapter) => run.chapters[chapter.id] === 'delete');
    const rewritten = writtenModules(run).map((module) => chapterOf(word, module));
    return marked.filter(
      (chapter) => ![...marked, ...rewritten].some((other) => other !== chapter && inside(chapter, other))
    );
  };

  const writeTrace = (run: ManualRun, file: string, word: WordFile): Promise<void> => {
    const known = differenceMap(run);
    const written = new Set(writtenModules(run));
    const extra = run.extras.map((entry) => ({ module: entry.module, ref: entry.id }));
    const refs = run.plan.modules.flatMap((module) => refsOf(run, module).map((ref) => ({ module: module.name, ref })));
    const rows = [...refs, ...extra].map(({ module: name, ref }) => {
      const module = run.plan.modules.find((entry) => entry.name === name);
      const { title, text } = requirementText(run, ref);
      const result = run.results[ref];
      const found = run.extras.find((entry) => entry.id === ref);
      const difference = known.get(ref);
      const left = module && run.written[module.chapter]?.left_out.find((entry) => entry.ref.toUpperCase() === ref);
      const chapter = module && word.chapters.find((entry) => entry.id === module.chapter);
      const outcome = outcomeOf(run, ref, known);
      const place =
        !outcome.write || !module || !written.has(module)
          ? t(`${KEY}.notWritten`)
          : left
            ? `${t(`${KEY}.notWritten`)}: ${left.why}`
            : chapter
              ? chapterLabel(chapter)
              : '';
      return [
        ref,
        name,
        title,
        text,
        found ? found.text : [result?.value, result?.note].filter(Boolean).join('\n'),
        t(`${KEY}.kind.${difference?.kind ?? (result?.verdict === 'absent' ? 'absent' : 'match')}`),
        evidenceText((result ?? found)?.evidence ?? []),
        run.decisions?.[ref] ? t(`${KEY}.choice.${run.decisions[ref].choice}`) : '',
        place,
      ];
    });
    const columns = ['ref', 'module', 'title', 'requirement', 'actual', 'verdict', 'evidence', 'choice', 'chapter'];
    const widths = [10, 14, 26, 46, 46, 16, 44, 16, 24];
    const sheet = {
      name: t(`${KEY}.sheet.trace`),
      columns: columns.map((column, index) => ({ title: t(`${KEY}.column.${column}`), width: widths[index] })),
      rows,
    };
    return writeZip(file, workbookEntries([sheet, conditionSheet(run, t)]));
  };

  const build = async (workspace: string, run: ManualRun): Promise<Reply> => {
    const word = await openTemplate();
    const chapters = chaptersFor(run, word);
    const written = chapters.map(({ chapter, ready }) => ({ chapter, content: ready!.content, tables: ready!.tables }));
    const removed = removedIn(run, word).toSorted((a, b) => a.start - b.start);
    const undecidedCount = undecided(run).length;
    const marked = chapters.reduce((sum, { text }) => sum + text!.markdown.split(t(`${KEY}.open`)).length - 1, 0);
    const open = undecidedCount + marked;
    const wanted = open ? beside(run.plan.output, t(`${KEY}.file.draft`)) : run.plan.output;
    const byHand = word.chapters.filter(
      (chapter) => run.plan.by_hand?.includes(chapter.id) && !removed.some((other) => inside(chapter, other))
    );
    let built: Built = { notFound: [], lost: [] };
    const file = await writeOutput(run, wanted, async (target) => {
      // Building changes the opened template, so every try starts from a fresh one.
      built = await buildWord(await openTemplate(), target, {
        written,
        removed,
        cover: run.plan.cover,
        byHand: { chapters: byHand, mark: t(`${KEY}.by_hand`) },
        ...(open ? { mark: t(`${KEY}.draft`) } : {}),
      });
    });
    const trace = await writeOutput(run, beside(run.plan.output, t(`${KEY}.file.trace`), '.xlsx'), (target) =>
      writeTrace(run, target, word)
    );
    const problems = await checkManual(run, word, file, written, removed, t(`${KEY}.by_hand`));
    const tables = written.flatMap((entry) => Object.values(entry.tables));
    const left = leftFromTemplate(run, word, [...written.map(({ chapter }) => chapter), ...removed]);
    const note = (name: string, found: readonly string[]) =>
      found.length ? [t(`${KEY}.note.${name}`, { list: found.join('; ') })] : [];
    const notes = [
      ...note('by_hand', byHand.map(chapterLabel)),
      ...leftOut(run, word),
      ...note(
        'not_reviewed',
        chapters.filter(({ text }) => text?.review === 'skipped').map(({ chapter }) => chapterLabel(chapter))
      ),
      ...note('old_names', left.oldNames),
      ...note('highlighted', left.notes),
      ...note('lost', built.lost),
      ...note('not_found', built.notFound),
      ...(left.picture ? [t(`${KEY}.note.picture`)] : []),
    ];
    run.built = { file, trace, draft: open > 0, notes, problems };
    await save(workspace, run);
    return {
      error: problems.length > 0,
      text: [
        `${open ? 'Draft' : 'Manual'}: ${file}`,
        `Internal trace table (never for customers): ${trace}`,
        `${written.length} chapters written, ${removed.length} removed, ${tables.length} tables with ${tables.reduce((sum, table) => sum + table.rows.length, 0)} rows filled from the list.`,
        ...(undecidedCount ? [`It is a draft: ${undecidedCount} differences are not decided (${run.confirm}).`] : []),
        ...(marked ? [`It is a draft: ${marked} places in the text are marked ${t(`${KEY}.open`)}.`] : []),
        ...(notes.length ? ['Tell the user to look at this:', ...notes.map((entry) => `- ${entry}`)] : []),
        problems.length
          ? `The check found:\n${problemsText(problems)}\nSubmit the chapters concerned again, then call next.`
          : 'The check found nothing wrong: tables equal the saved rows, chapters that were not written equal the template, no code names or keys.',
        'Look at it once with officecli validate and officecli view outline (errors the template has too are not yours), then report the files and the open differences.',
      ].join('\n'),
    };
  };

  const factsOf = (run: ManualRun, module: ManualModule): string => {
    const known = differenceMap(run);
    return factsText(run, module, owedRefs(run, module, known), known, t(`${KEY}.open`));
  };
  const markOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

  /** The facts of a chapter, in a file when they are long. */
  const factsFor = async (workspace: string, run: ManualRun, module: ManualModule, unit: string): Promise<string> => {
    const facts = factsOf(run, module);
    if (facts.length <= FACTS_INLINE_CHARS) return facts;
    const file = path.join(folderOf(workspace), `${unit}-facts.md`);
    await fs.promises.writeFile(file, facts, 'utf8');
    return `The facts for this chapter are in ${file}. Read all of it first.`;
  };

  /** A chapter for the second reader. */
  const review = async (workspace: string, run: ManualRun, unit: string): Promise<Reply> => {
    const word = await openTemplate();
    const piece = chaptersFor(run, word).find((entry) => reviewUnit(entry.unit) === unit);
    const text = piece && run.written[piece.module.chapter];
    if (!text) return refuse(`Nothing to read for ${unit} yet.`);
    const facts = await factsFor(workspace, run, piece.module, piece.unit);
    return { text: reviewText(unit, piece.chapter, text.markdown, facts) };
  };

  const next = async (workspace: string, request: ManualRequest): Promise<Reply> => {
    const run = await current(workspace);
    if (request.unit?.startsWith('review-')) return review(workspace, run, request.unit);
    const units = checkUnits(run);
    const unit = units.find((entry) => !run.units_done.includes(entry.id));
    if (unit) {
      const position = `check ${units.indexOf(unit) + 1} of ${units.length}`;
      return { text: checkText(run, unit, await deps.build(workspace), position) };
    }
    if (!run.decisions) return askUser(workspace, run);
    const word = await openTemplate();
    const chapters = chaptersFor(run, word);
    const piece = chapters.find(({ ready }) => !ready || ready.problems.length > 0);
    if (!piece) return build(workspace, run);
    const facts = await factsFor(workspace, run, piece.module, piece.unit);
    const before = path.join(folderOf(workspace), `${piece.unit}-before.json`);
    if (piece.ready) {
      const { changed: _changed, review: _review, ...handedIn } = run.written[piece.module.chapter];
      await fs.promises.writeFile(before, JSON.stringify(handedIn, null, 1), 'utf8');
    }
    run.handed = { ...run.handed, [piece.module.chapter]: markOf(factsOf(run, piece.module)) };
    await save(workspace, run);
    const position = `chapter ${chapters.indexOf(piece) + 1} of ${chapters.length}`;
    const text = writeText(piece.unit, piece.chapter, piece.module, chapterText(word, piece.chapter), facts, position);
    return {
      text: piece.ready
        ? `This chapter was handed in, but no longer fits:\n${problemsText(piece.ready.problems)}\nWhat was handed in is in ${before}: correct it and submit all of it again. What a second reader says may be wrong: check it first, and keep what is right.\n\n${text}`
        : text,
    };
  };

  const acceptReview = async (workspace: string, run: ManualRun, text: ChapterText, data: unknown): Promise<Reply> => {
    const parsed = reviewSchema.safeParse(data);
    if (!parsed.success) return { error: true, text: 'Not saved: give data {"problems": [{"quote", "why"}]}.' };
    const words = squeezed(text.markdown);
    const wrong = parsed.data.problems.filter(({ quote }) => !words.includes(squeezed(quote)));
    if (wrong.length) {
      return {
        error: true,
        text: `Not saved. These words are not in the chapter; quote it exactly:\n${problemsText(wrong.map(({ quote }) => quote))}`,
      };
    }
    const found = parsed.data.problems.map(({ quote, why }) => `"${squeezed(quote)}": ${why}`);
    text.review = found.length ? found : 'done';
    run.built = null;
    await save(workspace, run);
    return { text: `Saved ${found.length} problems. ${goOn(workspace)}` };
  };

  const submit = async (workspace: string, request: ManualRequest): Promise<Reply> => {
    const run = await current(workspace);
    const unit = checkUnits(run).find((entry) => entry.id === request.unit);
    if (unit) {
      if (run.decisions) return refuse('The user has already decided. A changed check needs a new decision: ask them.');
      const { saved, extras, problems, open } = await acceptCheck(
        run,
        unit,
        request.data,
        workspace,
        deps.compiled(workspace)
      );
      // New answers make a workbook that was written before them out of date.
      run.confirm = null;
      run.built = null;
      await save(workspace, run);
      return {
        error: problems.length > 0,
        text: [
          `Saved ${saved} entries${extras ? ` and ${extras} extra features` : ''}.`,
          ...(problems.length ? [`Not saved:\n${problemsText(problems)}`] : []),
          ...(open.length
            ? [`Still open in ${unit.id}: ${open.slice(0, 40).join(', ')}${open.length > 40 ? ' …' : ''}`]
            : []),
          ...(problems.length || open.length ? [] : [`${unit.id} is done. ${goOn(workspace)}`]),
        ].join('\n'),
      };
    }
    if (!run.decisions) return refuse(`No unit ${request.unit ?? '(none given)'}. Call next for the current one.`);
    const word = await openTemplate();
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
    const { problems, covered } = prepareChapter(run, piece.module, read.text, word, piece.chapter, t);
    if (problems.length) return { error: true, text: `Not saved:\n${problemsText(problems)}` };
    // One round of corrections is enough: a second reader always finds something.
    const again = piece.text?.review === 'skipped' ? ('skipped' as const) : ('done' as const);
    run.written[piece.module.chapter] = { ...read.text, ...(piece.text?.review ? { review: again } : {}) };
    run.built = null;
    await save(workspace, run);
    return { text: `${piece.unit} is saved; it covers ${covered.length} entries. ${goOn(workspace)}` };
  };

  /** Takes the user's decisions; chapters written before they were known say what no longer holds. */
  const applyDecisions = async (workspace: string, run: ManualRun, read: ManualDecisions): Promise<void> => {
    const outcomes = () => {
      const known = differenceMap(run);
      return new Map(
        run.plan.modules.flatMap((module) =>
          [
            ...refsOf(run, module),
            ...run.extras.filter((extra) => extra.module === module.name).map(({ id }) => id),
          ].map((ref): [string, string] => [`${module.chapter} ${ref}`, shownAs(outcomeOf(run, ref, known))])
        )
      );
    };
    const word = await openTemplate();
    const removed = word.chapters.filter(({ id }) => read.chapters[id] === 'delete');
    const old = outcomes();
    run.decisions = read.decisions;
    run.chapters = read.chapters;
    run.removed_with = word.chapters
      .filter((chapter) => removed.some((other) => other !== chapter && inside(chapter, other)))
      .map(({ id }) => id);
    // The user goes on with this manual, not with a new one that was never planned.
    orders.delete(keyOf(workspace));
    run.built = null;
    const decided = outcomes();
    for (const key of new Set([...old.keys(), ...decided.keys()])) {
      const [chapter, ref] = key.split(' ');
      const text = run.written[chapter];
      if (text && old.get(key) !== decided.get(key)) text.changed = [...new Set([...(text.changed ?? []), ref])];
    }
    await save(workspace, run);
  };

  const decide = async (workspace: string, request: ManualRequest): Promise<Reply> => {
    const run = await current(workspace);
    if (checkUnits(run).some((unit) => !run.units_done.includes(unit.id))) {
      return refuse('Not everything is checked yet. Call next.');
    }
    if (request.skip) {
      run.decisions = run.decisions ?? {};
      orders.delete(keyOf(workspace));
      await save(workspace, run);
      return { text: 'Going on without decisions: the result is a draft that shows both values. Call next.' };
    }
    const file = request.file ? path.resolve(workspace, request.file) : run.confirm;
    if (!file || !(await exists(file))) return refuse('Give file: the workbook the user filled in.');
    const read = await readConfirmation(run, file, t);
    if (read.problems.length) {
      return { error: true, text: `The workbook cannot be used yet; ask the user:\n${problemsText(read.problems)}` };
    }
    await applyDecisions(workspace, run, read);
    const open = undecided(run).length;
    return {
      text: `Decisions read: ${Object.keys(read.decisions).length} differences, ${Object.keys(read.chapters).length} chapters.${open ? ` ${open} are still open, so the result will be a draft.` : ''} ${goOn(workspace)}`,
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
        `Manual: ${run.plan.output}; list ${run.plan.list}${run.plan.types.length ? `; types ${run.plan.types.join(', ')}` : ''}.`,
        ...(stat && stat.mtimeMs > run.created_at
          ? ['The list was changed after the start; this run still uses the old one. Tell the user.']
          : []),
        `Checked: ${units.filter((unit) => run.units_done.includes(unit.id)).length} of ${units.length} units (${VERDICTS.map((verdict) => `${verdict} ${count(verdict)}`).join(', ')}, extra ${run.extras.length}).`,
        run.decisions ? `Decided; ${undecided(run).length} differences still open.` : 'The user has not decided yet.',
        `Written: ${chapters.filter((module) => run.written[module.chapter]).length} of ${chapters.length} chapters.`,
        ...(Object.keys(run.outputs).length ? [`Files: ${Object.keys(run.outputs).join('; ')}`] : []),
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

  /** The next piece of work, for the one who hands it out. */
  const step = async (workspace: string): Promise<ManualStep> => {
    const run = orders.has(keyOf(workspace)) ? null : await load(workspace);
    if (!run) return { kind: 'plan' };
    const units = checkUnits(run);
    const at = units.findIndex((unit) => !run.units_done.includes(unit.id));
    if (at >= 0) {
      const { id, module } = units[at];
      const group = id.split('-').slice(0, 2).join('-');
      const left = units[at].refs.filter((ref) => !run.results[ref]).length;
      return { kind: 'check', unit: id, group, title: module.name, position: at + 1, total: units.length, left };
    }
    if (!run.decisions) return { kind: 'decide' };
    const chapters = chaptersFor(run, await openTemplate());
    const piece = (kind: 'write' | 'review', index: number): ManualStep => {
      const unit = kind === 'write' ? chapters[index].unit : reviewUnit(chapters[index].unit);
      const title = chapterLabel(chapters[index].chapter);
      return { kind, unit, group: unit, title, position: index + 1, total: chapters.length, left: 0 };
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
      if (order) orders.set(keyOf(workspace), order);
      else orders.delete(keyOf(workspace));
    },
    /** While Woody hands out the pieces, an agent ends its turn after each. */
    setDriven(workspace: string, on: boolean): void {
      if (on) driven.add(keyOf(workspace));
      else driven.delete(keyOf(workspace));
    },
    step: (workspace: string): Promise<ManualStep> => inTurn(workspace, () => step(workspace)),
    /** Goes on without a review that never came: it is a help, not a condition. */
    skipReview: (workspace: string, unit: string): Promise<void> =>
      inTurn(workspace, async () => {
        const run = await current(workspace);
        const piece = chaptersFor(run, await openTemplate()).find((entry) => reviewUnit(entry.unit) === unit);
        if (!piece?.text || piece.text.review) return;
        piece.text.review = 'skipped';
        await save(workspace, run);
      }),
    /** The manual in work as the workbench shows it; null without one. */
    view: (workspace: string): Promise<ManualView | null> =>
      inTurn(workspace, async () => {
        const run = await load(workspace);
        return run && viewOf(run);
      }),
    /** The differences and chapters the user decides about. */
    questions: (workspace: string): Promise<ManualQuestions> =>
      inTurn(workspace, async () => questionsOf(await current(workspace), await openTemplate())),
    /** Takes decisions made in the app. */
    decided: (workspace: string, given: ManualDecisions): Promise<void> =>
      inTurn(workspace, async () => {
        const run = await current(workspace);
        if (checkUnits(run).some((unit) => !run.units_done.includes(unit.id))) throw new Error('manualRun.notChecked');
        const known = differenceMap(run);
        const decisions = Object.fromEntries(
          Object.entries(given.decisions).filter(
            ([ref, { choice, value }]) =>
              known.get(ref)?.choices.includes(choice) && (choice !== 'value' || value.trim())
          )
        );
        await applyDecisions(workspace, run, { decisions, chapters: given.chapters });
      }),
    /** What the start dialog needs to know about a list. */
    listInfo: async (file: string, sheet?: string): Promise<ManualListInfo> =>
      listInfoOf(await readRequirementList(file, sheet)),

    /** Answers one call. Calls for one project run one after another. */
    async answer(workspace: string | undefined, request: ManualRequest): Promise<Reply> {
      if (!workspace || !path.isAbsolute(workspace)) {
        return { text: 'This session has no project folder, so it cannot write a manual.', error: true };
      }
      try {
        return await inTurn(workspace, () => answer(workspace, request));
      } catch (error) {
        if (error instanceof Refusal) return { text: error.message, error: true };
        const message = error instanceof Error ? error.message : String(error);
        const known: Record<string, string> = {
          'manual.noMainSheet':
            'No sheet looks like a requirement list: it needs columns for the module (功能模块), whether it is supported (是否支持) and the requirement (需求).',
          'manual.noSuchSheet': 'No sheet of that name has the columns of a requirement list.',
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
