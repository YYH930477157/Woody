/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The user manual in work, as the workbench shows it. The state itself is in the project's `.woody/manual`. */

import dayjs from 'dayjs';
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
  /** What the manual does unless the user wants it otherwise. */
  suggested: ManualChoice;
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
  /** All texts of the cover that are filled in; left out when nothing about it was asked. */
  cover?: ManualCover[];
};

export type ManualQuestions = {
  differences: ManualDifference[];
  chapters: ManualChapter[];
  /** Texts of the cover and the page headers, as in the view. */
  cover: ManualCover[];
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

/**
 * `everywhere` also replaces it in the chapters that stay; `left` marks a text that is still the
 * template's and that nobody has said anything about.
 */
export type ManualCover = { from: string; to: string; everywhere?: boolean; left?: boolean };

/** A blank of the template for the day, such as 【日期】. */
export const isDateBlank = (text: string): boolean => /日期】$|\bdate\]$/i.test(text);

/** Whether a text has a name as a word of its own: "DM-1" is not in "DM-100". */
export const hasName = (text: string, name: string): boolean => {
  const isWord = (character: string | undefined) => /[a-z0-9]/i.test(character ?? '');
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const isPart = (isWord(name[0]) && isWord(text[at - 1])) || (isWord(name.at(-1)) && isWord(text[at + name.length]));
    if (name && !isPart) return true;
  }
  return false;
};
/** The types a text names when it leaves others out, though the manual is for all of them. */
export const typesAlone = (text: string, types: readonly string[]): string[] => {
  const named = types.filter((type) => hasName(text, type));
  return named.length < types.length ? named : [];
};

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** Characters Windows does not allow in file names (names typed in the app hold no control characters). */
const UNSAFE_NAME = /[<>:"/\\|?*]+/g;
export const withoutReserved = (name: string): string => name.replace(UNSAFE_NAME, '');

/** The file of the user manual, named after the workbench and the day in the language it is written in, e.g. 北辰A1_用户手册_2026-12-06.docx. */
export function manualFileName(
  t: Translate,
  workbenchName: string,
  language?: BuiltinLanguage,
  now = Date.now()
): string {
  const date = dayjs(now).format('YYYY-MM-DD');
  const project = withoutReserved(workbenchName).replace(/\s+/g, '') || 'project';
  return t(`team.workbench.docs.${language ? `manualFileIn.${language}` : 'manualFile'}`, { project, date });
}

/** The file with an addition to its name. */
export const namedFor = (file: string, addition: string): string =>
  file.replace(/\.docx$/i, `_${withoutReserved(addition).replace(/\s+/g, ' ').trim()}.docx`);

/** How the file of a manual of some modules is told from the whole one, in the language of the manual. */
export const partName = (t: Translate, modules: readonly string[], language?: BuiltinLanguage | null): string =>
  modules.length === 1
    ? modules[0]
    : t(`team.workbench.docs.manualDrive.start.${language ? `modulesFileIn.${language}` : 'modulesFile'}`, {
        count: modules.length,
      });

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
  /** It was written for some types of the product and is for all of them now: everything is checked again. */
  types?: true;
};

export type ManualView = {
  output: string;
  /** Empty when it is written from the code alone. */
  list: string;
  types: string[];
  /** The modules it is limited to; empty for the whole manual. */
  only: string[];
  /** Everything in the list has a chapter, or a reason why it has none; only then all checks are known. */
  placed: boolean;
  checked: { done: number; total: number };
  written: { done: number; total: number };
  /** Entries per verdict, `extra` included. */
  verdicts: Record<string, number>;
  /** Points where list and code do not agree, and those of them the user has not looked at. */
  differences: number;
  fresh: number;
  /** Lines of the checklists that neither list nor code answers. */
  questions: number;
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
  /** The chapters that are written, for changes to one of them. */
  chapters: { id: string; title: string }[];
  /** Of the built-in template it is written in; null for one of the user, and for a manual from before that was kept. */
  language: BuiltinLanguage | null;
  /** The finished file was changed by hand: a new one does not have that. */
  edited: boolean;
};

/** The document that says what every file of the code is for. It is there before anything is looked up. */
export type ManualOverview = {
  /** Its full path. */
  file: string;
  /** Woody keeps one it generated up to date; one the user imported or changed is theirs. */
  source: 'generated' | 'imported' | 'edited';
  /** What the file was called that the user imported; empty for any other. */
  name: string;
  /** Files of code it says something about, of all there are. */
  described: number;
  total: number;
  /** What is read through at the moment, a library counting as one; null at any other time. */
  reading: { done: number; total: number } | null;
  updated_at: number;
};
/** The document itself, and what it says by file. */
export type ManualOverviewText = { text: string; entries: { files: string[]; text: string }[] };

/** One of the places where a chat works on a manual, and what it does there. */
export type ManualLane = {
  /** Stays the same when another chat takes the place. */
  id: number;
  step: {
    kind: 'read' | 'plan' | 'place' | 'check' | 'write' | 'review' | 'build';
    title: string;
    position: number;
    total: number;
    /** The chapter it is about, by its id in the template; empty for work on the whole manual. */
    part: string;
    /** The points a check looks for there, or the files that are read through. */
    points: string[];
  } | null;
  /** The chat that works on the piece, or did last. */
  conversation_id: string | null;
  /** The agent waits until the user allows a tool in that chat. */
  approval: boolean;
  /** Why its last try failed. */
  message: string;
};

export type ManualDrive = ManualLane & {
  /** `stuck`: a piece was not finished after several tries. */
  state: 'running' | 'stopped' | 'stuck' | 'failed' | 'done';
  /** Chats that check other pieces at the same time. */
  others: ManualLane[];
};

export type ManualState = {
  /** The template a new manual is built from; `name` is that of the user's own file. */
  template: { builtin: BuiltinLanguage } | { name: string };
  /** Null as long as nobody has read the code through or brought a document along. */
  overview: ManualOverview | null;
  run: ManualView | null;
  drive: ManualDrive | null;
};

/** Woody stopped handing out the work: it is done or cannot go on. */
export type ManualNotice = {
  team_id: string;
  /** The name of the workbench. */
  name: string;
  state: Exclude<ManualDrive['state'], 'running' | 'stopped'>;
  /** Points of a finished one where list and code do not agree and that the user has not looked at. */
  differences: number;
};

/** An area of the product that a checklist asks about, with its name in either language. */
export type ManualArea = { name: string; called: Record<BuiltinLanguage, string> };

export type ManualListInfo = {
  sheet: string;
  /** Sheets that could be the main one. */
  sheets: string[];
  entries: number;
  modules: number;
  /** Modules with something to write, to choose from. */
  names: string[];
  /** Tick columns of the detail tables that stand for types of the product, such as its wiring. */
  types: string[];
};

/** The configured build, null without one, and the Keil and IAR targets to choose from. */
export type ManualBuilds = { current: string | null; choices: string[] };

export type ManualStartInput = {
  team_id: string;
  /** Empty to write it from the code alone. */
  list: string;
  sheet?: string;
  types: string[];
  /** Only these modules of the list, or areas without one, are checked and written; all of them when left out. */
  modules?: string[];
  output: string;
  /** A second chat reads every chapter. */
  review: boolean;
  /** The build to judge by, one of those listed; the configured one when left out. */
  build?: string;
  /** The language of the built-in template, and with it of the manual. */
  language?: BuiltinLanguage;
  /** Gives up the manual in work. */
  restart?: boolean;
};

export type ManualUpdateInput = {
  team_id: string;
  /** The list as it is now, maybe under another name; empty for a manual without one. */
  list: string;
  sheet?: string;
  output: string;
  cover: ManualCover[];
  build?: string;
  /** For a manual of only some modules: those to write as well, or all that are left. */
  add?: string[] | 'all';
};

/** A place in the code that proves an answer. */
export type ManualPlace = { file: string; line: number; seen: string };
/** What is known about one thing a chapter has to tell: a line of its checklist, or an entry of the list. */
export type ManualPoint = {
  id: string;
  text: string;
  /**
   * `open`: nobody has looked yet; `none`: the product has nothing of the kind; `hardware`: no matter of its
   * software; `unclear`: the user has to say; `differs`: the code does otherwise than the list says.
   */
  state: 'open' | 'told' | 'none' | 'hardware' | 'unclear' | 'differs';
  /** What was found out; `of` when it is about one of several. */
  answers: { of: string; text: string; places: ManualPlace[] }[];
};
export type ManualRunText = { text: string; bold?: boolean; italic?: boolean };
/** A piece of a written chapter, to be shown on the screen. */
export type ManualBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'para' | 'item' | 'note'; mark?: string; level?: number; runs: ManualRunText[] }
  | { kind: 'table'; caption: string; columns: string[]; rows: string[][] }
  | { kind: 'picture'; caption: string };
/** One chapter of a manual in work. */
export type ManualPart = {
  /** Its chapter in the template. */
  id: string;
  title: string;
  module: string;
  /** What it still needs; `empty` when the code has nothing of it, so that it is left out. */
  needs: 'check' | 'write' | 'review' | 'nothing' | 'empty';
  points: ManualPoint[];
  blocks: ManualBlock[];
  /** What the second reader found, until it is corrected. */
  remarks: string[];
};
export type ManualDetail = {
  /** Another one when anything changed. */
  stamp: string;
  parts: ManualPart[];
  /** The part in work, and while it is checked the points looked for. */
  now: { part: string; points: string[] } | null;
};
