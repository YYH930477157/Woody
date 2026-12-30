/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Carries a manual over to a new requirement list and new code. What was found, decided and written
 * about entries that say the same, and whose code is the same, stays; only the rest is looked at
 * again, and only the chapters that no longer fit are written again.
 */

import type { ManualChanges } from '@/common/types/todo/manualRun';
import { checkUnits, isRestAnswered } from '../checks';
import { chaptersWithoutBeyond } from '../checks/guides';
import { typesNow } from '../checks/variants';
import type { CompiledLines } from '../checks/evidence';
import { differenceMap, differenceMarks, refsOf, requirementText } from '../confirmation';
import { compactRefs, expandRefs } from '../list';
import type { Chapter } from '../office/template';
import {
  isFromCode,
  type ChapterText,
  type CheckResult,
  type Decision,
  type Evidence,
  type ExtraFeature,
  type ManualModule,
  type ManualPlan,
  type ManualRun,
  type ManualTable,
  type ManualUpdate,
  type Replacement,
  type RequirementList,
} from '../types';
import { factsBy } from '../writing';
import type { ChangedPlace, CodeChanges } from './codeChanges';
import { carryAnswers, type PlanGuides } from './guides';
import { compareLists, type ListChanges } from './listChanges';

export type UpdateInput = {
  /** What the user asked for this time, for the chapters that are written; else what they asked before. */
  wishes?: string;
  /** Empty to go on without one. */
  list: string;
  sheet?: string;
  output: string;
  cover: Replacement[];
  build?: string;
  /** For a manual of only some modules: those to add to them, or all that are left. */
  add?: string[] | 'all';
};

export type UpdateContext = {
  at: number;
  list: RequirementList;
  chapters: readonly Chapter[];
  /** Null when the code of then is not known: everything is checked again. */
  code: CodeChanges | null;
  /** Label of the build now, null without one. */
  build: string | null;
  /** The build the answers were given for. */
  buildBefore: string | null;
  compiled: CompiledLines;
  /** Only for a manual that has checklists. */
  guides?: PlanGuides;
};

/** More changed definitions than this are listed by file. */
const MAX_PLACES = 600;
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const isPresent = ({ verdict }: Pick<CheckResult, 'verdict'>): boolean => verdict === 'match' || verdict === 'differs';

/** Chapters by level, title and count: ids are only their order in the template. */
export function outlineOf(chapters: readonly Pick<Chapter, 'level' | 'title'>[]): string[] {
  const seen = new Map<string, number>();
  return chapters.map(({ level, title }) => {
    const key = `${level} ${title}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
    return `${key}\n${seen.get(key)}`;
  });
}

type Heading = Pick<Chapter, 'id' | 'level' | 'title'>;
/** Chapter ids before to now; a run without an outline is from the same template. */
function chapterMap(run: ManualRun, chapters: readonly Heading[]): Map<string, string> {
  const now = new Map(outlineOf(chapters).map((key, index) => [key, chapters[index].id]));
  if (!run.outline) return new Map(chapters.map(({ id }) => [id, id]));
  return new Map(
    run.outline.flatMap((key, index) => (now.has(key) ? [[`C${index + 1}`, now.get(key)!] as const] : []))
  );
}

const idsNow = (ids: ReadonlyMap<string, string>, from: readonly string[]): string[] =>
  from.map((id) => ids.get(id)).filter((id) => id !== undefined);
const byIdNow = <T>(ids: ReadonlyMap<string, string>, from: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(from).flatMap(([id, value]) => (ids.has(id) ? [[ids.get(id)!, value]] : [])));

/**
 * A manual in the built-in template when a newer Woody has other chapters there: the same manual, its
 * chapters where they are now. One that writes a chapter that is gone stays as it is.
 */
export function inChapters(run: ManualRun, chapters: readonly Heading[]): ManualRun {
  const outline = outlineOf(chapters);
  if (!run.outline || run.outline.join('\n') === outline.join('\n')) return run;
  const ids = chapterMap(run, chapters);
  const { plan, update } = run;
  if (plan.modules.some(({ chapter }) => !ids.has(chapter))) return run;
  return {
    ...run,
    outline,
    plan: {
      ...plan,
      modules: plan.modules.map((module) => ({ ...module, chapter: ids.get(module.chapter)! })),
      ...(plan.no_entries
        ? {
            no_entries: plan.no_entries.flatMap((entry) =>
              idsNow(ids, [entry.chapter]).map((chapter) => ({ ...entry, chapter }))
            ),
          }
        : {}),
      ...(plan.by_hand ? { by_hand: idsNow(ids, plan.by_hand) } : {}),
    },
    chapters: byIdNow(ids, run.chapters),
    written: byIdNow(ids, run.written),
    ...(run.guides ? { guides: byIdNow(ids, run.guides) } : {}),
    ...(run.handed ? { handed: byIdNow(ids, run.handed) } : {}),
    ...(run.removed_with ? { removed_with: idsNow(ids, run.removed_with) } : {}),
    ...(update ? { update: { ...update, emptied: idsNow(ids, update.emptied) } } : {}),
  };
}

/** The plan with the tables, module names and chapters as they are now. */
function planNow(
  run: ManualRun,
  input: UpdateInput,
  list: RequirementList,
  changes: ListChanges,
  ids: Map<string, string>
) {
  // Without a list the names are those of checklists.
  const present = (name: string) => isFromCode(input) || list.items.some((item) => same(item.module, name));
  const tablesNow = (tables: readonly string[]) =>
    tables.flatMap((id): string[] => (changes.tables.has(id) ? [changes.tables.get(id)!] : []));
  const { not_covered = [], no_entries = [], by_hand = [], ...plan } = run.plan;
  const next: ManualPlan = {
    ...plan,
    types: typesNow(run, list),
    shared: true,
    list: input.list,
    output: input.output,
    cover: input.cover,
    modules: plan.modules.map((module) => {
      const chapter = ids.get(module.chapter);
      if (!chapter) throw new Error('manualRun.templateChanged');
      return { ...module, from: module.from.filter(present), tables: tablesNow(module.tables), chapter };
    }),
    not_covered: not_covered.map((entry) => ({
      ...entry,
      from: entry.from.filter(present),
      tables: tablesNow(entry.tables ?? []),
    })),
    no_entries: no_entries.flatMap((entry) =>
      ids.has(entry.chapter) ? [{ ...entry, chapter: ids.get(entry.chapter)! }] : []
    ),
    by_hand: idsNow(ids, by_hand),
  };
  if (next.only && input.add?.length) {
    if (input.add === 'all') delete next.only;
    else next.only = [...new Set([...next.only, ...input.add])];
    // What was left out until now, tables above all, can belong to what is added.
    next.not_covered = [];
  }
  if (input.sheet) next.sheet = input.sheet;
  else delete next.sheet;
  if (input.build) next.build = input.build;
  else delete next.build;

  // A module that was only renamed stays where its entries were.
  const oldItems = new Map(run.list.items.map((item) => [item.ref, item]));
  const refsBefore = new Map([...changes.refs].map(([before, now]) => [now, before]));
  const owners = [...next.modules, ...next.not_covered!];
  const ownersBefore = [...run.plan.modules, ...not_covered];
  // By place: `owners` has fewer when what was left out is asked about again.
  const homes = new Map<string, Set<number>>();
  for (const { ref, module } of list.items) {
    const name = module.trim();
    const before = oldItems.get(refsBefore.get(ref) ?? '');
    if (!name || !before || owners.some(({ from }) => from.some((entry) => same(entry, name)))) continue;
    const home = ownersBefore.findIndex(({ from }) => from.some((entry) => same(entry, before.module)));
    homes.set(name, (homes.get(name) ?? new Set()).add(home));
  }
  for (const [name, found] of homes) {
    const [home] = found;
    if (found.size !== 1 || !owners[home]) continue;
    owners[home].from.push(name);
    if (next.only) next.only = [...next.only, name];
  }
  next.not_covered = next.not_covered!.filter(({ from, tables = [] }) => from.length + tables.length > 0);
  return next;
}

/** The refs in a chapter's text as they are now; those that are gone fall out. */
function textNow(
  run: ManualRun,
  next: ManualRun,
  [before, now]: [ManualModule, ManualModule],
  text: ChapterText,
  changes: ListChanges
): ChapterText {
  const lines = new Set(Object.values(next.guides ?? {}).flatMap(({ questions }) => questions.map(({ id }) => id)));
  // Extra features and lines of the checklist keep their numbers.
  const extras = [...[...run.extras, ...(run.update?.extras ?? [])].map(({ id }) => id), ...lines];
  const isExtra = new Set(extras);
  const refNow = (ref: string): string[] =>
    isExtra.has(ref) ? [ref] : changes.refs.has(ref) ? [changes.refs.get(ref)!] : [];
  const known = [...refsOf(run, before), ...extras];
  const knownNow = [...refsOf(next, now), ...extras];
  const moved = (refs: readonly string[], from: readonly string[], to: readonly string[]) =>
    compactRefs(expandRefs(refs, from).refs.flatMap(refNow), to);
  const rowsIn = (list: RequirementList, id: string | undefined) => [
    ...(list.tables.find((table) => table.id === id)?.rows ?? []).map(({ ref }) => ref),
    ...extras,
  ];
  const tableNow = (spec: ManualTable): ManualTable => {
    const from = changes.tables.get(spec.from);
    return {
      ...spec,
      from: from ?? '(removed)',
      ...(spec.rows ? { rows: moved(spec.rows, rowsIn(run.list, spec.from), rowsIn(next.list, from)) } : {}),
      columns: spec.columns.map((column) => ({
        ...column,
        ...(column.values
          ? {
              values: Object.fromEntries(
                Object.entries(column.values).flatMap(([ref, value]) => refNow(ref).map((entry) => [entry, value]))
              ),
            }
          : {}),
      })),
    };
  };
  const facts = Object.entries(text.facts ?? factsBy(run, before, differenceMap(run)));
  const gone = facts
    .filter(([ref, mark]) => mark && !ref.startsWith('Q') && refNow(ref).length === 0)
    .map(([ref]) => {
      const { title, text: says } = requirementText(run, ref);
      return `${title}: ${says}`.replace(/\s+/g, ' ').slice(0, 200);
    });
  const { updated: _updated, gone: goneBefore = [], told, ...rest } = text;
  return {
    ...rest,
    ...(told ? { told: Object.fromEntries(Object.entries(told).filter(([id]) => lines.has(id))) } : {}),
    tables: Object.fromEntries(Object.entries(text.tables).map(([name, spec]) => [name, tableNow(spec)])),
    covers: moved(text.covers, known, knownNow),
    left_out: text.left_out.flatMap(({ ref, why }) =>
      moved([ref], known, knownNow).map((entry) => ({ ref: entry, why }))
    ),
    facts: Object.fromEntries(facts.flatMap(([ref, mark]) => refNow(ref).map((entry) => [entry, mark]))),
    ...(gone.length + goneBefore.length ? { gone: [...goneBefore, ...gone] } : {}),
  };
}

/** Each piece of evidence as it is now, or null for an answer whose code may be different. */
async function evidenceNow(
  answers: readonly { evidence: Evidence[]; searched?: string[]; verdict?: CheckResult['verdict'] }[],
  { code, compiled }: Pick<UpdateContext, 'compiled'> & { code: CodeChanges }
): Promise<(Evidence[] | null)[]> {
  const placeOf = ({ file, line, seen }: Evidence) => `${file}:${line} ${seen}`;
  const uses = new Map<string, number>();
  for (const { evidence } of answers)
    for (const entry of evidence) uses.set(placeOf(entry), (uses.get(placeOf(entry)) ?? 0) + 1);
  const moved = await Promise.all(
    answers.map(async ({ evidence, searched = [], verdict }) => {
      // Nothing was found there before: only code that has one of the words can change that.
      if (verdict && !isPresent({ verdict }) && searched.some(code.mentions)) return null;
      if (evidence.length === 0 && searched.length === 0 && code.isDifferent) return null;
      const lines = await Promise.all(evidence.map((entry) => code.locate(entry, uses.get(placeOf(entry))! > 1)));
      return lines.every((line) => line !== null)
        ? evidence.map((entry, index) => ({ ...entry, line: lines[index]! }))
        : null;
    })
  );
  const all = moved.flatMap((evidence) => evidence ?? []);
  const states = all.length ? await compiled(all.map(({ file, line }) => ({ file, line }))) : null;
  if (!states) return moved;
  const stateOf = new Map(all.map((entry, index) => [entry, states[index]]));
  return moved.map((evidence, index) => {
    const { verdict } = answers[index];
    const differs = evidence?.some((entry) => {
      const status = stateOf.get(entry);
      if (!status || status.state === 'unknown') return false;
      const known = entry.compiled !== undefined && entry.compiled !== 'unknown';
      const isOff = status.state !== 'compiled' || Boolean(status.leftOut);
      if (!known) return isOff && (!verdict || isPresent({ verdict }));
      return entry.compiled !== status.state || Boolean(entry.leftOut) !== Boolean(status.leftOut);
    });
    return differs ? null : evidence;
  });
}

/** New and changed code that is in the product, as far as the build can tell. */
async function placesNow(run: ManualRun, { code, compiled }: UpdateContext): Promise<ChangedPlace[]> {
  // What an update before this one did not get to is still to be looked at.
  const units = run.update ? checkUnits(run).filter(({ id }) => !run.units_done.includes(id)) : [];
  const open = units.flatMap(({ places }) => places);
  const all = [...(code?.places ?? [])];
  for (const place of open) {
    const known = all.some(({ file, name, kind }) => file === place.file && name === place.name && kind === place.kind);
    const now = known ? null : await code?.find(place);
    if (now) all.push(now);
  }
  const states = all.length ? await compiled(all.map(({ file, start }) => ({ file, line: start }))) : null;
  const places = all.filter((_, index) => {
    const status = states?.[index];
    return !status || status.state === 'unknown' || (status.state === 'compiled' && !status.leftOut);
  });
  if (places.length <= MAX_PLACES) return places;
  return [...new Set(places.map(({ file }) => file))].map((file) => {
    const here = places.filter((place) => place.file === file);
    return {
      file,
      start: Math.min(...here.map(({ start }) => start)),
      end: Math.max(...here.map(({ end }) => end)),
      name: here
        .map(({ name }) => name)
        .join(', ')
        .slice(0, 300),
      kind: 'file',
      isNew: here.every(({ isNew }) => isNew),
    };
  });
}

/** The manual in work for the list and code as they are now. `run` itself stays as it is. */
export async function rebase(run: ManualRun, input: UpdateInput, context: UpdateContext): Promise<ManualRun> {
  const { at, list, chapters, code, build, buildBefore, compiled } = context;
  const changes = compareLists(run.list, list, typesNow(run, list));
  const ids = chapterMap(run, chapters);
  // A manual of one type says nothing about the others: each entry is asked about them.
  const everything = !code || code.otherBuild || !run.plan.shared;

  const update: ManualUpdate = {
    at,
    changes: {
      list: { added: 0, changed: 0, removed: 0 },
      code: null,
      build: null,
      recheck: 0,
      places: 0,
      chapters: [],
      unplaced: [],
    },
    recheck: Object.fromEntries(changes.added.map((ref) => [ref, 'new' as const])),
    before: {},
    extras: [],
    lastExtra: Math.max(
      run.update?.lastExtra ?? 0,
      ...[...run.extras, ...(run.update?.extras ?? [])].map(({ id }) => Number(id.slice(1))),
      0
    ),
    places: await placesNow(run, context),
    seen: {},
    removed: changes.removed.map((ref) => {
      const { title, text } = requirementText(run, ref);
      const owner = run.plan.modules.find((module) => refsOf(run, module).includes(ref));
      return {
        ref,
        title: text && !title.includes(text) ? `${title}: ${text}`.slice(0, 300) : title,
        module: owner?.name ?? '',
      };
    }),
    emptied: [],
    placed: false,
    asked: false,
  };
  const next: ManualRun = {
    version: 1,
    created_at: run.created_at,
    plan: planNow(run, input, list, changes, ids),
    list,
    results: {},
    units_done: [],
    extras: [],
    confirm: null,
    decisions: run.decisions ? {} : null,
    outline: outlineOf(chapters),
    chapters: byIdNow(ids, run.chapters),
    ...(run.removed_with ? { removed_with: idsNow(ids, run.removed_with) } : {}),
    written: {},
    // The manual of before is not this run's to overwrite.
    outputs: {},
    built: null,
    update,
  };

  // Answers whose entry and code are the same stay; the others are kept aside to compare with.
  const answered = [...changes.refs].flatMap(([before, now]) => (run.results[before] ? [{ before, now }] : []));
  const results = answered.map(({ before }) => run.results[before]);
  const extrasBefore = run.extras;
  const evidence = everything
    ? [...results, ...extrasBefore].map((): null => null)
    : await evidenceNow([...results, ...extrasBefore], { code, compiled });
  const setAside = (ref: string, before: string, reason: 'list' | 'code' | 'open' | 'types') => {
    const earlier = run.update?.before[before];
    const result = run.results[before] ?? earlier?.result;
    const decision: Decision | undefined = run.decisions?.[before] ?? earlier?.decision;
    update.recheck[ref] = reason;
    if (result || decision) {
      const requirement = run.results[before] || !earlier ? requirementText(run, before).text : earlier.requirement;
      update.before[ref] = { ...(result ? { result } : {}), ...(decision ? { decision } : {}), requirement };
    }
  };
  answered.forEach(({ before, now }, index) => {
    const found = evidence[index];
    if (changes.changed.has(now)) return setAside(now, before, 'list');
    if (!found) return setAside(now, before, run.plan.shared ? 'code' : 'types');
    next.results[now] = { ...results[index], evidence: found };
    if (run.decisions?.[before]) next.decisions![now] = run.decisions[before];
  });
  const openBefore = new Set(
    checkUnits(run)
      .filter(({ id }) => !run.units_done.includes(id))
      .flatMap(({ refs, unsupported }) => [...refs, ...unsupported])
  );
  // What the list calls not supported has no answer of its own: only for other code it is looked at again.
  const inPlan = new Set(
    checkUnits({ ...next, update: undefined }).flatMap(({ refs, unsupported }) =>
      everything ? [...refs, ...unsupported] : refs
    )
  );
  for (const [before, now] of changes.refs) {
    if (next.results[now] || update.recheck[now]) continue;
    if (changes.changed.has(now)) setAside(now, before, 'list');
    else if (openBefore.has(before) || inPlan.has(now)) setAside(now, before, 'open');
    // A struck-out entry the user wanted has a decision and no answer.
    else if (run.decisions?.[before]) next.decisions![now] = run.decisions[before];
  }

  // What the code has beyond the list: the new list may have caught up with it.
  const isNew = new Set([...changes.added, ...changes.changed]);
  const grown = (module: string, table: string | undefined) => {
    const owner = next.plan.modules.find(({ name }) => name === module);
    const refs = owner ? refsOf(next, owner) : [];
    return refs.some((ref) => isNew.has(ref) && (table ? ref.startsWith(`${table}:`) : !ref.includes(':')));
  };
  /** An extra feature with the refs of the new list; null when its entry is checked instead. */
  const movedExtra = (extra: ExtraFeature): ExtraFeature | null => {
    const ref = extra.ref && changes.refs.get(extra.ref);
    const after = extra.row && changes.refs.get(extra.row.after);
    // Its entry is supported now, or gone.
    if (extra.ref && (!ref || list.items.some((item) => item.ref === ref && item.supported !== false))) return null;
    const { ref: _ref, row, ...rest } = extra;
    return { ...rest, ...(ref ? { ref } : {}), ...(row && after ? { row: { ...row, after } } : {}) };
  };
  extrasBefore.forEach((extra, index) => {
    const moved = movedExtra(extra);
    if (!moved) return;
    const { row } = extra;
    const after = moved.row?.after;
    const found = evidence[answered.length + index];
    const place = after?.split(':')[0] ?? (row ? changes.tables.get(row.after.split(':')[0]) : undefined);
    if (found && Boolean(row) === Boolean(after) && !grown(extra.module, place)) {
      next.extras.push({ ...moved, evidence: found });
      if (run.decisions?.[extra.id]) next.decisions![extra.id] = run.decisions[extra.id];
      return;
    }
    update.extras.push(moved);
    const decision = run.decisions?.[extra.id];
    if (decision) update.before[extra.id] = { decision, requirement: '' };
  });
  // Those an update before this one had not asked about again.
  for (const unit of run.update ? checkUnits(run) : []) {
    if (run.units_done.includes(unit.id)) continue;
    for (const extra of unit.extras) {
      const moved = movedExtra(extra);
      if (!moved || [...next.extras, ...update.extras].some(({ id }) => id === extra.id)) continue;
      update.extras.push(moved);
      const earlier = run.update!.before[extra.id];
      if (earlier) update.before[extra.id] = earlier;
    }
  }

  if (context.guides) {
    await carryAnswers(run, next, {
      chapters: ids,
      refs: changes.refs,
      plan: context.guides,
      evidenceNow: async (answers) =>
        everything ? answers.map((): null => null) : evidenceNow(answers, { code, compiled }),
    });
  }

  // What else there is was asked once: it is asked again for other code, and where nobody answered it yet.
  if (isFromCode(next.plan)) {
    const all = everything || !isFromCode(run.plan);
    const open = isRestAnswered(run) ? [] : idsNow(ids, run.rest ?? []);
    next.rest = all ? chaptersWithoutBeyond(next.guides ?? {}) : open;
  }

  const seenBefore = run.update && !run.update.asked ? Object.entries(run.update.seen) : null;
  for (const [ref, mark] of seenBefore ?? Object.entries(differenceMarks(run))) {
    const now = /^[EQ]/.test(ref) ? ref : changes.refs.get(ref);
    if (now) update.seen[now] = mark;
  }

  run.plan.modules.forEach((module, index) => {
    const now = next.plan.modules[index];
    const text = run.written[module.chapter];
    if (text) next.written[now.chapter] = textNow(run, next, [module, now], text, changes);
    const had = refsOf(run, module).length > 0;
    const has = refsOf(next, now).length > 0 || [...next.extras, ...update.extras].some((e) => e.module === now.name);
    if (run.update?.emptied.includes(module.chapter)) {
      // The update before this one took the chapter out: the user has not agreed yet, or it has entries again.
      if (has) delete next.chapters[now.chapter];
      else if (!run.update.asked) update.emptied.push(now.chapter);
    } else if (had && !has && next.chapters[now.chapter] === undefined) {
      update.emptied.push(now.chapter);
      next.chapters[now.chapter] = 'delete';
    }
  });

  update.changes = {
    list: { added: changes.added.length, changed: changes.changed.size, removed: changes.removed.length },
    code: code ? code.files.length : null,
    build: buildBefore !== null && build !== buildBefore ? { before: buildBefore, now: build } : null,
    recheck: 0,
    places: update.places.length,
    chapters: [],
    unplaced: [],
    ...(run.plan.shared ? {} : { types: true as const }),
  };
  return next;
}

/** How much an update looks at again, once everything has its place. */
export function countRecheck(
  run: ManualRun,
  chapters: readonly Chapter[],
  labelOf: (chapter: Chapter) => string
): Pick<ManualChanges, 'recheck' | 'chapters'> {
  const units = checkUnits(run);
  const concerned = new Set(units.map(({ module }) => module.chapter));
  // A chapter that covered something the list no longer has is written again without any check.
  for (const [chapter, text] of Object.entries(run.written)) if (text.gone?.length) concerned.add(chapter);
  return {
    recheck: units.reduce(
      (sum, { refs, unsupported, extras, questions }) =>
        sum + refs.length + unsupported.length + extras.length + questions.length,
      0
    ),
    chapters: chapters.filter(({ id }) => concerned.has(id)).map(labelOf),
  };
}

const answerOf = (result: CheckResult | undefined): string =>
  result
    ? JSON.stringify([
        result.verdict,
        result.value,
        result.cells ?? {},
        result.note,
        ...(result.types ? [result.types] : []),
      ])
    : '';

/** Gives entries that were checked again with the same outcome the decision they had. */
export function restoreDecisions(run: ManualRun, refs: readonly string[]): void {
  if (!run.decisions || !run.update) return;
  for (const ref of refs) {
    delete run.decisions[ref];
    const earlier = run.update.before[ref];
    if (!earlier?.decision) continue;
    const extra = run.extras.find(({ id }) => id === ref);
    const holds = extra
      ? run.update.extras.some(({ id, text }) => id === ref && text === extra.text)
      : requirementText(run, ref).text === earlier.requirement &&
        answerOf(earlier.result) === answerOf(run.results[ref]);
    if (holds) run.decisions[ref] = earlier.decision;
  }
}
