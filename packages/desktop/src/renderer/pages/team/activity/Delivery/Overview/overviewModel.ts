/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ITeamTaskItem, ITeamUserQuestion } from '@/common/types/team/teamTypes';
import type { DeliveryItem } from '../deliveryGrouping';

/** The six columns of the team overview, in the order a requirement moves through them. */
export type OverviewStage = 'confirm' | 'evaluate' | 'implement' | 'check' | 'accept' | 'done';

export const OVERVIEW_STAGES: readonly OverviewStage[] = [
  'confirm',
  'evaluate',
  'implement',
  'check',
  'accept',
  'done',
];

export type OverviewCard = {
  item: DeliveryItem;
  stage: OverviewStage;
  /** The user has something to do: answer the confirmation or accept the change. */
  waiting: boolean;
  /** The last check did not pass and no correction has started yet. */
  failed: boolean;
  /** Confirmed, but no task is open and no change (or, after the user sent it back, no correction) was assigned. */
  unplanned: boolean;
};

/**
 * The overview column of a requirement. A requirement the user has not confirmed waits in
 * "confirm" once the lead asked about it; a team without the confirmation gate never confirms,
 * so its requirements follow their tasks. A finished change waits for the user's acceptance; one
 * the user sent back counts as being changed until its correction is done.
 */
export function overviewStageOf(item: DeliveryItem): OverviewStage {
  if (item.acceptedAt) return 'done';
  const asked = item.confirmationRounds.length > 0 || item.questions.some(isConfirmationQuestion);
  if (!item.confirmedAt && (asked || item.tasks.length === 0)) return 'confirm';
  if (awaitsCorrection(item)) return 'implement';
  switch (item.stage) {
    case 'planning':
      return 'evaluate';
    case 'implementing':
      return 'implement';
    case 'verifying':
    case 'blocked':
      return 'check';
    case 'done':
      return 'accept';
  }
}

/** The user sent the change back and no task has been created since. */
function awaitsCorrection(item: DeliveryItem): boolean {
  const reopenedAt = item.reopenedAt;
  return reopenedAt !== undefined && !item.tasks.some((task) => task.created_at >= reopenedAt);
}

/** Mirrors the engine's reminder: confirmed, nothing open, and no change (or correction) assigned. */
function isUnplanned(item: DeliveryItem): boolean {
  if (!item.confirmedAt || item.acceptedAt) return false;
  if (item.tasks.some((task) => task.status === 'pending' || task.status === 'in_progress')) return false;
  return !item.tasks.some((task) => task.kind !== 'evaluate') || awaitsCorrection(item);
}

export function isConfirmationQuestion(question: ITeamUserQuestion): boolean {
  return (question.confirm_requirements?.length ?? 0) > 0;
}

/**
 * The requirement cards of the overview; tasks and questions without a requirement number stay in
 * the message view. While the lead is working it is still planning, so nothing counts as unplanned.
 */
export function buildOverviewCards(items: ReadonlyArray<DeliveryItem>, leadBusy = false): OverviewCard[] {
  return items
    .filter((item) => Boolean(item.badge))
    .map((item) => {
      const stage = overviewStageOf(item);
      return {
        item,
        stage,
        waiting: stage === 'accept' || item.questions.length > 0,
        failed: item.stage === 'blocked',
        unplanned: !leadBusy && isUnplanned(item),
      };
    })
    .toSorted((a, b) => requirementNumber(a.item.key) - requirementNumber(b.item.key));
}

function requirementNumber(key: string): number {
  const number = Number.parseInt(key.replace(/^R/i, ''), 10);
  return Number.isFinite(number) ? number : Number.MAX_SAFE_INTEGER;
}

export type InboxEntry =
  | { kind: 'question'; id: string; key?: string; question: ITeamUserQuestion; createdAt: number }
  | { kind: 'accept'; id: string; key: string; card: OverviewCard; createdAt: number };

/**
 * What waits for the user, oldest first: every pending question (a confirmation names its
 * requirement) and every finished change to accept.
 */
export function buildInbox(
  cards: ReadonlyArray<OverviewCard>,
  questions: ReadonlyArray<ITeamUserQuestion>
): InboxEntry[] {
  const keyOfQuestion = new Map<string, string>();
  for (const card of cards) {
    for (const question of card.item.questions) {
      if (!keyOfQuestion.has(question.id)) keyOfQuestion.set(question.id, card.item.key);
    }
  }
  const entries: InboxEntry[] = questions.map((question) => {
    const key = question.confirm_requirements?.[0]?.trim().toUpperCase() || keyOfQuestion.get(question.id);
    return {
      kind: 'question',
      id: `question:${question.id}`,
      ...(key ? { key } : {}),
      question,
      createdAt: question.created_at,
    };
  });
  for (const card of cards) {
    if (card.stage !== 'accept') continue;
    entries.push({
      kind: 'accept',
      id: `accept:${card.item.key}`,
      key: card.item.key,
      card,
      createdAt: card.item.updatedAt,
    });
  }
  return entries.toSorted((a, b) => a.createdAt - b.createdAt);
}

/** What a member was doing in a stretch of time on the activity bar. */
export type ActivityKind = 'plan' | 'evaluate' | 'implement' | 'check' | 'user';

export type ActivitySegment = { kind: ActivityKind; start: number; end: number };

/** A member turn seen by this window: `end` is unset while it runs. */
export type TurnSpan = { start: number; end?: number };

export const ACTIVITY_WINDOW_MS = 30 * 60_000;

export function taskActivityKind(task: Pick<ITeamTaskItem, 'kind'>, isVerifier: boolean): ActivityKind {
  if (isVerifier) return 'check';
  return task.kind === 'evaluate' ? 'evaluate' : 'implement';
}

/**
 * A member's activity in the last {@link ACTIVITY_WINDOW_MS}. Each turn seen by this window is
 * colored by the task the member worked on during it (no task: coordination, always for the
 * lead). Before the first seen turn, task lifetimes stand in for the unknown turns. The time
 * the member's questions wait for the user is added on top. Clipped to the window.
 */
export function memberActivity(params: {
  slotId: string;
  isLead: boolean;
  isVerifier: boolean;
  tasks: ReadonlyArray<ITeamTaskItem>;
  questions: ReadonlyArray<ITeamUserQuestion>;
  turns: ReadonlyArray<TurnSpan>;
  now: number;
  windowMs?: number;
}): ActivitySegment[] {
  const { slotId, isLead, isVerifier, tasks, questions, turns, now, windowMs = ACTIVITY_WINDOW_MS } = params;
  const from = now - windowMs;
  const segments: ActivitySegment[] = [];
  const push = (kind: ActivityKind, start: number, end: number) => {
    const clippedStart = Math.max(start, from);
    const clippedEnd = Math.min(end, now);
    if (clippedEnd > clippedStart) segments.push({ kind, start: clippedStart, end: clippedEnd });
  };

  const own = isLead
    ? []
    : tasks.filter((task) => task.owner === slotId && (task.status === 'completed' || task.status === 'in_progress'));
  const taskEnd = (task: ITeamTaskItem) => (task.status === 'completed' ? task.updated_at : now);
  const firstTurn = turns.length > 0 ? Math.min(...turns.map((turn) => turn.start)) : now;

  for (const task of own) {
    push(taskActivityKind(task, isVerifier), task.created_at, Math.min(taskEnd(task), firstTurn));
  }
  for (const turn of turns) {
    const end = turn.end ?? now;
    const during = own
      .filter((task) => task.created_at < end && taskEnd(task) > turn.start)
      .toSorted((a, b) => b.created_at - a.created_at)[0];
    push(during ? taskActivityKind(during, isVerifier) : 'plan', turn.start, end);
  }
  for (const question of questions) {
    if (question.slot_id === slotId) push('user', question.created_at, now);
  }
  return segments.toSorted((a, b) => a.start - b.start);
}

/** The member's task to name in its row: the one in progress, else the oldest pending one. */
export function currentTask(slotId: string, tasks: ReadonlyArray<ITeamTaskItem>): ITeamTaskItem | undefined {
  const own = tasks.filter((task) => task.owner === slotId);
  return (
    own.find((task) => task.status === 'in_progress') ??
    own.filter((task) => task.status === 'pending').toSorted((a, b) => a.created_at - b.created_at)[0]
  );
}
