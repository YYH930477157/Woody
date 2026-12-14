/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ipcBridge } from '@/common';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { buildHandoffBoard, handoffProgress, type HandoffProgress, type HandoffTeamBoard } from './handoffProgress';

/** How long event-driven reloads of one team wait for further events. */
const RELOAD_DELAY_MS = 400;

type TeamProgressState = { failed: true } | { failed: false; board: HandoffTeamBoard };

/** Context value shared by pages that own a todo list down to each todo row. */
export type HandoffProgressContextValue = {
  progress: ReadonlyMap<string, HandoffProgress>;
  onOpen: (item: ITodoItem) => void;
};

const HandoffProgressContext = createContext<HandoffProgressContextValue | null>(null);

/** Provides live handoff progress and click navigation to descendant todo rows. */
export const HandoffProgressProvider = HandoffProgressContext.Provider;

/** Reads handoff progress provided by an ancestor todo page when not passed via props. */
export function useHandoffProgressContext(): HandoffProgressContextValue | null {
  return useContext(HandoffProgressContext);
}

/**
 * Loads live team batches, tasks and pending questions for open handed-off todos,
 * refreshing whenever a tracked team's batches, tasks or questions change. Failures for one team
 * leave that team's todos at `waitingLead` and never throw.
 */
export function useHandoffProgress(todos: ReadonlyArray<ITodoItem>): Map<string, HandoffProgress> {
  const [stateByTeam, setStateByTeam] = useState<Map<string, TeamProgressState>>(() => new Map());
  const mountedRef = useRef(true);
  const epochByTeamRef = useRef<Map<string, number>>(new Map());

  const { teamIds, signature } = useMemo(() => {
    const ids = new Set<string>();
    const parts: string[] = [];
    for (const todo of todos) {
      if (todo.status === 'done' || !todo.handoff?.team_id) continue;
      ids.add(todo.handoff.team_id);
      parts.push(`${todo.id}:${todo.handoff.team_id}:${todo.handoff.at}:${todo.handoff.requirement_key ?? ''}`);
    }
    return { teamIds: [...ids].toSorted(), signature: parts.toSorted().join('|') };
  }, [todos]);

  const trackedTeamsRef = useRef<Set<string>>(new Set());
  trackedTeamsRef.current = new Set(teamIds);

  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  useEffect(() => {
    mountedRef.current = true;
    const timers = timersRef.current;
    return () => {
      mountedRef.current = false;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const loadTeam = useCallback(async (teamId: string) => {
    const listBatches = ipcBridge.team?.listBatches?.invoke;
    const listQuestions = ipcBridge.team?.listQuestions?.invoke;
    const listTasks = ipcBridge.team?.listTasks?.invoke;
    if (!listBatches || !listQuestions || !listTasks) return;

    const epoch = (epochByTeamRef.current.get(teamId) ?? 0) + 1;
    epochByTeamRef.current.set(teamId, epoch);

    try {
      // `listQuestions` returns only pending questions; answered/dismissed/cancelled leave the list.
      // Tasks: the newest 500, the same window the team page works with.
      const [batches, questions, tasks] = await Promise.all([
        listBatches({ team_id: teamId }),
        listQuestions({ team_id: teamId }),
        listTasks({ team_id: teamId }),
      ]);
      if (!mountedRef.current || epochByTeamRef.current.get(teamId) !== epoch) return;
      const board = buildHandoffBoard({
        batches: Array.isArray(batches) ? batches : [],
        tasks: Array.isArray(tasks) ? tasks : [],
        questions: Array.isArray(questions) ? questions : [],
      });
      setStateByTeam((prev) => new Map(prev).set(teamId, { failed: false, board }));
    } catch {
      if (!mountedRef.current || epochByTeamRef.current.get(teamId) !== epoch) return;
      setStateByTeam((prev) => {
        const next = new Map(prev);
        next.set(teamId, { failed: true });
        return next;
      });
    }
  }, []);

  useEffect(() => {
    for (const teamId of trackedTeamsRef.current) {
      void loadTeam(teamId);
    }
  }, [signature, loadTeam]);

  // A busy team fires many task events in a row; reload once they settle.
  const scheduleLoad = useCallback(
    (teamId: string) => {
      if (!trackedTeamsRef.current.has(teamId)) return;
      const timers = timersRef.current;
      const pending = timers.get(teamId);
      if (pending) clearTimeout(pending);
      timers.set(
        teamId,
        setTimeout(() => {
          timers.delete(teamId);
          void loadTeam(teamId);
        }, RELOAD_DELAY_MS)
      );
    },
    [loadTeam]
  );

  const hasTrackedTeams = teamIds.length > 0;
  useEffect(() => {
    if (!hasTrackedTeams) return;
    const unsubs: Array<() => void> = [];
    const onBatchChanged = ipcBridge.team?.batchChanged?.on;
    if (onBatchChanged) {
      unsubs.push(
        onBatchChanged((batch) => {
          scheduleLoad(batch.team_id);
        })
      );
    }
    const onTaskChanged = ipcBridge.team?.taskChanged?.on;
    if (onTaskChanged) {
      unsubs.push(
        onTaskChanged((event) => {
          scheduleLoad(event.team_id);
        })
      );
    }
    const onQuestionChanged = ipcBridge.team?.questionChanged?.on;
    if (onQuestionChanged) {
      unsubs.push(
        onQuestionChanged((event) => {
          scheduleLoad(event.team_id);
        })
      );
    }
    const onReconnected = ipcBridge.realtime?.reconnected?.on;
    if (onReconnected) {
      unsubs.push(
        onReconnected(() => {
          for (const teamId of trackedTeamsRef.current) scheduleLoad(teamId);
        })
      );
    }
    return () => {
      unsubs.forEach((unsubscribe) => unsubscribe());
    };
  }, [hasTrackedTeams, scheduleLoad]);

  return useMemo(() => {
    const map = new Map<string, HandoffProgress>();
    for (const todo of todos) {
      if (todo.status === 'done' || !todo.handoff?.team_id) continue;
      const entry = stateByTeam.get(todo.handoff.team_id);
      if (!entry) continue;
      if (!('board' in entry)) {
        map.set(todo.id, { kind: 'waitingLead' });
        continue;
      }
      const progress = handoffProgress(todo, entry.board);
      if (progress) map.set(todo.id, progress);
    }
    return map;
  }, [todos, stateByTeam]);
}
