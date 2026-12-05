/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { ITeamTaskItem, ITeamUserQuestion } from '@/common/types/team/teamTypes';
import type { DeliveryItem } from '@/renderer/pages/team/activity/Delivery/deliveryGrouping';
import {
  buildInbox,
  buildOverviewCards,
  currentTask,
  memberActivity,
  overviewStageOf,
} from '@/renderer/pages/team/activity/Delivery/Overview/overviewModel';

const MIN = 60_000;

const makeItem = (over: Partial<DeliveryItem> & { key: string }): DeliveryItem => ({
  badge: over.key,
  title: `Title ${over.key}`,
  stage: 'planning',
  tasks: [],
  messages: [],
  questions: [],
  owners: [],
  reworkCycles: 0,
  confirmationRounds: [],
  verification: { checkedCount: 0, uncheckedCount: 0, concerns: [] },
  filesChanged: [],
  resourceLocks: [],
  violations: [],
  createdAt: 1000,
  updatedAt: 1000,
  ...over,
});

const makeTask = (over: Partial<ITeamTaskItem> & { id: string }): ITeamTaskItem => ({
  team_id: 'team-1',
  subject: '[R1] Change the tamper alarm',
  status: 'pending',
  blocked_by: [],
  blocks: [],
  created_at: 1000,
  updated_at: 1000,
  ...over,
});

const makeQuestion = (over: Partial<ITeamUserQuestion> & { id: string }): ITeamUserQuestion => ({
  team_id: 'team-1',
  slot_id: 'slot-lead',
  conversation_id: 'conv-lead',
  questions: [{ header: 'Tamper alarm', question: 'Is this what you mean?', options: [{ label: 'Yes' }] }],
  created_at: 1500,
  ...over,
});

const round = { kind: 'confirm', picked: true, exchanges: [], answered_at: 900 };

describe('overviewStageOf', () => {
  it('keeps an asked but unconfirmed requirement in the confirmation column', () => {
    const asked = makeItem({ key: 'R1', questions: [makeQuestion({ id: 'q1', confirm_requirements: ['R1'] })] });
    expect(overviewStageOf(asked)).toBe('confirm');
    expect(overviewStageOf(makeItem({ key: 'R2' }))).toBe('confirm');
  });

  it('follows the tasks once the user confirmed', () => {
    const tasks = [makeTask({ id: 't1' })];
    const base = { confirmedAt: 900, confirmationRounds: [round], tasks };
    expect(overviewStageOf(makeItem({ key: 'R1', ...base, stage: 'planning' }))).toBe('evaluate');
    expect(overviewStageOf(makeItem({ key: 'R1', ...base, stage: 'implementing' }))).toBe('implement');
    expect(overviewStageOf(makeItem({ key: 'R1', ...base, stage: 'verifying' }))).toBe('check');
    expect(overviewStageOf(makeItem({ key: 'R1', ...base, stage: 'blocked' }))).toBe('check');
    expect(overviewStageOf(makeItem({ key: 'R1', ...base, stage: 'done' }))).toBe('accept');
    expect(overviewStageOf(makeItem({ key: 'R1', ...base, stage: 'done', acceptedAt: 5000 }))).toBe('done');
  });

  it('counts a change the user sent back as being changed until a correction task exists', () => {
    const done = makeTask({ id: 't1', status: 'completed', created_at: 1000, updated_at: 2000 });
    const base = { confirmedAt: 900, confirmationRounds: [round], stage: 'done' as const, reopenedAt: 3000 };
    expect(overviewStageOf(makeItem({ key: 'R1', ...base, tasks: [done] }))).toBe('implement');
    const correction = makeTask({ id: 't2', status: 'completed', created_at: 3500, updated_at: 4000 });
    expect(overviewStageOf(makeItem({ key: 'R1', ...base, tasks: [done, correction] }))).toBe('accept');
  });

  it('lets a team without the confirmation gate follow its tasks', () => {
    const item = makeItem({ key: 'R1', stage: 'implementing', tasks: [makeTask({ id: 't1' })] });
    expect(overviewStageOf(item)).toBe('implement');
  });
});

describe('buildOverviewCards', () => {
  it('shows numbered requirements in number order and marks what waits for the user', () => {
    const cards = buildOverviewCards([
      makeItem({ key: 'R10', confirmedAt: 1, tasks: [makeTask({ id: 'a' })], stage: 'done' }),
      makeItem({ key: 'task:x', badge: undefined }),
      makeItem({ key: 'R2', confirmedAt: 1, tasks: [makeTask({ id: 'b' })], stage: 'blocked' }),
    ]);
    expect(cards.map((card) => card.item.key)).toEqual(['R2', 'R10']);
    expect(cards[0]).toMatchObject({ stage: 'check', failed: true, waiting: false });
    expect(cards[1]).toMatchObject({ stage: 'accept', waiting: true });
  });
});

describe('unplanned requirements', () => {
  it('flags a confirmed requirement nobody works on, like the engine reminder', () => {
    const confirmed = { confirmedAt: 900, confirmationRounds: [round] };
    const [noTask, evaluated, working, sentBack, corrected] = buildOverviewCards([
      makeItem({ key: 'R1', ...confirmed }),
      makeItem({ key: 'R2', ...confirmed, tasks: [makeTask({ id: 'e', kind: 'evaluate', status: 'completed' })] }),
      makeItem({
        key: 'R3',
        ...confirmed,
        tasks: [makeTask({ id: 'w', status: 'in_progress' })],
        stage: 'implementing',
      }),
      makeItem({
        key: 'R4',
        ...confirmed,
        tasks: [makeTask({ id: 'c', status: 'completed' })],
        stage: 'done',
        reopenedAt: 3000,
      }),
      makeItem({
        key: 'R5',
        ...confirmed,
        tasks: [makeTask({ id: 'd', status: 'completed', created_at: 4000 })],
        stage: 'done',
        reopenedAt: 3000,
      }),
    ]);
    expect([noTask, evaluated, working, sentBack, corrected].map((card) => card.unplanned)).toEqual([
      true,
      true,
      false,
      true,
      false,
    ]);
    expect(buildOverviewCards([makeItem({ key: 'R6' })])[0].unplanned).toBe(false);
    // While the lead works it is still planning: the tag would flash during every normal plan.
    expect(buildOverviewCards([makeItem({ key: 'R1', ...confirmed })], true)[0].unplanned).toBe(false);
  });
});

describe('buildInbox', () => {
  it('lists questions and changes to accept, oldest first, with their requirement', () => {
    const confirm = makeQuestion({ id: 'q-confirm', confirm_requirements: ['r3'], created_at: 3000 });
    const ask = makeQuestion({ id: 'q-ask', slot_id: 'slot-alarm', created_at: 1000 });
    const cards = buildOverviewCards([
      makeItem({ key: 'R1', confirmedAt: 1, tasks: [makeTask({ id: 'a' })], stage: 'done', updatedAt: 2000 }),
      makeItem({ key: 'R2', confirmedAt: 1, tasks: [makeTask({ id: 'b' })], stage: 'implementing', questions: [ask] }),
    ]);
    const inbox = buildInbox(cards, [confirm, ask]);
    expect(inbox.map((entry) => [entry.kind, entry.key])).toEqual([
      ['question', 'R2'],
      ['accept', 'R1'],
      ['question', 'R3'],
    ]);
  });
});

describe('memberActivity', () => {
  const now = 100 * MIN;

  it('colors each seen turn by the task worked on during it, and coordination otherwise', () => {
    const tasks = [
      makeTask({
        id: 'e',
        owner: 'slot-alarm',
        kind: 'evaluate',
        status: 'completed',
        created_at: 80 * MIN,
        updated_at: 85 * MIN,
      }),
      makeTask({ id: 'c', owner: 'slot-alarm', status: 'in_progress', created_at: 90 * MIN, updated_at: 90 * MIN }),
    ];
    const segments = memberActivity({
      slotId: 'slot-alarm',
      isLead: false,
      isVerifier: false,
      tasks,
      questions: [],
      turns: [{ start: 81 * MIN, end: 84 * MIN }, { start: 86 * MIN, end: 87 * MIN }, { start: 92 * MIN }],
      now,
    });
    expect(segments.map((segment) => [segment.kind, segment.start / MIN, segment.end / MIN])).toEqual([
      ['evaluate', 80, 81],
      ['evaluate', 81, 84],
      ['plan', 86, 87],
      ['implement', 92, 100],
    ]);
  });

  it('uses task lifetimes when no turn was seen, clips to the window, and adds waiting for the user', () => {
    const segments = memberActivity({
      slotId: 'slot-verifier',
      isLead: false,
      isVerifier: true,
      tasks: [
        makeTask({ id: 'v', owner: 'slot-verifier', status: 'completed', created_at: 50 * MIN, updated_at: 75 * MIN }),
      ],
      questions: [makeQuestion({ id: 'q', slot_id: 'slot-verifier', created_at: 95 * MIN })],
      turns: [],
      now,
    });
    expect(segments.map((segment) => [segment.kind, segment.start / MIN, segment.end / MIN])).toEqual([
      ['check', 70, 75],
      ['user', 95, 100],
    ]);
  });

  it('counts every lead turn as coordination', () => {
    const segments = memberActivity({
      slotId: 'slot-lead',
      isLead: true,
      isVerifier: false,
      tasks: [makeTask({ id: 't', owner: 'slot-lead', status: 'in_progress', created_at: 80 * MIN })],
      questions: [],
      turns: [{ start: 90 * MIN, end: 91 * MIN }],
      now,
    });
    expect(segments).toEqual([{ kind: 'plan', start: 90 * MIN, end: 91 * MIN }]);
  });
});

describe('currentTask', () => {
  it('names the task in progress, else the oldest queued one', () => {
    const tasks = [
      makeTask({ id: 'later', owner: 'slot-alarm', created_at: 3000 }),
      makeTask({ id: 'first', owner: 'slot-alarm', created_at: 2000 }),
    ];
    expect(currentTask('slot-alarm', tasks)?.id).toBe('first');
    expect(
      currentTask('slot-alarm', [...tasks, makeTask({ id: 'now', owner: 'slot-alarm', status: 'in_progress' })])?.id
    ).toBe('now');
    expect(currentTask('slot-display', tasks)).toBeUndefined();
  });
});
