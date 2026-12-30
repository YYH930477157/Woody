/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Document standards: how the documentation expert writes the user manual the company asks for.
 * One set for the whole app, kept in the user's data folder; the expert reads it through the todo
 * MCP's doc_standard tool. Templates are copied into that folder and never leave the computer.
 */

import type { DocFormat } from './docFormat';

/** The documents the expert writes. */
export const DOC_STANDARD_KINDS = ['manual'] as const;
export type DocStandardKind = (typeof DOC_STANDARD_KINDS)[number];

/** The file type of a template and of a sample. */
export const DOC_TEMPLATE_EXTENSION = 'docx';

/** Languages of the template for the user manual that Woody brings along. */
export const BUILTIN_LANGUAGES = ['zh', 'en'] as const;
export type BuiltinLanguage = (typeof BUILTIN_LANGUAGES)[number];
export const isBuiltinLanguage = (value: unknown): value is BuiltinLanguage =>
  (BUILTIN_LANGUAGES as readonly unknown[]).includes(value);
/** The language of the built-in template: the one the user chose, else that of the app. */
export const builtinLanguageOf = (chosen: BuiltinLanguage | undefined, appLanguage: string): BuiltinLanguage =>
  chosen ?? (appLanguage.startsWith('zh') ? 'zh' : 'en');

export type DocTemplate = {
  /** The name of the file the user picked. */
  name: string;
  /** The copy kept in the data folder; the expert copies it again before writing. */
  path: string;
  saved_at: number;
};

/** The built-in documentation expert (AionCore assistant id). */
export const DOC_EXPERT_ID = 'woody-doc-specialist';

/** Where a chapter of the user manual comes from: kept as it is, written by the expert, or filled in by a person. */
export const CHAPTER_SOURCES = ['fixed', 'generated', 'by_hand'] as const;
export type ChapterSource = (typeof CHAPTER_SOURCES)[number];

/**
 * The source of a template chapter that is not fixed. Chapters are found by title, so the label
 * holds when the template is changed; `nth` tells equal titles of one level apart.
 */
export type ChapterLabel = { title: string; level: number; nth: number; source: Exclude<ChapterSource, 'fixed'> };

/** A chapter of the template as the settings show it; `inherited` when the one above it decides. */
export type TemplateChapter = {
  id: string;
  level: number;
  /** As Word shows it, e.g. `7.2`; empty when not numbered. */
  number: string;
  title: string;
  nth: number;
  source: ChapterSource;
  inherited: boolean;
  /** Names of the checklists it is written by, when the expert writes it. */
  guides?: string[];
};

/**
 * What a chapter about one kind of function has to tell, a line each, the most important first.
 * Points below a line such as "每条负荷曲线：" or "For each port:" are asked of each of them.
 */
export type ModuleGuide = {
  id: string;
  name: string;
  /** It is for chapters with one of these words in the title. */
  words: string[];
  /** Empty: no checklist for these chapters. */
  text: string;
};
/** `changed`: one Woody brings along, with changes of the user; `own`: added by the user. */
export type ModuleGuideView = ModuleGuide & { origin: 'builtin' | 'changed' | 'own' };

export const GUIDE_TEXT_MAX = 6_000;
export const GUIDE_NAME_MAX = 40;
export const GUIDE_WORDS_MAX = 30;

export type DocStandard = {
  kind: DocStandardKind;
  /** The rules in the user's words (Markdown); empty leaves the expert to its own defaults. */
  rules: string;
  template: DocTemplate | null;
  /** User manual only: the chapters that are not fixed. */
  chapters?: ChapterLabel[];
  /** User manual only: the language of the built-in template, used while there is none of the user's. */
  builtin?: BuiltinLanguage;
  /** User manual only: checklists the user changed or added. */
  guides?: ModuleGuide[];
  /** Fonts, headings and tables as the user ticked them; it wins over the template. */
  format?: DocFormat;
  updated_at: number;
};

export type DocStandards = {
  standards: Record<DocStandardKind, DocStandard>;
  /** Where the code keeps the defaults the documents report. */
  code_guide: string;
  /** How many chats check the code for a manual at the same time; a matter of this computer, never exported. */
  check_chats: number;
  updated_at: number;
};

/** Text to save; what is left out keeps its saved value. */
export type DocStandardsSaveParams = {
  rules?: Partial<Record<DocStandardKind, string>>;
  format?: Partial<Record<DocStandardKind, DocFormat>>;
  code_guide?: string;
  check_chats?: number;
};

/** Most chats that check the code for a manual at the same time, and as many as there are unless the user wants fewer. */
export const CHECK_CHATS_MAX = 3;
export const isCheckChats = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= CHECK_CHATS_MAX;

/** Longest rules and code guide kept (characters). */
export const DOC_RULES_MAX = 30_000;
export const DOC_CODE_GUIDE_MAX = 10_000;

export const isDocStandardKind = (value: unknown): value is DocStandardKind =>
  typeof value === 'string' && (DOC_STANDARD_KINDS as readonly string[]).includes(value);

/** A paragraph or character format as Word resolves it from the style chain. */
export type DocSampleFormat = {
  /** Font for Latin text. */
  latin: string | null;
  /** Font for Chinese text. */
  east_asian: string | null;
  size_pt: number | null;
  bold: boolean;
  align: 'left' | 'center' | 'right' | 'both' | null;
  /** First-line indent in characters, when the style indents by characters. */
  first_line_chars: number | null;
};

export type DocSampleHeading = DocSampleFormat & {
  level: number;
  /** The style's name in the template, which officecli takes as styleName. */
  style: string;
  /** How the level is numbered, e.g. "1.2.3"; null when not numbered. */
  numbering: string | null;
};

export type DocSampleCaption = DocSampleFormat & {
  style: string;
  /** The label and numbering, e.g. "Table 1 - ". */
  label: string;
  position: 'above' | 'below';
};

export type DocSampleTables = {
  count: number;
  /** The fill most shaded header rows have, e.g. "D9D9D9"; null when none is shaded. */
  header_fill: string | null;
  /** Other header fills found, when the sample is not consistent. */
  other_fills: string[];
  /** Tables whose header row is not shaded. */
  unshaded: number;
  header_bold: boolean;
  header_align: 'left' | 'center' | 'right' | 'both' | null;
  border_pt: number | null;
  border_color: string | null;
  full_width: boolean;
  place: 'left' | 'center' | 'right';
  /** Least height of a usual row; 0 when the text decides. */
  row_height_cm: number;
  vertical: 'top' | 'center' | 'bottom';
  margin_side_cm: number;
  margin_top_cm: number;
  /** Rows may go on on the next page. */
  rows_split: boolean;
  cell: DocSampleFormat | null;
  repeat_header: boolean;
};

export type DocSampleTable = {
  /** The caption text without its number. */
  caption: string;
  columns: string[];
};

export type DocSampleSection = {
  level: number;
  /** The heading's number as Word shows it, e.g. "7.2"; empty when not numbered. */
  number: string;
  title: string;
  tables: DocSampleTable[];
  figures: number;
};

export type DocSamplePart = {
  /** Texts of the cells of its table, or its lines. */
  texts: string[];
  /** Field codes such as PAGE, NUMPAGES. */
  fields: string[];
  pictures: number;
};

/** What a sample document shows about the company's format, read on this computer. */
export type DocSampleFacts = {
  file: string;
  page: {
    paper: 'A4' | 'A3' | 'Letter' | null;
    landscape: boolean;
    width_mm: number;
    height_mm: number;
    margins_mm: { top: number; right: number; bottom: number; left: number };
  } | null;
  body: (DocSampleFormat & { style: string }) | null;
  headings: DocSampleHeading[];
  captions: { table: DocSampleCaption | null; figure: DocSampleCaption | null };
  tables: DocSampleTables;
  header: DocSamplePart | null;
  footer: DocSamplePart | null;
  front: {
    /** Cover lines before the first table or heading. */
    cover: string[];
    /** Columns of the revision table, when the front matter has one. */
    revision_columns: string[] | null;
    toc: boolean;
    toc_title: string | null;
  };
  outline: DocSampleSection[];
  /** The outline was cut at this many sections. */
  outline_truncated: boolean;
};
