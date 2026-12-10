/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Night duty (夜间值守): a workbench's team works unattended until a set time on requirements the
 * user confirmed by day. The team works in its own git worktree; Woody commits each finished
 * requirement there and never pushes. In the morning the user reads the report, answers the
 * saved questions and accepts the changes.
 */

/** A question a member asked at night, as AionCore saved it. */
export type NightQuestionPrompt = {
  question: string;
  header?: string;
  options?: { label: string; description?: string }[];
  multiple?: boolean;
};

/** A refused command, a refused write outside the workspace, or a question saved for the morning. */
export type NightBlocker = {
  id: string;
  kind: 'command' | 'write' | 'question';
  slot_id: string;
  /** The member's name, filled in by Woody. */
  member?: string;
  detail: string;
  reason: string;
  questions?: NightQuestionPrompt[];
  count: number;
  at: number;
  /** When the user answered a saved question, and what. */
  answered_at?: number;
  answer?: string;
};

/** How a requirement came out of the night. */
export type NightOutcome = 'done' | 'blocked' | 'unfinished';

export type NightRequirement = {
  key: string;
  title: string;
  /** The engine's stage at the last look: planning, implementing, verifying, blocked or done. */
  stage: string;
  outcome: NightOutcome;
  /** What the members reported, newest last. */
  summaries: string[];
  /** Builds and tests the members ran. */
  evidence: string[];
  /** What the verifier wants the user to know before accepting. */
  concerns: string[];
  /** The verifier's last verdict, when there is one. */
  verdict?: string;
  files: string[];
  commit?: { sha: string; subject: string; files: string[] };
  /** Why the finished change could not be committed. */
  commit_error?: string;
};

export type NightDutyRecord = {
  id: string;
  team_id: string;
  team_name: string;
  started_at: number;
  until: number;
  until_label: string;
  status: 'running' | 'ended';
  ended_at?: number;
  /** `time`: the end time came; `user`: ended by hand; `restart`: Woody started after the end. */
  ended_by?: 'time' | 'user' | 'restart';
  /** The team's workspace: the worktree, or the same subfolder inside it. */
  workspace: string;
  /** The worktree's root folder. */
  worktree: string;
  branch: string;
  base: string;
  /** The requirements the lead was handed. */
  keys: string[];
  requirements: NightRequirement[];
  blockers: NightBlocker[];
  /** Changes left in the team worktree that no commit took. */
  uncommitted: string[];
  /** Something that went wrong on Woody's side (a failed look at the team, a failed stop). */
  problems: string[];
};

/** Why night duty cannot start yet. */
export type NightDutyProblem =
  | 'notIsolated'
  | 'dirty'
  | 'operation'
  | 'baseMissing'
  | 'syncConflict'
  | 'noWork'
  | 'running'
  | 'pastEnd';

export type NightDutyReadiness = {
  /** The team works in its own worktree. */
  isolated: boolean;
  branch?: string;
  base?: string;
  /** Commits of the base the team branch lacks; night duty brings them in first. */
  behind?: number;
  /** Confirmed requirements that are not done: what the night would work on. */
  work: { key: string; title: string }[];
  problem?: NightDutyProblem;
};

export type NightDutyStatus = {
  running: NightDutyRecord | null;
  /** The last finished night, for the morning report. */
  last: NightDutyRecord | null;
  ready: NightDutyReadiness;
};

export type NightDutyStartParams = {
  team_id: string;
  /** The end, as a timestamp. */
  until: number;
  /** The end as the user reads it, such as 07:30. */
  until_label: string;
};

/** Thrown by the night duty calls: `message` is a team.workbench.night.errors.* key. */
export const NIGHT_ERROR_PREFIX = 'team.workbench.night.errors.';
