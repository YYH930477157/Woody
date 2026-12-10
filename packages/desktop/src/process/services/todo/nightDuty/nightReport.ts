/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * What night duty reads from the team's requirements: the work a night would take on, the files
 * a finished requirement changed, the commit Woody makes for it, and how each requirement came
 * out of the night.
 */

import path from 'path';
import type { ITeamBatchState, ITeamRequirementItem } from '@/common/types/team/orchestration';
import type { NightBlocker, NightOutcome, NightRequirement } from '@/common/types/todo/nightDuty';
import { formatCommitMessage, normalizeCommitMessageFields } from '@process/services/sourceControl/gitWorkflowModel';

const KNOWLEDGE_DIR = '.woody';
const MAX_SUMMARY_CHARS = 300;

/** Every requirement of the team's batches, the newest copy of each key. */
export function requirementsOf(batches: readonly ITeamBatchState[]): ITeamRequirementItem[] {
  const byKey = new Map<string, ITeamRequirementItem>();
  for (const batch of batches) {
    for (const item of batch.requirements ?? []) {
      const known = byKey.get(item.key);
      if (!known || item.updated_at >= known.updated_at) byKey.set(item.key, item);
    }
  }
  return [...byKey.values()].toSorted((a, b) => keyNumber(a.key) - keyNumber(b.key));
}

const keyNumber = (key: string): number => {
  const n = Number(key.replace(/^R/i, ''));
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
};

/**
 * What a night would work on, as far as Woody can tell: confirmed, not accepted, and not done
 * (or sent back). AionCore decides; this is the preview before the user starts.
 */
export function nightWorkPreview(batches: readonly ITeamBatchState[]): { key: string; title: string }[] {
  return requirementsOf(batches)
    .filter((item) => item.confirmed_at && !item.accepted_at && (item.stage !== 'done' || item.reopened_at))
    .map((item) => ({ key: item.key, title: item.title }));
}

/**
 * The files a requirement's members reported changing, relative to the repository root with `/`.
 * Paths outside the worktree and the knowledge folder are left out.
 */
export function requirementFiles(item: ITeamRequirementItem, teamWorkspace: string, worktree: string): string[] {
  const files = new Set<string>();
  for (const handoff of item.handoffs ?? []) {
    for (const raw of handoff.files_changed ?? []) {
      const file = raw.trim().replace(/[:#]\d+(-\d+)?$/, '');
      if (!file) continue;
      const absolute = path.isAbsolute(file) ? file : path.join(teamWorkspace, file);
      const relative = path.relative(worktree, absolute);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
      const posix = relative.split(path.sep).join('/');
      if (posix === KNOWLEDGE_DIR || posix.startsWith(`${KNOWLEDGE_DIR}/`)) continue;
      files.add(posix);
    }
  }
  return [...files].toSorted();
}

const clip = (text: string, limit: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
};

/**
 * The commit message of a requirement finished at night, in the commit template. The change is
 * described with what the members reported; the test steps stay empty for the user to fill in.
 */
export function nightCommitMessage(item: ITeamRequirementItem, files: readonly string[]): string {
  const handoffs = item.handoffs ?? [];
  const summary =
    handoffs.find((handoff) => handoff.status === 'passed' && (handoff.files_changed?.length ?? 0) > 0)?.summary ??
    handoffs.find((handoff) => handoff.summary.trim())?.summary ??
    item.title;
  const concerns = handoffs.flatMap((handoff) => handoff.concerns ?? []).filter((concern) => concern.trim());
  return formatCommitMessage(
    normalizeCommitMessageFields({
      reason: `【REQ[x]】${clip(item.title, 120)}`,
      scope: files[0] ?? '',
      solution: clip(summary, MAX_SUMMARY_CHARS),
      impact: concerns.length
        ? `【其他】${clip(concerns.join('；'), MAX_SUMMARY_CHARS)}`
        : '【其他】夜间值守提交，待评估',
      tests: '',
    })
  );
}

/** The first line of a commit message, as a subject. */
export const commitSubject = (message: string): string => message.split(/\r?\n/)[0]?.trim() ?? '';

/**
 * How a requirement came out of the night: done when the team finished it, blocked when the
 * engine or a saved question holds it, unfinished otherwise.
 */
export function outcomeOf(item: ITeamRequirementItem, blockers: readonly NightBlocker[]): NightOutcome {
  if (item.stage === 'done') return 'done';
  if (item.stage === 'blocked') return 'blocked';
  const asked = blockers.some(
    (blocker) =>
      blocker.kind === 'question' &&
      !blocker.answered_at &&
      (blocker.detail.includes(item.key) || item.owner_slots.includes(blocker.slot_id))
  );
  return asked ? 'blocked' : 'unfinished';
}

/** The report line of one requirement; a commit made earlier in the night is kept. */
export function toNightRequirement(
  item: ITeamRequirementItem,
  files: string[],
  blockers: readonly NightBlocker[],
  previous?: NightRequirement
): NightRequirement {
  const handoffs = item.handoffs ?? [];
  const verdict = handoffs.at(-1)?.status;
  return {
    key: item.key,
    title: item.title,
    stage: item.stage,
    outcome: outcomeOf(item, blockers),
    summaries: handoffs.map((handoff) => clip(handoff.summary, MAX_SUMMARY_CHARS)).filter(Boolean),
    evidence: handoffs.flatMap((handoff) => handoff.evidence ?? []).map((line) => clip(line, MAX_SUMMARY_CHARS)),
    concerns: handoffs.flatMap((handoff) => handoff.concerns ?? []).map((line) => clip(line, MAX_SUMMARY_CHARS)),
    ...(verdict ? { verdict } : {}),
    files,
    ...(previous?.commit ? { commit: previous.commit } : {}),
    ...(previous?.commit_error ? { commit_error: previous.commit_error } : {}),
  };
}
