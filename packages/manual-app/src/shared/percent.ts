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
/** The plan at the beginning, and the Word file at the end. */
const PLANNED = 2;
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
  if (parts.length === 0) return state?.drive ? 1 : 0;
  const share = parts.reduce((sum, part) => sum + shareOf(part), 0) / parts.length;
  return Math.min(99, Math.round(PLANNED + (BEFORE_BUILD - PLANNED) * share));
}
