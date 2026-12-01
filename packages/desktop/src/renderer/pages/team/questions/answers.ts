/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ITeamQuestionPrompt } from '@/common/types/team/teamTypes';

/** What the user has picked and typed for one question. */
export type QuestionDraft = { picked: string[]; custom: string };

export const emptyDraft = (): QuestionDraft => ({ picked: [], custom: '' });

/** Picked labels, then the typed text when there is any. */
export const draftAnswer = (draft: QuestionDraft): string[] => {
  const custom = draft.custom.trim();
  return custom ? [...draft.picked, custom] : [...draft.picked];
};

/** One answer list per question, in question order (empty = unanswered). */
export const toAnswers = (drafts: QuestionDraft[]): string[][] => drafts.map(draftAnswer);

export const hasAnyAnswer = (drafts: QuestionDraft[]): boolean => drafts.some((draft) => draftAnswer(draft).length > 0);

/** Click on an option: toggles it for a multi-choice question, replaces the pick otherwise. */
export const togglePick = (prompt: ITeamQuestionPrompt, draft: QuestionDraft, label: string): QuestionDraft => {
  if (prompt.multiple) {
    const picked = draft.picked.includes(label)
      ? draft.picked.filter((value) => value !== label)
      : [...draft.picked, label];
    return { ...draft, picked };
  }
  return { ...draft, picked: draft.picked[0] === label ? [] : [label] };
};

/**
 * One single-choice question and nothing typed: clicking an option is the
 * whole answer, so it is sent right away.
 */
export const submitsOnClick = (questions: ITeamQuestionPrompt[], drafts: QuestionDraft[]): boolean =>
  questions.length === 1 && !questions[0].multiple && !(drafts[0]?.custom.trim() ?? '');
