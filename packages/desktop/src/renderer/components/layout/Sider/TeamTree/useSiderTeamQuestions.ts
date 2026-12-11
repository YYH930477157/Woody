/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { ITeamQuestionChangedEvent, ITeamUserQuestion, TTeam } from '@/common/types/team/teamTypes';
import { removeStack } from '@/renderer/utils/common';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type TeamQuestionSummary = {
  slotIds: ReadonlySet<string>;
  count: number;
};

export type SiderTeamQuestions = {
  byTeam: ReadonlyMap<string, TeamQuestionSummary>;
  getTeamQuestions: (team_id: string) => TeamQuestionSummary;
};

const EMPTY_SLOT_IDS: ReadonlySet<string> = new Set();
const EMPTY_TEAM_QUESTIONS: TeamQuestionSummary = { slotIds: EMPTY_SLOT_IDS, count: 0 };

const summarizeQuestions = (rows: readonly ITeamUserQuestion[]): TeamQuestionSummary => {
  const slotIds = new Set<string>();
  for (const question of rows) {
    if (question.slot_id) {
      slotIds.add(question.slot_id);
    }
  }
  return { slotIds, count: rows.length };
};

/**
 * Loads open `team_ask_user` questions for each sidebar team and keeps them live
 * via `team.questionChanged` and `realtime.reconnected` without polling.
 */
export function useSiderTeamQuestions(teams: TTeam[]): SiderTeamQuestions {
  const teamSignature = teams
    .map((team) => team.id)
    .toSorted()
    .join('|');
  const knownTeamIdsRef = useRef(new Set<string>());
  const mountedRef = useRef(false);
  const nextRequestSequenceRef = useRef(0);
  const requestSequenceByTeamRef = useRef(new Map<string, number>());
  const [questionsByTeam, setQuestionsByTeam] = useState<Map<string, TeamQuestionSummary>>(() => new Map());

  knownTeamIdsRef.current = new Set(teams.map((team) => team.id));

  const reloadTeam = useCallback(async (team_id: string): Promise<void> => {
    if (!ipcBridge.team.listQuestions?.invoke) return;
    const requestSequence = ++nextRequestSequenceRef.current;
    requestSequenceByTeamRef.current.set(team_id, requestSequence);

    try {
      const rows = await ipcBridge.team.listQuestions.invoke({ team_id });
      if (
        !mountedRef.current ||
        !knownTeamIdsRef.current.has(team_id) ||
        requestSequenceByTeamRef.current.get(team_id) !== requestSequence
      ) {
        return;
      }

      const summary = summarizeQuestions(rows ?? []);
      setQuestionsByTeam((current) => {
        if (summary.count === 0) {
          if (!current.has(team_id)) return current;
          const next = new Map(current);
          next.delete(team_id);
          return next;
        }
        const next = new Map(current);
        next.set(team_id, summary);
        return next;
      });
    } catch {
      // Keep the last known question state when loading fails.
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const handleQuestionChanged = (event: ITeamQuestionChangedEvent) => {
      if (!mountedRef.current || !knownTeamIdsRef.current.has(event.team_id)) return;
      void reloadTeam(event.team_id);
    };

    const handleReconnected = () => {
      for (const team_id of knownTeamIdsRef.current) {
        void reloadTeam(team_id);
      }
    };

    const unsubscribes: Array<() => void> = [];
    if (ipcBridge.team.questionChanged?.on) {
      unsubscribes.push(ipcBridge.team.questionChanged.on(handleQuestionChanged));
    }
    if (ipcBridge.realtime?.reconnected?.on) {
      unsubscribes.push(ipcBridge.realtime.reconnected.on(handleReconnected));
    }

    return removeStack(...unsubscribes);
  }, [reloadTeam]);

  useEffect(() => {
    const knownTeamIds = knownTeamIdsRef.current;
    for (const team_id of requestSequenceByTeamRef.current.keys()) {
      if (!knownTeamIds.has(team_id)) requestSequenceByTeamRef.current.delete(team_id);
    }

    setQuestionsByTeam((current) => {
      const removedTeamIds = Array.from(current.keys()).filter((team_id) => !knownTeamIds.has(team_id));
      if (removedTeamIds.length === 0) return current;
      const next = new Map(current);
      removedTeamIds.forEach((team_id) => next.delete(team_id));
      return next;
    });

    for (const team_id of knownTeamIds) {
      void reloadTeam(team_id);
    }
  }, [reloadTeam, teamSignature]);

  const getTeamQuestions = useCallback(
    (team_id: string): TeamQuestionSummary => questionsByTeam.get(team_id) ?? EMPTY_TEAM_QUESTIONS,
    [questionsByTeam]
  );

  return useMemo(
    () => ({
      byTeam: questionsByTeam,
      getTeamQuestions,
    }),
    [questionsByTeam, getTeamQuestions]
  );
}
