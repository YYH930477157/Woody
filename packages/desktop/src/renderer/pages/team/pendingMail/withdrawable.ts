/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ITeamMailboxMessage, ITeamSlotWork } from '@/common/types/team/teamTypes';

/** Mailbox sender id of messages the user typed (withdrawn from the send box queue instead). */
const USER_SENDER_ID = 'user';

/**
 * Whether the user can withdraw this message: still unread, written by an
 * agent or the team system, and an ordinary message. Idle signals and
 * shutdown requests are protocol, not content, so they are left alone.
 */
export const isWithdrawableMessage = (message: ITeamMailboxMessage): boolean =>
  !message.read && message.from_agent_id !== USER_SENDER_ID && message.msg_type === 'message';

/**
 * Whether this row is a message still waiting for its recipient: unread and an
 * ordinary message from anyone, the user included. Idle signals and shutdown
 * requests are protocol, so they are not counted as queued messages. A member's
 * message to itself is never delivered (older backends let it through), so it
 * would wait forever and is left out.
 */
export const isWaitingMessage = (message: ITeamMailboxMessage): boolean =>
  !message.read && message.msg_type === 'message' && message.from_agent_id !== message.to_agent_id;

/**
 * Messages queued for a member: waiting messages to it that its running turn has
 * not taken yet. The backend's queued work count also counts idle signals and
 * messages the turn already read mid-turn, so it ran far above what is queued.
 */
export const countQueuedMessages = (
  messages: Iterable<ITeamMailboxMessage>,
  slotId: string,
  activeMessageIds: ReadonlySet<string>
): number => {
  let count = 0;
  for (const message of messages) {
    if (message.to_agent_id === slotId && isWaitingMessage(message) && !activeMessageIds.has(message.id)) count++;
  }
  return count;
};

/** Ids of the messages each member's running turn carries or has read. */
export const collectActiveMessageIds = (slotWork: Iterable<ITeamSlotWork | undefined>): ReadonlySet<string> => {
  const ids = new Set<string>();
  for (const work of slotWork) {
    for (const id of work?.active_message_ids ?? []) ids.add(id);
  }
  return ids;
};

/** Members that are in a turn right now (starting or running), so new mail waits for that turn. */
export const collectBusySlots = (slotWork: Iterable<ITeamSlotWork | undefined>): ReadonlySet<string> => {
  const slots = new Set<string>();
  for (const work of slotWork) {
    if (work && (work.state === 'running' || work.state === 'starting')) slots.add(work.slot_id);
  }
  return slots;
};

/** Groups messages by recipient slot, oldest first. */
export const groupBySlot = (messages: Iterable<ITeamMailboxMessage>): Record<string, ITeamMailboxMessage[]> => {
  const bySlot: Record<string, ITeamMailboxMessage[]> = {};
  for (const message of messages) {
    (bySlot[message.to_agent_id] ??= []).push(message);
  }
  for (const list of Object.values(bySlot)) {
    list.sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id));
  }
  return bySlot;
};
