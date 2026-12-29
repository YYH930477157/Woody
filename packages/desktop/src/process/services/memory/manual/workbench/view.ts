/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** A manual run as the workbench shows it: how far it is, and what the user decides. */

import type { ManualListInfo, ManualQuestions, ManualView } from '@/common/types/todo/manualRun';
import { checkUnits } from '../checks';
import {
  chaptersToDecide,
  differenceMap,
  differences,
  evidenceText,
  foundFor,
  newDifferences,
  outcomeOf,
  type Difference,
  undecided,
  waitsForUser,
  writtenModules,
} from '../confirmation';
import type { WordFile } from '../office/template';
import { chapterLabel, namelessOf, notCovered } from '../texts';
import type { ManualRun, RequirementList } from '../types';
import { changedSince } from '../writing';

export function viewOf(run: ManualRun): ManualView {
  const units = checkUnits(run);
  const chapters = writtenModules(run);
  const known = differenceMap(run);
  const settled = chapters.filter((module) => {
    const text = run.written[module.chapter];
    return (
      text && !text.gone?.length && !Array.isArray(text.review) && changedSince(run, module, text, known).length === 0
    );
  });
  const verdicts: Record<string, number> = {};
  for (const { verdict } of Object.values(run.results)) verdicts[verdict] = (verdicts[verdict] ?? 0) + 1;
  if (run.extras.length) verdicts.extra = run.extras.length;
  return {
    output: run.plan.output,
    list: run.plan.list,
    types: run.plan.types,
    only: run.plan.only ?? [],
    placed: !run.update || run.update.placed,
    checked: { done: units.filter((unit) => run.units_done.includes(unit.id)).length, total: units.length },
    written: { done: settled.length, total: chapters.length },
    verdicts,
    differences: differences(run).length,
    undecided: undecided(run).length,
    decided: !waitsForUser(run),
    not_covered: notCovered(run),
    nameless: namelessOf(run),
    confirm: run.confirm,
    build: run.plan.build ?? null,
    sheet: run.plan.sheet ?? null,
    update: run.update?.changes ?? null,
    cover: [...run.plan.cover, ...(run.built?.cover_left ?? []).map((text) => ({ from: text, to: text }))],
    built: run.built ?? null,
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
  const urgency = ({ ref, suggested }: { ref: string; suggested: unknown }) =>
    (fresh.has(ref) ? 0 : 2) + Number(suggested !== null);
  return {
    differences: differences(run)
      .toSorted((a, b) => urgency(a) - urgency(b))
      .map(({ evidence, ...difference }) => ({
        ...difference,
        evidence: evidenceText(evidence),
        ...foundFor(run, difference.ref, difference.actual),
        writes: writesFor(run, { evidence, ...difference }, known),
        decision: run.decisions?.[difference.ref] ?? null,
        isNew: fresh.has(difference.ref),
      })),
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
  types: [...new Set(list.tables.flatMap((table) => table.marks))],
});
