/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** A manual run as the workbench shows it: how far it is, and what the user can look at. */

import type { ManualCover, ManualListInfo, ManualQuestions, ManualView } from '@/common/types/todo/manualRun';
import { checkUnits } from '../checks';
import {
  chaptersToDecide,
  differenceMap,
  differences,
  evidenceText,
  foundFor,
  newDifferences,
  outcomeOf,
  rowName,
  sortedDifferences,
  type Difference,
  worthALook,
  writtenModules,
} from '../confirmation';
import { coverLeft } from '../office/finalCheck';
import type { WordFile } from '../office/template';
import { tickColumns } from '../list';
import { chapterLabel, namelessOf, notCovered } from '../texts';
import { blanksIn, type ManualRun, type RequirementList } from '../types';
import { changedSince } from '../writing';

/** What the cover says, and the texts there that are still those of the template. */
const coverOf = (run: ManualRun, left: readonly string[]): ManualCover[] => [
  ...run.plan.cover,
  // A manual finished by an earlier version named the lines, not the blanks in them.
  ...[...new Set(left.flatMap((text) => (blanksIn(text).length ? blanksIn(text) : [text])))].map((text) => ({
    from: text,
    to: text,
    left: true,
  })),
];

/** The title of a chapter as the template had it at the start; ids are only their order there. */
const titleOf = (run: ManualRun, id: string): string =>
  /^\d+ (.*)$/.exec((run.outline?.[Number(id.slice(1)) - 1] ?? '').split('\n')[0])?.[1] ?? '';

const isQuestion = (ref: string): boolean => ref.startsWith('Q');

/** `edited`: somebody changed the finished file by hand. */
export function viewOf(run: ManualRun, edited = false): ManualView {
  const units = checkUnits(run);
  const chapters = writtenModules(run);
  const known = differenceMap(run);
  const settled = chapters.filter((module) => {
    const text = run.written[module.chapter];
    return (
      text && !text.gone?.length && !Array.isArray(text.review) && changedSince(run, module, text, known).length === 0
    );
  });
  const toLookAt = worthALook(run);
  const fresh = newDifferences(run);
  // Drafts of earlier versions still waited for decisions: they go on with what the code says.
  const isUnfinished = run.built?.draft && settled.length < chapters.length;
  const verdicts: Record<string, number> = {};
  for (const { verdict } of Object.values(run.results)) verdicts[verdict] = (verdicts[verdict] ?? 0) + 1;
  if (run.extras.length) verdicts.extra = run.extras.length;
  return {
    output: run.plan.output,
    list: run.plan.list,
    types: run.plan.shared ? run.plan.types : [],
    only: run.plan.only ?? [],
    placed: !run.update || run.update.placed,
    checked: { done: units.filter((unit) => run.units_done.includes(unit.id)).length, total: units.length },
    written: { done: settled.length, total: chapters.length },
    verdicts,
    differences: toLookAt.filter(({ ref }) => !isQuestion(ref)).length,
    fresh: toLookAt.filter(({ ref }) => !isQuestion(ref) && fresh.has(ref)).length,
    questions: toLookAt.filter(({ ref }) => isQuestion(ref) && !run.decisions?.[ref]).length,
    not_covered: notCovered(run),
    nameless: namelessOf(run),
    confirm: run.confirm,
    build: run.plan.build ?? null,
    sheet: run.plan.sheet ?? null,
    language: run.plan.language ?? null,
    update: run.update?.changes ?? null,
    cover: coverOf(run, run.built?.cover_left ?? []),
    built: isUnfinished ? null : (run.built ?? null),
    chapters: chapters
      .filter(({ chapter }) => run.written[chapter])
      .map(({ chapter, name }) => ({ id: chapter, title: titleOf(run, chapter) || name })),
    edited,
  };
}

/** The text the writer gets for each choice; empty for an entry that is left out. */
function writesFor(run: ManualRun, { ref, choices }: Difference, known: ReadonlyMap<string, Difference>) {
  return Object.fromEntries(
    choices
      .filter((choice) => choice !== 'value')
      .map((choice) => {
        const decided = { ...run, decisions: { ...run.decisions, [ref]: { choice, value: '' } } };
        const outcome = outcomeOf(decided, ref, known);
        return [choice, outcome.write ? outcome.text : ''];
      })
  );
}

export function questionsOf(run: ManualRun, word: WordFile): ManualQuestions {
  const modules = new Map(run.plan.modules.map((module) => [module.chapter, module.name]));
  const byHand = new Set(run.plan.by_hand);
  const fresh = newDifferences(run);
  const known = differenceMap(run);
  return {
    differences: sortedDifferences(run).map(({ evidence, ...difference }) => ({
      ...difference,
      title: [difference.title, rowName(run, difference.ref)].filter(Boolean).join(' · '),
      evidence: evidenceText(evidence),
      ...foundFor(run, difference.ref, difference.actual),
      writes: writesFor(run, { evidence, ...difference }, known),
      decision: run.decisions?.[difference.ref] ?? null,
      isNew: fresh.has(difference.ref),
    })),
    cover: coverOf(run, coverLeft(run, word)),
    emptied: word.chapters.filter(({ id }) => run.update?.emptied.includes(id)).map(chapterLabel),
    chapters: chaptersToDecide(run, word.chapters).map((chapter) => ({
      id: chapter.id,
      level: chapter.level,
      label: chapterLabel(chapter),
      source: modules.has(chapter.id) ? 'generated' : byHand.has(chapter.id) ? 'by_hand' : 'fixed',
      module: modules.get(chapter.id) ?? null,
      choice: run.chapters[chapter.id] ?? null,
    })),
  };
}

export const listInfoOf = (list: RequirementList & { candidates: string[] }): ManualListInfo => ({
  sheet: list.sheet,
  sheets: list.candidates,
  entries: list.items.length,
  modules: new Set(list.items.map((item) => item.module.trim()).filter(Boolean)).size,
  names: [
    ...new Set(
      list.items
        .filter(({ module, supported, struck }) => module.trim() && supported !== false && !struck)
        .map(({ module }) => module.trim())
    ),
  ],
  types: tickColumns(list.tables).types,
});
