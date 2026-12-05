/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ITeamMailboxMessage, ITeamTaskItem } from './teamTypes';

/** Canonical status reported when submitting a structured task handoff (`team_submit_handoff`). */
export type TeamHandoffStatus = 'passed' | 'blocked' | 'changes_requested';

/**
 * Atomic structured handoff payload committed together with task completion by AionCore
 * (Phase 3 Gated Handoff), preventing premature downstream wakeups before handoff arrival.
 */
export type ITeamStructuredHandoff = {
  task_id: string;
  status: TeamHandoffStatus;
  summary: string;
  files_changed: string[];
  interfaces?: string[];
  evidence?: string[];
  card_updated?: boolean;
  open_questions?: string[];
  /** With `passed`: what the user should know before accepting (no precedent, a risk). */
  concerns?: string[];
  submitted_at?: number;
};

/** One question of a confirmation round and the user's answer (chosen labels and typed text). */
export type ITeamConfirmationExchange = {
  question: string;
  answer: string[];
};

/** One answered `team_ask_user` call with `confirm_requirements`. */
export type ITeamConfirmationRound = {
  /** `confirm` for the requirement confirmation, `continue` past the rework limit. */
  kind: 'confirm' | 'continue' | string;
  /** The user picked the confirmation (or continue) option. */
  picked: boolean;
  exchanges: ITeamConfirmationExchange[];
  answered_at: number;
};

/** The user's review of a finished requirement. */
export type TeamRequirementDecision = 'accept' | 'waive' | 'changes';

/** Delivery lifecycle stage for a requirement inside a Convoy batch. */
export type TeamRequirementStage = 'planning' | 'implementing' | 'verifying' | 'blocked' | 'done';

/** One tracked requirement (`R1`, `R2`, ...) inside an engine-managed batch. */
export type ITeamRequirementItem = {
  id: string;
  batch_id: string;
  key: string;
  title: string;
  stage: TeamRequirementStage;
  owner_slots: string[];
  rework_cycles: number;
  task_ids: string[];
  handoffs?: ITeamStructuredHandoff[];
  resource_locks?: string[];
  /** When the user confirmed the requirement (`team_ask_user` with `confirm_requirements`). */
  confirmed_at?: number | null;
  /** The answered confirmation rounds, oldest first. */
  confirmation_rounds?: ITeamConfirmationRound[];
  /** When the user accepted the finished change. */
  accepted_at?: number | null;
  /** The user accepted although the check did not pass. */
  accepted_waived?: boolean;
  /** When the user last sent the finished change back for changes. */
  reopened_at?: number | null;
  created_at: number;
  updated_at: number;
};

/** Engine-managed Convoy batch state returned by `GET /api/teams/:id/batches` or `team.batchChanged`. */
export type ITeamBatchState = {
  id: string;
  team_id: string;
  status: 'draft' | 'active' | 'completed' | 'cancelled';
  max_concurrent_workers: number;
  requirements: ITeamRequirementItem[];
  created_at: number;
  updated_at: number;
};

export type TeamWatchdogAlertKind = 'idle_polling' | 'ping_pong';

/** Alert emitted by the Deacon watchdog (backend or local fallback) on runaway team loops. */
export type ITeamWatchdogAlertEvent = {
  id: string;
  team_id: string;
  slot_id: string;
  peer_slot_id?: string;
  kind: TeamWatchdogAlertKind;
  detail: string;
  count: number;
  paused: boolean;
  source: 'backend' | 'local';
  created_at: number;
};

/** Engine-level onboarding barrier state replacing browser-only localStorage tracking. */
export type ITeamOnboardingBarrierState = {
  team_id: string;
  status: 'waiting' | 'ready' | 'released';
  waiting_slots: string[];
  completed_slots: string[];
  lead_slot_id: string;
};

const SYSTEM_MSG_TYPES = new Set(['idle_notification', 'shutdown_request']);
const DEFAULT_PING_PONG_WINDOW_MS = 2 * 60_000;
const DEFAULT_PING_PONG_THRESHOLD = 4;

/**
 * Local Deacon ping-pong detector: identifies pairs of agents exchanging rapid
 * back-and-forth mailbox messages (`>= threshold` within `windowMs`, alternating
 * at least twice) with no intervening task progress (`created_at` / `updated_at`).
 */
export function detectPingPongMessages(params: {
  teamId: string;
  messages: ReadonlyArray<ITeamMailboxMessage>;
  tasks: ReadonlyArray<ITeamTaskItem>;
  now?: number;
  windowMs?: number;
  threshold?: number;
}): ITeamWatchdogAlertEvent[] {
  const {
    teamId,
    messages,
    tasks,
    now = Date.now(),
    windowMs = DEFAULT_PING_PONG_WINDOW_MS,
    threshold = DEFAULT_PING_PONG_THRESHOLD,
  } = params;
  if (messages.length < threshold) return [];

  const cutoff = now - windowMs;
  const recent = messages
    .filter(
      (msg) =>
        msg.created_at >= cutoff &&
        msg.created_at <= now + 5_000 &&
        !SYSTEM_MSG_TYPES.has(msg.msg_type) &&
        msg.from_agent_id &&
        msg.to_agent_id &&
        msg.from_agent_id !== 'user' &&
        msg.to_agent_id !== 'user' &&
        msg.to_agent_id !== '*' &&
        msg.from_agent_id !== msg.to_agent_id
    )
    .toSorted((a, b) => a.created_at - b.created_at);

  const byPair = new Map<string, ITeamMailboxMessage[]>();
  for (const msg of recent) {
    const pairKey = [msg.from_agent_id, msg.to_agent_id].toSorted().join('::');
    const bucket = byPair.get(pairKey);
    if (bucket) bucket.push(msg);
    else byPair.set(pairKey, [msg]);
  }

  const taskActivityTimestamps = tasks.flatMap((tk) => [tk.created_at, tk.updated_at]);
  const alerts: ITeamWatchdogAlertEvent[] = [];

  for (const [pairKey, pairMessages] of byPair.entries()) {
    if (pairMessages.length < threshold) continue;
    const firstTs = pairMessages[0].created_at;
    const lastMsg = pairMessages[pairMessages.length - 1];
    const lastTs = lastMsg.created_at;

    // Intervening task creation or completion resets the loop detector.
    const hadTaskProgress = taskActivityTimestamps.some((ts) => ts > firstTs && ts <= lastTs);
    if (hadTaskProgress) continue;

    let alternations = 0;
    for (let i = 1; i < pairMessages.length; i++) {
      if (pairMessages[i].from_agent_id !== pairMessages[i - 1].from_agent_id) {
        alternations += 1;
      }
    }
    if (alternations < 2) continue;

    alerts.push({
      id: `local-pingpong:${pairKey}:${pairMessages[0].id}`,
      team_id: teamId,
      slot_id: lastMsg.from_agent_id,
      peer_slot_id: lastMsg.to_agent_id,
      kind: 'ping_pong',
      detail: `${pairMessages.length} rapid exchanges without task progress`,
      count: pairMessages.length,
      paused: false,
      source: 'local',
      created_at: lastTs,
    });
  }

  return alerts.toSorted((a, b) => b.created_at - a.created_at);
}
