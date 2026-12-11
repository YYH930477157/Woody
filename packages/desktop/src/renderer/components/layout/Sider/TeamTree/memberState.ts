/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ITeamSlotWork, TeamAssistant } from '@/common/types/team/teamTypes';

export type MemberDisplayState =
  | { kind: 'idle' }
  | { kind: 'needs_you' }
  | { kind: 'paused' }
  | { kind: 'blocked' }
  | { kind: 'working'; elapsedMinutes: number | null };

const WORKING_SLOT_STATES = new Set<ITeamSlotWork['state']>(['running', 'starting', 'queued']);
const MS_PER_MINUTE = 60_000;

/** Extracts the active team ID from `/team/:id` routes without prefix-matching sibling IDs. */
export const extractActiveTeamId = (pathname: string): string | null => {
  const match = pathname.match(/^\/team\/([^/?#]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
};

/** Extracts the focused member slot ID from a query string like `?tab=team&member=slot-1`. */
export const extractActiveMemberSlotId = (search: string): string | null => {
  if (!search) return null;
  const params = new URLSearchParams(search);
  const member = params.get('member');
  return member ? member : null;
};

/** Orders team members with leaders first while preserving relative order within each role. */
export const sortMembersLeaderFirst = (assistants: readonly TeamAssistant[]): TeamAssistant[] =>
  [...assistants].toSorted((a, b) => Number(b.role === 'leader') - Number(a.role === 'leader'));

/** Returns the first display character (full Unicode code point) of a member name. */
export const getMemberInitial = (name: string): string => {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  return Array.from(trimmed)[0] ?? '?';
};

/** Builds the workbench route that opens a specific team member's chat. */
export const buildMemberHref = (teamId: string, slotId: string): string =>
  `/team/${encodeURIComponent(teamId)}?tab=team&member=${encodeURIComponent(slotId)}`;

/**
 * Resolves the sidebar member state label kind and elapsed minutes.
 * Pending confirmations and open user questions take priority over active work so waiting prompts are never hidden.
 */
export const resolveMemberState = (
  assistant: Pick<TeamAssistant, 'pending_confirmations'>,
  slotWork: ITeamSlotWork | undefined,
  nowMs: number,
  hasOpenQuestion = false
): MemberDisplayState => {
  if ((assistant.pending_confirmations ?? 0) > 0 || hasOpenQuestion) {
    return { kind: 'needs_you' };
  }
  if (!slotWork || slotWork.state === 'idle') {
    return { kind: 'idle' };
  }
  if (slotWork.state === 'blocked') {
    // A runtime that is still starting is the normal first step of a turn, and a slot being removed
    // is going away; only a failed runtime or a stopped session needs the user's attention.
    if (slotWork.blocked_reason === 'runtime_starting') return { kind: 'working', elapsedMinutes: null };
    if (slotWork.blocked_reason === 'removing') return { kind: 'idle' };
    return { kind: 'blocked' };
  }
  if (slotWork.state === 'paused') {
    return { kind: 'paused' };
  }
  if (WORKING_SLOT_STATES.has(slotWork.state)) {
    const startedAt = slotWork.active_turn_started_at_ms;
    if (typeof startedAt === 'number' && Number.isFinite(startedAt) && startedAt > 0) {
      const elapsedMs = Math.max(0, nowMs - startedAt);
      const minutes = Math.floor(elapsedMs / MS_PER_MINUTE);
      return { kind: 'working', elapsedMinutes: minutes >= 1 ? minutes : null };
    }
    return { kind: 'working', elapsedMinutes: null };
  }
  return { kind: 'idle' };
};
