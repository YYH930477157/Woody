/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, expect, it } from 'vitest';
import type { ITeamMailboxMessage, ITeamSlotWork } from '@/common/types/team/teamTypes';
import {
  collectActiveMessageIds,
  collectBusySlots,
  countQueuedMessages,
  groupBySlot,
  isWithdrawableMessage,
} from '@/renderer/pages/team/pendingMail/withdrawable';

const message = (over: Partial<ITeamMailboxMessage> = {}): ITeamMailboxMessage => ({
  id: 'm1',
  team_id: 't1',
  from_agent_id: 'expert-1',
  to_agent_id: 'lead-1',
  msg_type: 'message',
  content: 'report',
  files: [],
  read: false,
  created_at: 1000,
  ...over,
});

const work = (active_message_ids?: string[]): ITeamSlotWork => ({
  slot_id: 'lead-1',
  role: 'lead',
  state: 'running',
  queued_foreground_count: 0,
  queued_background_count: 0,
  active_turn_id: 'turn-1',
  active_turn_started_at_ms: 1,
  active_turn_elapsed_ms: 1,
  active_turn_slow: false,
  active_turn_slow_threshold_ms: 1,
  blocked_reason: null,
  team_run_id: null,
  active_message_ids,
});

describe('isWithdrawableMessage', () => {
  it('accepts an unread message an agent or the team system wrote', () => {
    expect(isWithdrawableMessage(message())).toBe(true);
    expect(isWithdrawableMessage(message({ from_agent_id: 'team_system' }))).toBe(true);
  });

  it('rejects a message the recipient already read', () => {
    expect(isWithdrawableMessage(message({ read: true }))).toBe(false);
  });

  it('rejects messages the user sent', () => {
    expect(isWithdrawableMessage(message({ from_agent_id: 'user' }))).toBe(false);
  });

  it('rejects idle signals and shutdown requests', () => {
    expect(isWithdrawableMessage(message({ msg_type: 'idle_notification' }))).toBe(false);
    expect(isWithdrawableMessage(message({ msg_type: 'shutdown_request' }))).toBe(false);
  });
});

describe('collectActiveMessageIds', () => {
  it('merges the ids of every running turn and skips slots without any', () => {
    const ids = collectActiveMessageIds([work(['a', 'b']), undefined, work(), work(['c'])]);
    expect([...ids].toSorted()).toEqual(['a', 'b', 'c']);
  });
});

describe('countQueuedMessages', () => {
  it("counts the messages still waiting for a member, the user's included", () => {
    const rows = [
      message({ id: 'a' }),
      message({ id: 'b', from_agent_id: 'user' }),
      message({ id: 'in-turn' }),
      message({ id: 'idle', msg_type: 'idle_notification' }),
      message({ id: 'read', read: true }),
      message({ id: 'other', to_agent_id: 'worker-1' }),
      message({ id: 'self', from_agent_id: 'lead-1' }),
    ];
    // Only a and b wait: the running turn took one; idle signals, read rows and a message to itself do not count.
    expect(countQueuedMessages(rows, 'lead-1', new Set(['in-turn']))).toBe(2);
  });

  it('is zero when the running turn already has every message', () => {
    expect(countQueuedMessages([message({ id: 'a' })], 'lead-1', new Set(['a']))).toBe(0);
  });
});

describe('collectBusySlots', () => {
  it('lists members whose turn is starting or running, not idle, queued or paused ones', () => {
    const inState = (slot_id: string, state: ITeamSlotWork['state']): ITeamSlotWork => ({ ...work(), slot_id, state });
    const busy = collectBusySlots([
      inState('a', 'running'),
      inState('b', 'starting'),
      inState('c', 'idle'),
      inState('d', 'queued'),
      inState('e', 'paused'),
      undefined,
    ]);
    expect([...busy]).toEqual(['a', 'b']);
  });
});

describe('groupBySlot', () => {
  it('groups by recipient and orders each list oldest first', () => {
    const grouped = groupBySlot([
      message({ id: 'late', created_at: 3000 }),
      message({ id: 'other', to_agent_id: 'worker-1', created_at: 2000 }),
      message({ id: 'early', created_at: 1000 }),
    ]);
    expect(grouped['lead-1'].map((m) => m.id)).toEqual(['early', 'late']);
    expect(grouped['worker-1'].map((m) => m.id)).toEqual(['other']);
  });

  it('returns an empty record for no messages', () => {
    expect(groupBySlot([])).toEqual({});
  });
});
