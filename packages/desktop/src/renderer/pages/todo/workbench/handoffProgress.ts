/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ITeamBatchState } from '@/common/types/team/orchestration';
import type { ITeamTaskItem, ITeamUserQuestion } from '@/common/types/team/teamTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { buildDeliveryItems, type DeliveryItem } from '@renderer/pages/team/activity/Delivery/deliveryGrouping';
import { overviewStageOf, type OverviewStage } from '@renderer/pages/team/activity/Delivery/Overview/overviewModel';

/** Where a todo handed to a workbench's code team currently stands. */
export type HandoffProgress =
  | { kind: 'waitingLead' }
  | { kind: 'question'; count: number }
  | { kind: 'requirement'; key: string; title: string; stage: OverviewStage; done: number; total: number }
  | { kind: 'missing'; key: string };

/** Raw team data the progress is derived from: what the team overview board loads too. */
export type HandoffTeamData = {
  batches: ReadonlyArray<ITeamBatchState>;
  tasks: ReadonlyArray<ITeamTaskItem>;
  /** Pending questions only. */
  questions: ReadonlyArray<ITeamUserQuestion>;
};

/** A team's requirement cards keyed by `R1`, `R2`, …, plus its pending questions. */
export type HandoffTeamBoard = {
  cards: ReadonlyMap<string, DeliveryItem>;
  questions: ReadonlyArray<ITeamUserQuestion>;
};

const noColor = (): string => '';

/**
 * Groups a team's batches, tasks and questions into requirement cards exactly like the team
 * overview board does, so a todo shows the same stage as the requirement's card. Mailbox
 * messages and member roles only matter for requirements without a batch stage, which a linked
 * requirement always has, so they are left out.
 */
export function buildHandoffBoard(data: HandoffTeamData): HandoffTeamBoard {
  const items = buildDeliveryItems({
    tasks: data.tasks,
    messages: [],
    questions: data.questions,
    assistants: [],
    colorOf: noColor,
    batches: data.batches,
    sortDirection: 'asc',
  });
  const cards = new Map<string, DeliveryItem>();
  for (const item of items) {
    if (item.badge) cards.set(item.badge.toUpperCase(), item);
  }
  return { cards, questions: data.questions };
}

/**
 * Derives where a handed-off todo stands from its team's board. Returns `null` when the todo
 * has no hand-off record. Before the lead links a requirement, pending questions asked after the
 * hand-off mean the lead waits for the user; otherwise the lead has not picked it up yet.
 */
export function handoffProgress(todo: Pick<ITodoItem, 'handoff'>, board: HandoffTeamBoard): HandoffProgress | null {
  const handoff = todo.handoff;
  if (!handoff) return null;

  const key = handoff.requirement_key?.trim().toUpperCase();
  if (!key) {
    const count = board.questions.filter(
      (question) => (!question.team_id || question.team_id === handoff.team_id) && question.created_at > handoff.at
    ).length;
    return count > 0 ? { kind: 'question', count } : { kind: 'waitingLead' };
  }

  const card = board.cards.get(key);
  if (!card) return { kind: 'missing', key };

  // Evaluations before the change are part of the plan; count the work itself.
  const work = card.tasks.filter((task) => task.kind !== 'evaluate');
  return {
    kind: 'requirement',
    key,
    title: card.title.trim(),
    stage: overviewStageOf(card),
    done: work.filter((task) => task.status === 'completed').length,
    total: work.length,
  };
}

/** The route that opens the team tab, on the requirement's card when the todo is linked to one. */
export function handoffTargetUrl(teamId: string, progress?: HandoffProgress | null): string {
  if (progress?.kind === 'requirement') {
    return `/team/${teamId}?tab=team&requirement=${encodeURIComponent(progress.key)}`;
  }
  return `/team/${teamId}?tab=team`;
}
