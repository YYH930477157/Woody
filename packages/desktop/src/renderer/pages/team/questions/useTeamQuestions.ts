/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Message } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { ITeamUserQuestion } from '@/common/types/team/teamTypes';

export type TeamQuestions = {
  /** Pending question sets, oldest first. */
  questions: ITeamUserQuestion[];
  /** Sends the answers; resolves false (after a toast) when they did not arrive. */
  answer: (question: ITeamUserQuestion, answers: string[][]) => Promise<boolean>;
  dismiss: (question: ITeamUserQuestion) => Promise<boolean>;
};

const without = (record: Record<string, ITeamUserQuestion>, id: string): Record<string, ITeamUserQuestion> => {
  if (!(id in record)) return record;
  const next = { ...record };
  delete next[id];
  return next;
};

/**
 * Tracks the questions a team's members are waiting on. Loads them once per
 * team and on realtime reconnect, then follows `team.questionChanged`.
 */
export function useTeamQuestions(team_id: string, nameOf: (slotId: string) => string): TeamQuestions {
  const { t } = useTranslation();
  const [byId, setById] = useState<Record<string, ITeamUserQuestion>>({});
  const byIdRef = useRef(byId);
  byIdRef.current = byId;
  // Read through refs so a new `t`/`nameOf` identity never resubscribes and
  // resets the list.
  const tRef = useRef(t);
  tRef.current = t;
  const nameOfRef = useRef(nameOf);
  nameOfRef.current = nameOf;
  const epochRef = useRef(0);

  const load = useCallback(async () => {
    const epoch = ++epochRef.current;
    try {
      const rows = await ipcBridge.team.listQuestions.invoke({ team_id });
      if (epoch !== epochRef.current) return;
      setById(Object.fromEntries((rows ?? []).map((question) => [question.id, question])));
    } catch (error) {
      console.warn('[useTeamQuestions] question load failed', error);
    }
  }, [team_id]);

  useEffect(() => {
    setById({});
    void load();
    const unsubs = [
      ipcBridge.team.questionChanged.on((event) => {
        if (event.team_id !== team_id) return;
        const question = event.question;
        if (event.change === 'asked') {
          setById((prev) => ({ ...prev, [question.id]: question }));
          return;
        }
        if (event.change === 'cancelled' && byIdRef.current[question.id]) {
          Message.info(tRef.current('team.question.cancelled', { name: nameOfRef.current(question.slot_id) }));
        }
        setById((prev) => without(prev, question.id));
      }),
      ipcBridge.realtime.reconnected.on(() => {
        void load();
      }),
    ];
    return () => unsubs.forEach((unsubscribe) => unsubscribe());
  }, [team_id, load]);

  const answer = useCallback(
    async (question: ITeamUserQuestion, answers: string[][]) => {
      try {
        await ipcBridge.team.answerQuestion.invoke({ team_id, question_id: question.id, answers });
        setById((prev) => without(prev, question.id));
        return true;
      } catch (error) {
        console.error('[useTeamQuestions] answer failed', error);
        Message.error(t('team.question.answerFailed'));
        return false;
      }
    },
    [t, team_id]
  );

  const dismiss = useCallback(
    async (question: ITeamUserQuestion) => {
      try {
        await ipcBridge.team.dismissQuestion.invoke({ team_id, question_id: question.id });
        setById((prev) => without(prev, question.id));
        return true;
      } catch (error) {
        console.error('[useTeamQuestions] dismiss failed', error);
        Message.error(t('team.question.answerFailed'));
        return false;
      }
    },
    [t, team_id]
  );

  const questions = useMemo(
    () => Object.values(byId).toSorted((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id)),
    [byId]
  );
  return { questions, answer, dismiss };
}
