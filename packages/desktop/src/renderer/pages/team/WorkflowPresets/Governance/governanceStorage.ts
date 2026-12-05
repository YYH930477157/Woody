/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TeamGuardrails, TeamMemberWritePolicy, TTeam } from '@/common/types/team/teamTypes';

/** Locally persisted governance snapshot so guardrails work immediately even before backend persistence lands. */
export type TeamGovernanceSnapshot = {
  guardrails: TeamGuardrails;
  /** Per-member policy snapshot keyed by assistant name (and/or slot_id once assigned). */
  policiesByName: Record<string, TeamMemberWritePolicy>;
  updatedAt: number;
};

const STORAGE_PREFIX = 'team-governance-';

const storageKey = (teamId: string): string => `${STORAGE_PREFIX}${teamId}`;

/** Reads a team's stored governance snapshot from localStorage, returning undefined when absent or invalid. */
export function readTeamGovernance(teamId: string): TeamGovernanceSnapshot | undefined {
  if (!teamId) return undefined;
  try {
    const raw = localStorage.getItem(storageKey(teamId));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<TeamGovernanceSnapshot>;
    if (!parsed || typeof parsed !== 'object') return undefined;
    return {
      guardrails: parsed.guardrails && typeof parsed.guardrails === 'object' ? parsed.guardrails : {},
      policiesByName: parsed.policiesByName && typeof parsed.policiesByName === 'object' ? parsed.policiesByName : {},
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return undefined;
  }
}

/** Saves a team's governance snapshot to localStorage (best-effort). */
export function saveTeamGovernance(teamId: string, snapshot: Omit<TeamGovernanceSnapshot, 'updatedAt'>): void {
  if (!teamId) return;
  try {
    localStorage.setItem(storageKey(teamId), JSON.stringify({ ...snapshot, updatedAt: Date.now() }));
  } catch {
    // Storage unavailable — governance remains active in memory.
  }
}

/** Removes a deleted team's local governance snapshot. */
export function removeTeamGovernance(teamId: string): void {
  if (!teamId) return;
  try {
    localStorage.removeItem(storageKey(teamId));
  } catch {
    // Ignore storage errors on cleanup.
  }
}

/**
 * Merges authoritative backend governance fields on `team` with any local snapshot
 * saved at creation time. Backend fields take precedence whenever populated.
 */
export function resolveEffectiveGovernance(
  team: TTeam,
  stored?: TeamGovernanceSnapshot
): {
  guardrails: TeamGuardrails;
  policyBySlot: ReadonlyMap<string, TeamMemberWritePolicy>;
} {
  const guardrails: TeamGuardrails = {
    ...stored?.guardrails,
    ...team.guardrails,
  };

  const policyBySlot = new Map<string, TeamMemberWritePolicy>();
  for (const assistant of team.assistants) {
    const policy =
      assistant.write_policy ??
      stored?.policiesByName[assistant.slot_id] ??
      stored?.policiesByName[assistant.assistant_name];
    if (policy) {
      policyBySlot.set(assistant.slot_id, policy);
    }
  }

  return { guardrails, policyBySlot };
}
