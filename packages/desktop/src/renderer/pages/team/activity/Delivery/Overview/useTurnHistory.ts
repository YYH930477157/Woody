/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import type { ITeamSlotWork } from '@/common/types/team/teamTypes';
import { ACTIVITY_WINDOW_MS, type TurnSpan } from './overviewModel';

/** Per team, per slot: the turns seen while the app ran, kept across view switches. */
const turnsByTeam = new Map<string, Map<string, TurnSpan[]>>();

/**
 * Records each member turn's start and end from the live slot work, so the overview can draw
 * what members did in the last half hour. Turns before the app started are not known; the
 * activity bar then falls back to the members' tasks.
 */
export function recordTurns(
  teamId: string,
  slotWorkBySlot: Readonly<Record<string, ITeamSlotWork>>,
  now: number
): boolean {
  let team = turnsByTeam.get(teamId);
  if (!team) {
    team = new Map();
    turnsByTeam.set(teamId, team);
  }
  let changed = false;
  for (const [slotId, work] of Object.entries(slotWorkBySlot)) {
    const spans = team.get(slotId) ?? [];
    const last = spans.at(-1);
    const open = last && last.end === undefined ? last : undefined;
    const started = work.active_turn_started_at_ms;
    if (typeof started === 'number') {
      if (!open || open.start !== started) {
        if (open) open.end = now;
        spans.push({ start: started });
        changed = true;
      }
    } else if (open) {
      open.end = now;
      changed = true;
    }
    while (spans.length > 0 && (spans[0].end ?? now) < now - ACTIVITY_WINDOW_MS) {
      spans.shift();
      changed = true;
    }
    team.set(slotId, spans);
  }
  return changed;
}

export function turnsOf(teamId: string): ReadonlyMap<string, ReadonlyArray<TurnSpan>> {
  return turnsByTeam.get(teamId) ?? new Map();
}

export function useTurnHistory(
  teamId: string,
  slotWorkBySlot: Readonly<Record<string, ITeamSlotWork>>
): ReadonlyMap<string, ReadonlyArray<TurnSpan>> {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (recordTurns(teamId, slotWorkBySlot, Date.now())) setVersion((value) => value + 1);
  }, [teamId, slotWorkBySlot]);
  return useMemo(() => {
    void version;
    return new Map([...turnsOf(teamId)].map(([slotId, spans]) => [slotId, [...spans]] as const));
  }, [teamId, version]);
}
