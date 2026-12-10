/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TFunction } from 'i18next';
import { NIGHT_ERROR_PREFIX, type NightBlocker, type NightDutyRecord } from '@/common/types/todo/nightDuty';

/** Where the night ends when the user does not pick a time. */
export const DEFAULT_END = '07:30';

/** A night shorter than this is a mistake, such as picking 07:30 at 07:25. */
const MIN_NIGHT_MS = 10 * 60 * 1000;

/**
 * The next time the clock shows `hhmm`: today when that is still ahead, tomorrow otherwise.
 * Returns null for a malformed time.
 */
export function nextOccurrence(hhmm: string, now: Date): Date | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  const end = new Date(now);
  end.setHours(hours, minutes, 0, 0);
  if (end.getTime() <= now.getTime()) end.setDate(end.getDate() + 1);
  return end;
}

/** The night's end for `hhmm`, or why it cannot be used. */
export function nightEnd(hhmm: string, now: Date): { until: number; label: string } | { error: 'invalid' | 'tooSoon' } {
  const end = nextOccurrence(hhmm, now);
  if (!end) return { error: 'invalid' };
  if (end.getTime() - now.getTime() < MIN_NIGHT_MS) return { error: 'tooSoon' };
  return { until: end.getTime(), label: hhmm.trim().padStart(5, '0') };
}

/** Hours and minutes from `from` to `to`, rounded down to the minute. */
export function duration(from: number, to: number): { hours: number; minutes: number } {
  const total = Math.max(0, Math.floor((to - from) / 60_000));
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

/** A failed call's message: the main process sends night error keys, shown translated. */
export function nightError(t: TFunction, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith(NIGHT_ERROR_PREFIX) ? t(message, { defaultValue: message }) : message;
}

/** Saved questions still waiting for the user's answer. */
export const openQuestions = (record: NightDutyRecord | null): NightBlocker[] =>
  record?.blockers.filter((blocker) => blocker.kind === 'question' && !blocker.answered_at) ?? [];

/** Refused commands and writes, the most repeated first. */
export const refusals = (record: NightDutyRecord): NightBlocker[] =>
  record.blockers.filter((blocker) => blocker.kind !== 'question').toSorted((a, b) => b.count - a.count || a.at - b.at);

const SEEN_KEY = (team_id: string) => `workbench.night.seen.${team_id}`;

/** Whether the user has opened this finished night's report. */
export function reportSeen(record: NightDutyRecord): boolean {
  try {
    return localStorage.getItem(SEEN_KEY(record.team_id)) === record.id;
  } catch {
    return true;
  }
}

export function markReportSeen(record: NightDutyRecord): void {
  try {
    localStorage.setItem(SEEN_KEY(record.team_id), record.id);
  } catch {
    // Storage unavailable: the report badge shows again next time.
  }
}
