/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The user manual in work, as the workbench shows it. The state itself is in the project's `.woody/manual`. */

import type { ChapterSource } from './docStandards';

/** What the user decides about a difference; `value` is a text of their own. */
export const MANUAL_CHOICES = ['code', 'requirement', 'omit', 'value'] as const;
export type ManualChoice = (typeof MANUAL_CHOICES)[number];
export type ManualDecision = { choice: ManualChoice; value: string };

export type ManualDifference = {
  ref: string;
  module: string;
  title: string;
  requirement: string;
  /** How code and requirement differ, a key of `team.workbench.docs.manualRun.kind`. */
  kind: string;
  actual: string;
  /** Lines of `file:line  text`. */
  evidence: string;
  /** What can be chosen: the code says nothing about an entry it lacks, nor the list about an extra. */
  choices: ManualChoice[];
  /** What happens without a decision; null waits for the user. */
  suggested: ManualChoice | null;
  decision: ManualDecision | null;
};

export type ManualChapter = {
  id: string;
  level: number;
  label: string;
  source: ChapterSource;
  /** The module it is written for. */
  module: string | null;
  choice: 'keep' | 'delete' | null;
};

export type ManualDecisions = {
  decisions: Record<string, ManualDecision>;
  chapters: Record<string, 'keep' | 'delete'>;
};

export type ManualQuestions = { differences: ManualDifference[]; chapters: ManualChapter[] };

export type ManualBuilt = {
  file: string;
  trace: string;
  draft: boolean;
  /** What the user has to look at, and what the check found. */
  notes: string[];
  problems: string[];
};

export type ManualView = {
  output: string;
  list: string;
  types: string[];
  checked: { done: number; total: number };
  written: { done: number; total: number };
  /** Entries per verdict, `extra` included. */
  verdicts: Record<string, number>;
  /** All differences, and those that wait for the user. */
  differences: number;
  undecided: number;
  decided: boolean;
  /** Modules and detail tables of the list the manual leaves out, with the reason. */
  not_covered: { modules: string[]; why: string }[];
  /** Entries of the list without a module: they are in no chapter. */
  nameless: string[];
  confirm: string | null;
  built: ManualBuilt | null;
};

/** How far Woody is with handing out the work, piece by piece. */
export type ManualDrive = {
  /** `waiting`: for the user's decisions; `stuck`: a piece was not finished after several tries. */
  state: 'running' | 'waiting' | 'stopped' | 'stuck' | 'failed' | 'done';
  step: {
    kind: 'plan' | 'check' | 'write' | 'review' | 'build';
    title: string;
    position: number;
    total: number;
  } | null;
  /** The chat that works on the piece, or did last. */
  conversation_id: string | null;
  /** The agent waits until the user allows a tool in that chat. */
  approval: boolean;
  message: string;
};

export type ManualState = {
  /** The document standards have a template for the user manual. */
  template: boolean;
  run: ManualView | null;
  drive: ManualDrive | null;
};

export type ManualListInfo = {
  sheet: string;
  /** Sheets that could be the main one. */
  sheets: string[];
  entries: number;
  modules: number;
  /** Tick columns of the detail tables, such as wiring types. */
  types: string[];
};

export type ManualStartInput = {
  team_id: string;
  list: string;
  sheet?: string;
  types: string[];
  output: string;
  /** A second chat reads every chapter. */
  review: boolean;
  /** Gives up the manual in work. */
  restart?: boolean;
};
