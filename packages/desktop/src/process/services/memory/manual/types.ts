/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What a manual run keeps on disk, and the pieces it is made of. */

import type { BuiltinLanguage } from '@/common/types/todo/docStandards';
import type { ManualBuilt, ManualChanges } from '@/common/types/todo/manualRun';
import type { LineStatus } from '@process/services/cmake/workspace/compiled';
import type { ChangedPlace } from './update/codeChanges';

/** One row of the main requirement sheet; `ref` is its place (`R12` is row 12). */
export type RequirementItem = {
  ref: string;
  id: string;
  title: string;
  module: string;
  /** Null when the column holds neither yes nor no. */
  supported: boolean | null;
  requirement: string;
  /** Description and notes, for the reader of the requirement. */
  notes: string;
  /** Struck out in the list: a decision for the user. */
  struck: boolean;
};

export type DetailRow = { ref: string; cells: string[]; struck: boolean };

/** A table from the other sheets; its rows are `T3:45`, table 3, row 45 of its sheet. */
export type DetailTable = {
  id: string;
  sheet: string;
  title: string;
  columns: string[];
  /** Columns that only hold tick marks, such as one per wiring type. */
  marks: string[];
  rows: DetailRow[];
};

export type RequirementList = { sheet: string; items: RequirementItem[]; tables: DetailTable[] };
/** What a manual that is written from the code alone has for a list. */
export const NO_LIST: RequirementList = { sheet: '', items: [], tables: [] };

export type ManualModule = {
  name: string;
  /** Module names in the list that belong here; names of checklists when there is no list. */
  from: string[];
  /** Detail tables that belong here. */
  tables: string[];
  /** The template chapter it is written in, e.g. `C7`. */
  chapter: string;
};

export type ManualPlan = {
  /** The requirement list; empty when the manual is written from the code alone. */
  list: string;
  sheet?: string;
  /** The types of the product this manual is for: tick columns of the list, and names the user added. */
  types: string[];
  /** It says where the types differ. One from before that was written for the chosen types alone. */
  shared?: true;
  modules: ManualModule[];
  /**
   * The only modules of the list this manual is about; the others and their chapters are left out.
   * Without a list these are checklists, or areas of the product in the user's words.
   */
  only?: string[];
  /** The manual to write (.docx). */
  output: string;
  /** Texts to replace on the cover and in page headers and footers. */
  cover: Replacement[];
  /** Modules of the list with supported entries, and detail tables, that this manual leaves out. */
  not_covered?: { from: string[]; tables?: string[]; why: string }[];
  /** Chapters to write that the list has nothing for: they stay as the template has them. */
  no_entries?: { chapter: string; why: string }[];
  /** Chapters a person fills in, as the document standards said at the start. */
  by_hand?: string[];
  /** The build it is for, when the user chose one: the label of a Keil or IAR target. */
  build?: string;
  /** A second reader with a fresh context looks at every chapter once. */
  review?: boolean;
  /** The built-in template it is written in; left out for a template of the user. */
  language?: BuiltinLanguage;
  /** What the user asked for this one manual, in their words. */
  wishes?: string;
};

/** Written from the code alone: nothing but the checklists says what to look for. */
export const isFromCode = ({ list }: Pick<ManualPlan, 'list'>): boolean => !list;

/** `everywhere` also replaces it in the chapters that stay, as for the product's name. */
export type Replacement = { from: string; to: string; everywhere?: boolean };

/** A text that only keeps a place, such as 【产品名称】 or [Product name]. */
export const BLANK = /【[^【】]+】|\[[A-Z][^[\]]*\]/;
const BLANKS = new RegExp(BLANK, 'g');
/** What an agent gave, with a field that is null as one it left out. */
export const withoutNulls = (data: unknown): unknown => {
  if (Array.isArray(data)) return data.map(withoutNulls);
  if (typeof data !== 'object' || data === null) return data;
  return Object.fromEntries(
    Object.entries(data).flatMap(([key, value]) => (value === null ? [] : [[key, withoutNulls(value)]]))
  );
};

export const blanksIn = (text: string): string[] => text.match(BLANKS) ?? [];
export const isBlank = ({ from }: Replacement): boolean => BLANK.exec(from)?.[0] === from.trim();
/** Blanks of a template mean the same wherever they stand. */
export const goesEverywhere = (entry: Replacement): boolean => Boolean(entry.everywhere) || isBlank(entry);

/** What the template calls its own product, for which this manual has another name. */
export const formerNames = ({ plan }: ManualRun): Replacement[] =>
  plan.cover.filter((entry) => entry.everywhere && !isBlank(entry) && entry.from !== entry.to);
/** Text of the template as the manual will have it, so that nobody learns the former names from it. */
export function inNewNames(run: ManualRun, text: string): string {
  const former = formerNames(run).toSorted((a, b) => b.from.length - a.from.length);
  if (former.length === 0) return text;
  const pattern = former.map(({ from }) => from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return text.replace(new RegExp(pattern, 'g'), (found) => former.find(({ from }) => from === found)!.to);
}

/** `absent`: the entry asks for something not to be there, and it is not. */
export const VERDICTS = ['match', 'absent', 'differs', 'not_built', 'missing', 'cannot_tell'] as const;
export type Verdict = (typeof VERDICTS)[number];

export type Evidence = {
  file: string;
  line: number;
  seen: string;
  compiled?: LineStatus['state'];
  condition?: string;
  /** The function around the line, when the linker left it out of the program. */
  leftOut?: string;
};

/** A function, table or setting in the code, for one who looks for something. */
export type CodePlace = { file: string; start: number; end: number; kind: string; name: string; value?: string };

/** What a reader needs to know about an entry beyond that it is there, as the code has it. */
export const DETAILS = ['purpose', 'default', 'range', 'operation', 'conditions', 'result', 'by_type'] as const;
export type Details = Partial<Record<(typeof DETAILS)[number], string>>;

export type CheckResult = {
  verdict: Verdict;
  /** What the code does, when it differs. */
  value: string;
  /** Table rows: the cells the code has otherwise, by column title. */
  cells?: Record<string, string>;
  evidence: Evidence[];
  /** Missing: what was searched for. */
  searched: string[];
  note: string;
  /** Entries of the main sheet; only what the code says. Answers from before this was asked have none. */
  details?: Details;
  /** The types of the product that have it, when not all do and the list has no column that says so. */
  types?: string[];
};

/** Behavior in the code that the list does not have, or says is not supported (`ref`). */
export type ExtraFeature = {
  id: string;
  module: string;
  title: string;
  text: string;
  ref?: string;
  /** A row a detail table lacks: shown in tables filled from it, after row `after`. */
  row?: { after: string; cells: Record<string, string> };
  /** The types of the product that have it, when not all do. */
  types?: string[];
  evidence: Evidence[];
};

/** A line of a chapter's checklist. */
export type GuideQuestion = {
  /** `Q12`; the numbers go on from chapter to chapter. */
  id: string;
  text: string;
  /** Answered with the names of what there is, such as each load profile. */
  names?: boolean;
  /** Asked of everything that this other question names. */
  each?: string;
};
export type ChapterGuide = {
  /** Which checklists it is made of; another text is another checklist. */
  from: string[];
  names: string[];
  /** The chapter follows the order of the checklist, not that of the template. */
  ordered: boolean;
  questions: GuideQuestion[];
};

/** `none`: the product has nothing of the kind; `hardware`: no matter of its software; `unclear`: the user has to say. */
export const ANSWER_STATES = ['told', 'none', 'hardware', 'unclear'] as const;
export type GuideAnswer = {
  state: (typeof ANSWER_STATES)[number];
  text: string;
  /** What it is about, for a question asked of several. */
  of?: string;
  names?: string[];
  /** The types of the product it holds for, when not for all. */
  types?: string[];
  /** Entries of the list that say it already. */
  refs: string[];
  evidence: Evidence[];
  searched: string[];
};

export const CHOICES = ['code', 'requirement', 'omit', 'value'] as const;
export type Choice = (typeof CHOICES)[number];
export type Decision = { choice: Choice; value: string };

export type ManualTable = {
  /** The detail table the rows come from. */
  from: string;
  /** Rows to show, as refs or ranges; all when left out. */
  rows?: string[];
  /**
   * `merge` joins equal cells below each other, as for a group name. `as_listed`: the words of the list
   * stay, though they are in another language than the manual. `types`: for which types a row holds,
   * filled in by the program.
   */
  columns: {
    title: string;
    from?: string;
    values?: Record<string, string>;
    merge?: boolean;
    as_listed?: boolean;
    types?: boolean;
  }[];
  /** The template table to look like, counted in the chapter from 1. */
  like?: number;
};

export type ChapterText = {
  markdown: string;
  tables: Record<string, ManualTable>;
  covers: string[];
  left_out: { ref: string; why: string }[];
  /** The headings under which each line of the checklist is told; empty for the text before the first. */
  told?: Record<string, string[]>;
  /** The words it uses for the product, its parts, keys, modes and states, for the chapters after it. */
  terms?: string[];
  /** What it calls the types of the product, where that is another word than in the plan. */
  type_names?: Record<string, string>;
  /** What its entries said when it was written, as marks. */
  facts?: Record<string, string>;
  /** Entries it covered that are no longer in the list. */
  gone?: string[];
  /** Written again in the latest update. */
  updated?: boolean;
  /** What the user wants to be otherwise, in their words; it goes once the chapter is handed in again. */
  wishes?: string;
  /** What the second reader found; `done` once nothing is left to correct, `skipped` when no review came. */
  review?: 'done' | 'skipped' | string[];
};

/** Why an entry is looked at again: `open` had no answer yet, `types` one that is not for all types. */
export type RecheckReason = 'new' | 'list' | 'code' | 'open' | 'types';

/** An update of a manual to a new list or new code: what is looked at again, and what was known. */
export type ManualUpdate = {
  at: number;
  /** What changed, for the user. */
  changes: ManualChanges;
  /** Entries to check, those the list calls not supported included. */
  recheck: Record<string, RecheckReason>;
  /** The answers and decisions these entries had. */
  before: Record<string, { result?: CheckResult; decision?: Decision; requirement: string }>;
  /** Features beyond the list whose code changed; they count again once they are reported again. */
  extras: ExtraFeature[];
  /** The highest number an extra feature ever had. */
  lastExtra: number;
  /** Lines of the checklists to answer again, with the answers they had. */
  questions?: Record<string, GuideAnswer[]>;
  /** New and changed code, to look through for features the list does not have. */
  places: ChangedPlace[];
  /** The differences the user was told of before, as marks: only others are new. */
  seen: Record<string, string>;
  /** Entries that are no longer in the list. */
  removed: { ref: string; title: string; module: string }[];
  /** Chapters whose entries are all gone. */
  emptied: string[];
  /** Everything in the new list has a chapter, or a reason why it has none. */
  placed: boolean;
  /** The user was told of what it brought: the manual was finished since. */
  asked: boolean;
};

export type ManualRun = {
  version: 1;
  created_at: number;
  plan: ManualPlan;
  list: RequirementList;
  results: Record<string, CheckResult>;
  /** Check units answered in full; a unit may hold nothing to answer but its extras. */
  units_done: string[];
  /** How many chats check at the same time: the pieces of a manual of few chapters are cut for as many. */
  chats?: number;
  extras: ExtraFeature[];
  /** The checklist of each chapter as it was at the start; a manual from before there were any has none. */
  guides?: Record<string, ChapterGuide>;
  /** What the code says to each line, by its number. */
  answers?: Record<string, GuideAnswer[]>;
  /** The workbook of the differences, once written. */
  confirm: string | null;
  /** What the user wants otherwise than suggested; null as long as they changed nothing. */
  decisions: Record<string, Decision> | null;
  /** The chapters of the template at the start, by level and title: their ids are only their order. */
  outline?: string[];
  /** The marks of the code the answers were given for: a file in the same folder. */
  code?: string;
  /** Without a list: the chapters for which the last piece of the check asks what else there is. */
  rest?: string[];
  /** By chapter, where its subject probably is in that code, the likeliest first. */
  places?: Record<string, CodePlace[]>;
  /** By chapter, words of its subject that no source of the build has. */
  absent?: Record<string, string[]>;
  /** The folders with sources, and what of them the build takes in. */
  layout?: string[];
  update?: ManualUpdate;
  /** The differences the user looked at, as marks; in an update those are in `update.seen`. */
  looked?: Record<string, string>;
  /** Template chapters the user removes from this manual, or keeps as they are. */
  chapters: Record<string, 'keep' | 'delete'>;
  /** Chapters that go because one around them is removed. */
  removed_with?: string[];
  /** What the facts of a chapter were when it was given out to be written. */
  handed?: Record<string, string>;
  written: Record<string, ChapterText>;
  /** Files this run wrote, with their state then: one that was edited since is never written again. */
  outputs: Record<string, string>;
  /** The finished files; null when something was handed in or decided since. */
  built?: ManualBuilt | null;
};
