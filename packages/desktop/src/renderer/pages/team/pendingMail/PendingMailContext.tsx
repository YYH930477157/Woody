/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useCallback, useContext, useMemo } from 'react';
import type { ITeamSlotWork } from '@/common/types/team/teamTypes';
import { usePendingMailbox, type PendingMailbox } from './usePendingMailbox';
import { collectActiveMessageIds, collectBusySlots, countQueuedMessages } from './withdrawable';

export type PendingMailContextValue = PendingMailbox & {
  /** Messages some member's running turn already carries; withdrawing one stops that turn. */
  activeMessageIds: ReadonlySet<string>;
  /** Members in a turn right now; their queued mail waits for that turn to end. */
  busySlots: ReadonlySet<string>;
  /** Messages queued for a member and not yet taken by its running turn. */
  queuedCountOf: (slotId: string) => number;
  /** Display name of a member slot (or of the team system / user sender ids). */
  nameOf: (slotId: string) => string;
};

const PendingMailContext = createContext<PendingMailContextValue | null>(null);

/**
 * Shares one team's withdrawable unread messages with every member chat and
 * the activity board, so each place offers the same "withdraw" action.
 */
export const PendingMailProvider: React.FC<{
  team_id: string;
  nameOf: (slotId: string) => string;
  slotWorkBySlot: Record<string, ITeamSlotWork | undefined>;
  children: React.ReactNode;
}> = ({ team_id, nameOf, slotWorkBySlot, children }) => {
  const { bySlot, waiting, withdrawingIds, withdraw } = usePendingMailbox(team_id, nameOf);
  const activeMessageIds = useMemo(() => collectActiveMessageIds(Object.values(slotWorkBySlot)), [slotWorkBySlot]);
  const busySlots = useMemo(() => collectBusySlots(Object.values(slotWorkBySlot)), [slotWorkBySlot]);
  const queuedCountOf = useCallback(
    (slotId: string) => countQueuedMessages(waiting, slotId, activeMessageIds),
    [waiting, activeMessageIds]
  );
  const value = useMemo(
    () => ({ bySlot, waiting, withdrawingIds, withdraw, activeMessageIds, busySlots, queuedCountOf, nameOf }),
    [bySlot, waiting, withdrawingIds, withdraw, activeMessageIds, busySlots, queuedCountOf, nameOf]
  );
  return <PendingMailContext.Provider value={value}>{children}</PendingMailContext.Provider>;
};

/** The team's pending mail, or null outside a team page. */
export const useTeamPendingMail = (): PendingMailContextValue | null => useContext(PendingMailContext);
