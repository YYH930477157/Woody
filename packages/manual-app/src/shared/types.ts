/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What the window and the main process of the manual program tell each other. */

import type { ManualDetail, ManualState } from '@/common/types/todo/manualRun';

export const APP_LANGUAGES = ['zh-CN', 'en-US'] as const;
export type AppLanguage = (typeof APP_LANGUAGES)[number];
export const APP_THEMES = ['system', 'light', 'dark'] as const;
export type AppTheme = (typeof APP_THEMES)[number];
export type AppSettings = { language: AppLanguage; theme: AppTheme };

/** One product: the code its manual is written from, and where the manual goes. */
export type Project = {
  id: string;
  name: string;
  /** The folder of the code. */
  code: string;
  /** The folder of the requirement documents; empty without one. */
  requirements: string;
  /** The folder the finished manual is put into. */
  output: string;
  created_at: number;
  opened_at: number;
  /** How long the manual in work has been written so far. */
  spent_ms: number;
};
export type ProjectInput = Pick<Project, 'name' | 'code' | 'requirements' | 'output'> & { id?: string };
/** A project with how far its manual is, for the first page. */
export type ProjectCard = Project & {
  /** The folder of the code is not there. */
  missing: boolean;
  state: ManualState | null;
  /** 0 to 100. */
  percent: number;
};

/** What is in a folder the user chose. */
export type FolderLook = {
  exists: boolean;
  /** Source files in a code folder, documents in the other. */
  count: number;
  /** Counting stopped at the limit. */
  more: boolean;
  /** Excel files that can be a requirement list. */
  lists: { name: string; path: string }[];
  /** The source cannot be read as text, mostly because the company encrypts it. */
  encrypted: boolean;
};

export const MODEL_KINDS = ['openai', 'anthropic', 'gemini'] as const;
export type ModelKind = (typeof MODEL_KINDS)[number];
/** The key itself never comes back to the window. */
export type ModelSettings = { kind: ModelKind; address: string; model: string; hasKey: boolean };
/** Without `key` the saved one is used. */
export type ModelInput = { kind: ModelKind; address: string; model: string; key?: string };

/** Lines of a file, or what a search found. */
export type CodeView = {
  title: string;
  /** Number of the first line; null for lines that are no part of one file. */
  first: number | null;
  lines: string[];
  /** The line meant, counted from 0. */
  hit: number | null;
};

export const DOING_KINDS = [
  'purpose',
  'sum',
  'plan',
  'search',
  'files',
  'read',
  'standard',
  'take',
  'hand',
  'think',
  'write',
  'review',
  'build',
  'retry',
] as const;
/** What is being done at the moment. */
export type Doing = {
  kind: (typeof DOING_KINDS)[number];
  values: Record<string, string | number>;
  code: CodeView | null;
};
/** A chat at work: what it is asked about, and what it does for that. Several check at the same time. */
export type Working = {
  /** The place it works at: another chat takes it when this one is done. */
  id: number;
  /** The chapter, by its id; empty for work on the whole manual. */
  part: string;
  title: string;
  /** The points it looks for, or the files it reads through. */
  points: string[];
  doing: Doing;
};
/** Something that was done, `at` ms into the work. */
export type LogEntry = { id: number; at: number; key: string; values: Record<string, string | number> };

export type Progress = {
  state: ManualState | null;
  /** Null when it is still the one the window knows. */
  detail: ManualDetail | null;
  working: Working[];
  log: LogEntry[];
  spent_ms: number;
  percent: number;
};

export type AppInfo = {
  version: string;
  /** Where the window reaches the part of the program that runs the model. */
  port: number;
  /** Why nothing can be written: the part of the program that runs the model did not start. */
  failure: string | null;
};
