/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { detectPingPongMessages } from '@/common/types/team/orchestration';
import type { ITeamMailboxMessage, ITeamTaskItem } from '@/common/types/team/teamTypes';

const msg = (id: string, from: string, to: string, created_at: number, msg_type = 'message'): ITeamMailboxMessage => ({
  id,
  team_id: 'team-1',
  from_agent_id: from,
  to_agent_id: to,
  msg_type,
  content: `message ${id}`,
  files: [],
  read: true,
  created_at,
});

const task = (id: string, created_at: number, updated_at = created_at): ITeamTaskItem => ({
  id,
  team_id: 'team-1',
  subject: `Task ${id}`,
  status: 'in_progress',
  owner: 'slot-a',
  blocked_by: [],
  blocks: [],
  created_at,
  updated_at,
});

describe('detectPingPongMessages', () => {
  it('flags 4 rapid alternating exchanges between two agents with no task progress', () => {
    const now = 100_000;
    const alerts = detectPingPongMessages({
      teamId: 'team-1',
      now,
      messages: [
        msg('m1', 'slot-lead', 'slot-alarm', now - 40_000),
        msg('m2', 'slot-alarm', 'slot-lead', now - 30_000),
        msg('m3', 'slot-lead', 'slot-alarm', now - 20_000),
        msg('m4', 'slot-alarm', 'slot-lead', now - 10_000),
      ],
      tasks: [],
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: 'ping_pong',
      slot_id: 'slot-alarm',
      peer_slot_id: 'slot-lead',
      count: 4,
      source: 'local',
    });
  });

  it('does not trigger when a task was created or updated during the exchange', () => {
    const now = 100_000;
    const alerts = detectPingPongMessages({
      teamId: 'team-1',
      now,
      messages: [
        msg('m1', 'slot-lead', 'slot-alarm', now - 40_000),
        msg('m2', 'slot-alarm', 'slot-lead', now - 30_000),
        msg('m3', 'slot-lead', 'slot-alarm', now - 20_000),
        msg('m4', 'slot-alarm', 'slot-lead', now - 10_000),
      ],
      tasks: [task('tk-1', now - 25_000)],
    });

    expect(alerts).toEqual([]);
  });

  it('ignores one-sided bursts, system notices, broadcasts, and stale messages outside the window', () => {
    const now = 500_000;
    const alerts = detectPingPongMessages({
      teamId: 'team-1',
      now,
      messages: [
        // One-sided burst without alternation.
        msg('a1', 'slot-lead', 'slot-a', now - 40_000),
        msg('a2', 'slot-lead', 'slot-a', now - 30_000),
        msg('a3', 'slot-lead', 'slot-a', now - 20_000),
        msg('a4', 'slot-lead', 'slot-a', now - 10_000),
        // System notices & broadcast & user messages.
        msg('s1', 'slot-lead', 'slot-b', now - 40_000, 'idle_notification'),
        msg('s2', 'slot-b', 'slot-lead', now - 30_000, 'idle_notification'),
        msg('s3', 'slot-lead', '*', now - 20_000),
        msg('s4', 'user', 'slot-lead', now - 10_000),
        // Stale messages beyond 2-minute window.
        msg('o1', 'slot-lead', 'slot-c', now - 300_000),
        msg('o2', 'slot-c', 'slot-lead', now - 290_000),
        msg('o3', 'slot-lead', 'slot-c', now - 280_000),
        msg('o4', 'slot-c', 'slot-lead', now - 270_000),
      ],
      tasks: [],
    });

    expect(alerts).toEqual([]);
  });
});
