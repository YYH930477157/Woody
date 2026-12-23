/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Document standards: how the documentation expert writes the documents the company asks for.
 * One set for the whole app, kept in the user's data folder; the expert reads it through the todo
 * MCP's doc_standard tool. Templates are copied into that folder and never leave the computer.
 */

import type { DocFormat } from './docFormat';

/** The documents the expert writes: user manual, order specification, requirement consistency check. */
export const DOC_STANDARD_KINDS = ['manual', 'spec', 'check'] as const;
export type DocStandardKind = (typeof DOC_STANDARD_KINDS)[number];

/** File types a kind's template may be: Word for the manual and the specification, Excel for the check. */
export const DOC_TEMPLATE_EXTENSIONS: Record<DocStandardKind, readonly string[]> = {
  manual: ['docx'],
  spec: ['docx'],
  check: ['xlsx'],
};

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
};

export type DocStandard = {
  kind: DocStandardKind;
  /** The rules in the user's words (Markdown); empty leaves the expert to its own defaults. */
  rules: string;
  template: DocTemplate | null;
  /** User manual only: the chapters that are not fixed. */
  chapters?: ChapterLabel[];
  /** Fonts, headings and tables as the user ticked them; it wins over the template. */
  format?: DocFormat;
  updated_at: number;
};

export type DocStandards = {
  standards: Record<DocStandardKind, DocStandard>;
  /** Where the code keeps the defaults the documents report; shared by every kind. */
  code_guide: string;
  updated_at: number;
};

/** Whether the user set anything about a kind of document. */
export const isStandardSet = ({ template, rules, format }: DocStandard): boolean =>
  Boolean(template || rules.trim() || Object.keys(format ?? {}).length);

/** Text to save; what is left out keeps its saved value. */
export type DocStandardsSaveParams = {
  rules?: Partial<Record<DocStandardKind, string>>;
  format?: Partial<Record<DocStandardKind, DocFormat>>;
  code_guide?: string;
};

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
