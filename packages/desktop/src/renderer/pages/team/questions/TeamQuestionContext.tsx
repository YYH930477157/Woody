/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ITeamUserQuestion } from '@/common/types/team/teamTypes';
import { useTeamQuestions, type TeamQuestions } from './useTeamQuestions';

export type TeamQuestionContextValue = TeamQuestions & {
  nameOf: (slotId: string) => string;
  /** The question set the dialog shows, if any. */
  shown: ITeamUserQuestion | undefined;
  /** Close the dialog without answering; the question stays pending. */
  later: (question: ITeamUserQuestion) => void;
  /** Bring a postponed question back into the dialog. */
  reopen: (question: ITeamUserQuestion) => void;
};

const TeamQuestionContext = createContext<TeamQuestionContextValue | null>(null);

/**
 * One team's pending questions plus which one the dialog shows. A new
 * question opens the dialog by itself; "answer later" hides it until the user
 * reopens it from the bar above the asking member's send box.
 */
export const TeamQuestionProvider: React.FC<{
  team_id: string;
  nameOf: (slotId: string) => string;
  children: React.ReactNode;
}> = ({ team_id, nameOf, children }) => {
  const { questions, answer, dismiss } = useTeamQuestions(team_id, nameOf);
  const [postponed, setPostponed] = useState<ReadonlySet<string>>(() => new Set());

  // Forget postponements of questions that are gone.
  useEffect(() => {
    setPostponed((prev) => {
      const live = new Set(questions.map((question) => question.id));
      const next = new Set([...prev].filter((id) => live.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [questions]);

  const later = useCallback((question: ITeamUserQuestion) => {
    setPostponed((prev) => new Set(prev).add(question.id));
  }, []);
  const reopen = useCallback((question: ITeamUserQuestion) => {
    setPostponed((prev) => {
      const next = new Set(prev);
      next.delete(question.id);
      return next;
    });
  }, []);

  const shown = questions.find((question) => !postponed.has(question.id));
  const value = useMemo(
    () => ({ questions, answer, dismiss, nameOf, shown, later, reopen }),
    [questions, answer, dismiss, nameOf, shown, later, reopen]
  );
  return <TeamQuestionContext.Provider value={value}>{children}</TeamQuestionContext.Provider>;
};

/** The team's questions, or null outside a team page. */
export const useTeamQuestionContext = (): TeamQuestionContextValue | null => useContext(TeamQuestionContext);
