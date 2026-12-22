/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** A manual run as the workbench shows it: how far it is, and what the user decides. */

import type { ManualListInfo, ManualQuestions, ManualView } from '@/common/types/todo/manualRun';
import { checkUnits } from '../checking';
import { differences, evidenceText, undecided, writtenModules } from '../confirmation';
import { LABEL_LEVELS } from '../office/sources';
import type { WordFile } from '../office/template';
import { chapterLabel, namelessOf, notCovered } from '../texts';
import type { ManualRun, RequirementList } from '../types';

export function viewOf(run: ManualRun): ManualView {
  const units = checkUnits(run);
  const chapters = writtenModules(run);
  const settled = chapters.filter(({ chapter }) => {
    const text = run.written[chapter];
    return text && !text.changed?.length && !Array.isArray(text.review);
  });
  const verdicts: Record<string, number> = {};
  for (const { verdict } of Object.values(run.results)) verdicts[verdict] = (verdicts[verdict] ?? 0) + 1;
  if (run.extras.length) verdicts.extra = run.extras.length;
  return {
    output: run.plan.output,
    list: run.plan.list,
    types: run.plan.types,
    checked: { done: units.filter((unit) => run.units_done.includes(unit.id)).length, total: units.length },
    written: { done: settled.length, total: chapters.length },
    verdicts,
    differences: differences(run).length,
    undecided: undecided(run).length,
    decided: run.decisions !== null,
    not_covered: notCovered(run),
    nameless: namelessOf(run),
    confirm: run.confirm,
    built: run.built ?? null,
  };
}

export function questionsOf(run: ManualRun, word: WordFile): ManualQuestions {
  const modules = new Map(run.plan.modules.map((module) => [module.chapter, module.name]));
  const byHand = new Set(run.plan.by_hand);
  return {
    differences: differences(run)
      .toSorted((a, b) => Number(a.suggested !== null) - Number(b.suggested !== null))
      .map(({ evidence, ...difference }) => ({
        ...difference,
        evidence: evidenceText(evidence),
        decision: run.decisions?.[difference.ref] ?? null,
      })),
    chapters: word.chapters
      .filter((chapter) => chapter.level <= LABEL_LEVELS || modules.has(chapter.id))
      .map((chapter) => ({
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
  types: [...new Set(list.tables.flatMap((table) => table.marks))],
});
