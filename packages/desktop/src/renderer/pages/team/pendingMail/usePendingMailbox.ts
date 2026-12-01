/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Message } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { ITeamMailboxMessage, TeamWithdrawOutcome } from '@/common/types/team/teamTypes';
import { groupBySlot, isWaitingMessage, isWithdrawableMessage } from './withdrawable';

/** Unread messages are recent; the team-wide list endpoint returns the newest first. */
const MAILBOX_LOAD_LIMIT = 500;

export type PendingMailbox = {
  /** Withdrawable unread messages per recipient slot, oldest first. */
  bySlot: Record<string, ITeamMailboxMessage[]>;
  /** Every unread ordinary message, the user's own included (for the queued count). */
  waiting: ITeamMailboxMessage[];
  withdrawingIds: ReadonlySet<string>;
  /** Withdraws one message and reports the outcome with a toast. */
  withdraw: (message: ITeamMailboxMessage) => Promise<TeamWithdrawOutcome | undefined>;
};

const without = <T>(record: Record<string, T>, id: string): Record<string, T> => {
  if (!(id in record)) return record;
  const next = { ...record };
  delete next[id];
  return next;
};

/**
 * Tracks a team's withdrawable unread mailbox messages (agent and system
 * messages nobody has consumed yet) and withdraws them on request.
 *
 * Loads the mailbox once per team and on realtime reconnect, then follows
 * `team.mailboxChanged`: a created message is added, a read or withdrawn one
 * is dropped.
 */
export function usePendingMailbox(team_id: string, nameOf: (slotId: string) => string): PendingMailbox {
  const { t } = useTranslation();
  const [byId, setById] = useState<Record<string, ITeamMailboxMessage>>({});
  const [withdrawingIds, setWithdrawingIds] = useState<ReadonlySet<string>>(() => new Set());
  const epochRef = useRef(0);

  const load = useCallback(async () => {
    const epoch = ++epochRef.current;
    try {
      const rows = await ipcBridge.team.listMailbox.invoke({ team_id, limit: MAILBOX_LOAD_LIMIT });
      if (epoch !== epochRef.current) return;
      const next: Record<string, ITeamMailboxMessage> = {};
      for (const message of rows ?? []) {
        if (isWaitingMessage(message)) next[message.id] = message;
      }
      setById(next);
    } catch (error) {
      console.warn('[usePendingMailbox] mailbox load failed', error);
    }
  }, [team_id]);

  useEffect(() => {
    setById({});
    void load();
    const unsubs = [
      ipcBridge.team.mailboxChanged.on((event) => {
        if (event.team_id !== team_id) return;
        const message = event.message;
        setById((prev) =>
          event.change === 'created' && isWaitingMessage(message)
            ? { ...prev, [message.id]: message }
            : without(prev, message.id)
        );
      }),
      ipcBridge.realtime.reconnected.on(() => {
        void load();
      }),
    ];
    return () => unsubs.forEach((unsubscribe) => unsubscribe());
  }, [team_id, load]);

  const withdraw = useCallback(
    async (message: ITeamMailboxMessage): Promise<TeamWithdrawOutcome | undefined> => {
      setWithdrawingIds((prev) => new Set(prev).add(message.id));
      try {
        const response = await ipcBridge.team.withdrawMessage.invoke({ team_id, message_id: message.id });
        setById((prev) => without(prev, message.id));
        if (response.outcome === 'withdrawn') {
          Message.success(t('team.withdraw.withdrawn'));
        } else if (response.outcome === 'stopped') {
          Message.success(t('team.withdraw.stopped'));
        } else {
          Message.info(t('team.withdraw.alreadyHandled', { name: nameOf(message.to_agent_id) }));
        }
        return response.outcome;
      } catch (error) {
        console.error('[usePendingMailbox] withdraw failed', error);
        Message.error(t('team.withdraw.failed'));
        return undefined;
      } finally {
        setWithdrawingIds((prev) => {
          const next = new Set(prev);
          next.delete(message.id);
          return next;
        });
      }
    },
    [nameOf, t, team_id]
  );

  const waiting = useMemo(() => Object.values(byId), [byId]);
  const bySlot = useMemo(() => groupBySlot(waiting.filter(isWithdrawableMessage)), [waiting]);
  return { bySlot, waiting, withdrawingIds, withdraw };
}
