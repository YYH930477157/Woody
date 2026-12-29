/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The user manual in work, as the workbench shows it. The state itself is in the project's `.woody/manual`. */

import type { BuiltinLanguage, ChapterSource } from './docStandards';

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
  /** What the code does, and what the agent adds for the user; together they are `actual`. */
  code: string;
  note: string;
  /** The text the manual is written from for each choice, but an own text; empty when it is left out. */
  writes: Partial<Record<ManualChoice, string>>;
  /** Lines of `file:line  text`. */
  evidence: string;
  /** What can be chosen: the code says nothing about an entry it lacks, nor the list about an extra. */
  choices: ManualChoice[];
  /** What happens without a decision; null waits for the user. */
  suggested: ManualChoice | null;
  decision: ManualDecision | null;
  /** Came up in the update in work. */
  isNew: boolean;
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

export type ManualQuestions = {
  differences: ManualDifference[];
  chapters: ManualChapter[];
  /** Chapters whose entries are all gone from the list, by label. */
  emptied: string[];
};

export type ManualBuilt = {
  file: string;
  trace: string;
  draft: boolean;
  /** What the user has to look at, and what the check found. */
  notes: string[];
  problems: string[];
  /** Cover and page header texts that are still those of the template. */
  cover_left?: string[];
};

/** `everywhere` also replaces it in the chapters that stay. */
export type ManualCover = { from: string; to: string; everywhere?: boolean };

/** What changed since a manual was written, and what an update looks at again. */
export type ManualChanges = {
  /** Entries and table rows of the requirement list. */
  list: { added: number; changed: number; removed: number };
  /** Source files that changed; null when the code of then is not known, so everything is checked again. */
  code: number | null;
  /** The configured build when it is another one; null for `now` when none is configured. */
  build: { before: string; now: string | null } | null;
  /** Entries to check again. */
  recheck: number;
  /** New and changed definitions in the code, looked through for features the list lacks. */
  places: number;
  /** Chapters these entries are in. */
  chapters: string[];
  /** Modules and tables that are new in the list and need a chapter. */
  unplaced: string[];
};

export type ManualView = {
  output: string;
  list: string;
  types: string[];
  /** The modules of the list it is limited to; empty for the whole manual. */
  only: string[];
  /** Everything in the list has a chapter, or a reason why it has none; only then all checks are known. */
  placed: boolean;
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
  /** The Keil or IAR target it is for, when one was chosen. */
  build: string | null;
  sheet: string | null;
  /** The update in work, or the last one. */
  update: ManualChanges | null;
  /** Texts on the cover and in page headers with what they become; the same text for one that is still the template's. */
  cover: ManualCover[];
  built: ManualBuilt | null;
};

/** How far Woody is with handing out the work, piece by piece. */
export type ManualDrive = {
  /** `waiting`: for the user's decisions; `stuck`: a piece was not finished after several tries. */
  state: 'running' | 'waiting' | 'stopped' | 'stuck' | 'failed' | 'done';
  step: {
    kind: 'plan' | 'place' | 'check' | 'write' | 'review' | 'build';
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
  /** The template a new manual is built from; `name` is that of the user's own file. */
  template: { builtin: BuiltinLanguage } | { name: string };
  run: ManualView | null;
  drive: ManualDrive | null;
};

export type ManualListInfo = {
  sheet: string;
  /** Sheets that could be the main one. */
  sheets: string[];
  entries: number;
  modules: number;
  /** Modules with something to write, to choose from. */
  names: string[];
  /** Tick columns of the detail tables, such as wiring types. */
  types: string[];
};

/** The configured build, null without one, and the Keil and IAR targets to choose from. */
export type ManualBuilds = { current: string | null; choices: string[] };

export type ManualStartInput = {
  team_id: string;
  list: string;
  sheet?: string;
  types: string[];
  /** Only these modules of the list are checked and written; all of them when left out. */
  modules?: string[];
  output: string;
  /** A second chat reads every chapter. */
  review: boolean;
  /** The build to judge by, one of those listed; the configured one when left out. */
  build?: string;
  /** Gives up the manual in work. */
  restart?: boolean;
};

export type ManualUpdateInput = {
  team_id: string;
  /** The list as it is now, maybe under another name. */
  list: string;
  sheet?: string;
  output: string;
  cover: ManualCover[];
  build?: string;
};
