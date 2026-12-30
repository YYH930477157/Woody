/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The checklists of a manual when it is brought to a new list or new code: answers that still hold stay. */

import type { CheckResult, ChapterGuide, Evidence, GuideAnswer, ManualModule, ManualRun } from '../types';

/** The checklists for the chapters as they are now; lines that were there `before` keep their numbers. */
export type PlanGuides = (
  modules: readonly ManualModule[],
  before: Record<string, ChapterGuide>
) => Record<string, ChapterGuide>;

export type EvidenceNow = (
  answers: { evidence: Evidence[]; searched: string[]; verdict: CheckResult['verdict'] }[]
) => Promise<(Evidence[] | null)[]>;

const VERDICT_OF = { told: 'match', none: 'missing', hardware: 'cannot_tell', unclear: 'cannot_tell' } as const;

/** Fills in the checklists and answers of `next`, whose plan, entries and extra features are ready. */
export async function carryAnswers(
  run: ManualRun,
  next: ManualRun,
  context: {
    /** Chapter ids and refs of before with those of now. */
    chapters: ReadonlyMap<string, string>;
    refs: ReadonlyMap<string, string>;
    plan: PlanGuides;
    evidenceNow: EvidenceNow;
  }
): Promise<void> {
  if (!run.guides) return;
  const update = next.update!;
  const before = Object.fromEntries(
    Object.entries(run.guides).flatMap(([id, guide]) =>
      context.chapters.has(id) ? [[context.chapters.get(id)!, guide]] : []
    )
  );
  next.guides = context.plan(next.plan.modules, before);
  next.answers = {};
  update.questions = {};
  /** The entries an answer points to as they are now; null when one is gone or looked at again. */
  const refsNow = (refs: readonly string[]): string[] | null => {
    const now = refs.map((ref) =>
      ref.startsWith('E') ? next.extras.find(({ id }) => id === ref)?.id : context.refs.get(ref)
    );
    return now.every((ref) => ref !== undefined && !update.recheck[ref]) ? (now as string[]) : null;
  };
  const known = new Set(Object.values(before).flatMap(({ questions }) => questions.map(({ id }) => id)));
  const questions = Object.values(next.guides).flatMap((guide) => guide.questions);
  const given = questions.flatMap(({ id }) =>
    known.has(id) ? (run.answers?.[id] ?? []).map((answer) => ({ id, answer })) : []
  );
  const evidence = await context.evidenceNow(
    given.map(({ answer }) => ({ ...answer, verdict: VERDICT_OF[answer.state] }))
  );
  for (const { id, each } of questions) {
    const answers = given.flatMap((entry, index): (GuideAnswer | null)[] => {
      if (entry.id !== id) return [];
      const { answer } = entry;
      const refs = refsNow(answer.refs);
      // One that only points to entries holds as long as they do.
      const found = answer.evidence.length === 0 && answer.refs.length > 0 ? [] : evidence[index];
      return [refs && found ? { ...answer, refs, evidence: found } : null];
    });
    const decision = known.has(id) ? (run.decisions?.[id] ?? run.update?.before[id]?.decision) : undefined;
    // A point below something the product still does not have is asked of nothing.
    const [group] = (each && next.answers[each]) || [];
    const isSettled = Boolean(group && !group.names?.length);
    if (isSettled || (answers.length > 0 && answers.every((answer) => answer !== null))) {
      next.answers[id] = answers;
      if (decision && next.decisions) next.decisions[id] = decision;
    } else {
      update.questions[id] = known.has(id) ? (run.answers?.[id] ?? run.update?.questions?.[id] ?? []) : [];
      if (decision) update.before[id] = { decision, requirement: '' };
    }
  }
}
