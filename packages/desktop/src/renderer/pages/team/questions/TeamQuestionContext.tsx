/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ITeamUserQuestion } from '@/common/types/team/teamTypes';
import { emptyDraft, type QuestionDraft } from './answers';
import { useTeamQuestions, type TeamQuestions } from './useTeamQuestions';

export type TeamQuestionContextValue = TeamQuestions & {
  nameOf: (slotId: string) => string;
  /** The question set currently expanded (not postponed), if any. */
  shown: ITeamUserQuestion | undefined;
  /** Whether a specific question is collapsed ("answer later"). */
  isPostponed: (questionId: string) => boolean;
  /** Collapse/hide the question without answering; the question stays pending. */
  later: (question: ITeamUserQuestion) => void;
  /** Expand a postponed question again. */
  reopen: (question: ITeamUserQuestion) => void;
  /** Register an active inline host (PendingQuestionBar above SendBox) for a slot. */
  registerInlineHost: (slotId: string) => () => void;
  /** True when the asking slot currently has an active inline host mounted on screen. */
  hasInlineHost: (slotId: string) => boolean;
  /** Read persisted unsent drafts for a question (survives collapse / tab switches). */
  getDrafts: (question: ITeamUserQuestion) => QuestionDraft[];
  /** Update unsent drafts for a question. */
  setDrafts: (questionId: string, drafts: QuestionDraft[]) => void;
  /** Clear stored drafts and page state after send / dismiss. */
  clearDrafts: (questionId: string) => void;
  /** Read the current question page index for multi-question sets. */
  getPage: (questionId: string) => number;
  /** Update the current question page index for multi-question sets. */
  setPage: (questionId: string, page: number) => void;
};

const TeamQuestionContext = createContext<TeamQuestionContextValue | null>(null);

/**
 * One team's pending questions, inline-host tracking, and draft persistence.
 * When the asking member's chat is active on screen, PendingQuestionBar renders
 * the paged question card directly above the SendBox (zero overlap with messages).
 * TeamQuestionDialog acts as a non-blocking fallback when no inline host is active.
 */
export const TeamQuestionProvider: React.FC<{
  team_id: string;
  nameOf: (slotId: string) => string;
  children: React.ReactNode;
}> = ({ team_id, nameOf, children }) => {
  const { questions, answer, dismiss } = useTeamQuestions(team_id, nameOf);
  const [postponed, setPostponed] = useState<ReadonlySet<string>>(() => new Set());
  const [inlineHostCounts, setInlineHostCounts] = useState<Record<string, number>>({});
  const draftsRef = useRef<Map<string, QuestionDraft[]>>(new Map());
  const pagesRef = useRef<Map<string, number>>(new Map());

  // Forget postponements and cached drafts of questions that are gone.
  useEffect(() => {
    const live = new Set(questions.map((question) => question.id));
    setPostponed((prev) => {
      const next = new Set([...prev].filter((id) => live.has(id)));
      return next.size === prev.size ? prev : next;
    });
    for (const id of draftsRef.current.keys()) {
      if (!live.has(id)) draftsRef.current.delete(id);
    }
    for (const id of pagesRef.current.keys()) {
      if (!live.has(id)) pagesRef.current.delete(id);
    }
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

  const isPostponed = useCallback((questionId: string) => postponed.has(questionId), [postponed]);

  const registerInlineHost = useCallback((slotId: string) => {
    setInlineHostCounts((prev) => ({ ...prev, [slotId]: (prev[slotId] ?? 0) + 1 }));
    return () => {
      setInlineHostCounts((prev) => {
        const nextCount = (prev[slotId] ?? 1) - 1;
        if (nextCount <= 0) {
          const { [slotId]: _removed, ...rest } = prev;
          return rest;
        }
        return { ...prev, [slotId]: nextCount };
      });
    };
  }, []);

  const hasInlineHost = useCallback((slotId: string) => (inlineHostCounts[slotId] ?? 0) > 0, [inlineHostCounts]);

  const getDrafts = useCallback((question: ITeamUserQuestion): QuestionDraft[] => {
    const cached = draftsRef.current.get(question.id);
    if (cached && cached.length === question.questions.length) return cached;
    return question.questions.map(emptyDraft);
  }, []);

  const setDrafts = useCallback((questionId: string, drafts: QuestionDraft[]) => {
    draftsRef.current.set(questionId, drafts);
  }, []);

  const clearDrafts = useCallback((questionId: string) => {
    draftsRef.current.delete(questionId);
    pagesRef.current.delete(questionId);
  }, []);

  const getPage = useCallback((questionId: string): number => pagesRef.current.get(questionId) ?? 0, []);

  const setPage = useCallback((questionId: string, page: number) => {
    pagesRef.current.set(questionId, page);
  }, []);

  const shown = questions.find((question) => !postponed.has(question.id));

  const value = useMemo(
    () => ({
      questions,
      answer,
      dismiss,
      nameOf,
      shown,
      isPostponed,
      later,
      reopen,
      registerInlineHost,
      hasInlineHost,
      getDrafts,
      setDrafts,
      clearDrafts,
      getPage,
      setPage,
    }),
    [
      questions,
      answer,
      dismiss,
      nameOf,
      shown,
      isPostponed,
      later,
      reopen,
      registerInlineHost,
      hasInlineHost,
      getDrafts,
      setDrafts,
      clearDrafts,
      getPage,
      setPage,
    ]
  );
  return <TeamQuestionContext.Provider value={value}>{children}</TeamQuestionContext.Provider>;
};

/** The team's questions, or null outside a team page. */
export const useTeamQuestionContext = (): TeamQuestionContextValue | null => useContext(TeamQuestionContext);
