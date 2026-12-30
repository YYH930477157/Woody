/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ManualDetail, ManualPart, ManualState } from '@/common/types/todo/manualRun';

/** Looking everything up takes about as long as writing and reading it again. */
const CHECKED = 0.55;
const WRITTEN = 0.85;
/** The second reader found something, and it is being corrected. */
const READ = 0.93;
/** Reading the code through and the plan at the beginning, and the Word file at the end. */
const READ_THROUGH = 5;
const PLANNED = 6;
const BEFORE_BUILD = 97;

/** How far one chapter is, from 0 to 1. */
export function shareOf({ needs, points, remarks }: ManualPart): number {
  if (needs === 'nothing' || needs === 'empty') return 1;
  if (needs === 'review') return WRITTEN;
  if (needs === 'write') return remarks.length > 0 ? READ : CHECKED;
  const known = points.filter(({ state }) => state !== 'open').length;
  return points.length === 0 ? 0 : (CHECKED * known) / points.length;
}

/** How far a manual is, from 0 to 100; only a finished one has 100. */
export function percentOf(state: ManualState | null, detail: ManualDetail | null): number {
  if (state?.run?.built && state.drive?.state !== 'running') return 100;
  const parts = detail?.parts ?? [];
  const step = state?.drive?.state === 'done' ? undefined : state?.drive?.step?.kind;
  // Before a manual is planned, whatever chapters there are belong to the one before.
  if (parts.length === 0 || step === 'read' || step === 'plan') {
    if (!state?.drive) return 0;
    if (step !== 'read') return state.overview ? READ_THROUGH : 1;
    const { done, total } = state.overview?.reading ?? { done: 0, total: 0 };
    return total > 0 ? 1 + Math.floor(((READ_THROUGH - 1) * done) / total) : 1;
  }
  const share = parts.reduce((sum, part) => sum + shareOf(part), 0) / parts.length;
  return Math.min(99, Math.round(PLANNED + (BEFORE_BUILD - PLANNED) * share));
}
