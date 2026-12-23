/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The format of a kind of document as the user ticks it in the settings. A part that is not ticked,
 * and a value that is left out, follow the template.
 */

import type { DocSampleFacts, DocSampleFormat } from './docStandards';

export const DOC_FORMAT_PARTS = [
  'body',
  'heading1',
  'heading2',
  'heading3',
  'caption',
  'table',
  'table_header',
  'table_cell',
] as const;
export type DocFormatPart = (typeof DOC_FORMAT_PARTS)[number];

export const DOC_ALIGNS = ['left', 'center', 'right', 'both'] as const;
export type DocAlign = (typeof DOC_ALIGNS)[number];
export const DOC_POSITIONS = ['above', 'below'] as const;
export type DocPosition = (typeof DOC_POSITIONS)[number];
/** `full`: as wide as the text; `auto`: as wide as its contents need. */
export const TABLE_WIDTHS = ['full', 'auto'] as const;
export const TABLE_PLACES = ['left', 'center', 'right'] as const;
export const CELL_VERTICALS = ['top', 'center', 'bottom'] as const;
/** A header row without shading. */
export const NO_FILL = 'none';

export type DocPartFormat = {
  /** Font for Latin text and digits. */
  latin?: string;
  /** Font for Chinese text. */
  east_asian?: string;
  size_pt?: number;
  bold?: boolean;
  align?: DocAlign;
  /** First-line indent in characters. */
  first_line_chars?: number;
  /** Where the caption of a table or a figure stands. */
  table_position?: DocPosition;
  figure_position?: DocPosition;
  /** Six hex digits, or `none`. */
  fill?: string;
  width?: (typeof TABLE_WIDTHS)[number];
  /** Where a table stands that is narrower than the text. */
  place?: (typeof TABLE_PLACES)[number];
  /** Width of all lines of a table; 0 for none. */
  border_pt?: number;
  /** Six hex digits. */
  border_color?: string;
  /** Least height of a row; 0 lets the text decide. */
  row_height_cm?: number;
  vertical?: (typeof CELL_VERTICALS)[number];
  /** Space between the lines of a cell and its text. */
  margin_side_cm?: number;
  margin_top_cm?: number;
  /** A row may go on on the next page. */
  rows_split?: boolean;
  /** The header row stands on every page the table is on. */
  repeat_header?: boolean;
};
export type DocFormatField = keyof DocPartFormat;
export type DocFormat = Partial<Record<DocFormatPart, DocPartFormat>>;

const HEADING = ['latin', 'east_asian', 'size_pt', 'align', 'bold'] as const;

/** What can be chosen for each part, in the order shown. */
export const DOC_FORMAT_FIELDS: Record<DocFormatPart, readonly DocFormatField[]> = {
  body: ['latin', 'east_asian', 'size_pt', 'align', 'first_line_chars'],
  heading1: HEADING,
  heading2: HEADING,
  heading3: HEADING,
  caption: [...HEADING, 'table_position', 'figure_position'],
  table: [
    'width',
    'place',
    'border_pt',
    'border_color',
    'row_height_cm',
    'vertical',
    'margin_side_cm',
    'margin_top_cm',
    'repeat_header',
    'rows_split',
  ],
  // Font and size of the header row are those of the table's text.
  table_header: ['fill', 'align', 'bold'],
  table_cell: ['latin', 'east_asian', 'size_pt', 'align'],
};

const isOneOf = (values: readonly string[]) => (value: unknown) => typeof value === 'string' && values.includes(value);
const isBetween = (min: number, max: number) => (value: unknown) =>
  typeof value === 'number' && value >= min && value <= max;
/** A font name goes into the document's XML and into what the expert reads: one plain line. */
const isFont = (value: unknown) => typeof value === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} _.()-]{0,59}$/u.test(value);

const isColor = (value: unknown) => typeof value === 'string' && /^[0-9A-F]{6}$/.test(value);
const isSwitch = (value: unknown) => typeof value === 'boolean';

const VALID: Record<DocFormatField, (value: unknown) => boolean> = {
  latin: isFont,
  east_asian: isFont,
  size_pt: isBetween(5, 72),
  bold: isSwitch,
  align: isOneOf(DOC_ALIGNS),
  first_line_chars: isBetween(0, 8),
  table_position: isOneOf(DOC_POSITIONS),
  figure_position: isOneOf(DOC_POSITIONS),
  fill: (value) => value === NO_FILL || isColor(value),
  width: isOneOf(TABLE_WIDTHS),
  place: isOneOf(TABLE_PLACES),
  border_pt: isBetween(0, 6),
  border_color: isColor,
  row_height_cm: isBetween(0, 5),
  vertical: isOneOf(CELL_VERTICALS),
  margin_side_cm: isBetween(0, 2),
  margin_top_cm: isBetween(0, 2),
  rows_split: isSwitch,
  repeat_header: isSwitch,
};

export const isFormatValue = (field: DocFormatField, value: unknown): boolean => VALID[field](value);

/** Only parts and values that can be chosen; a part without any value is left out. */
export function cleanFormat(value: unknown): DocFormat {
  const given = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return Object.fromEntries(
    DOC_FORMAT_PARTS.flatMap((part): [DocFormatPart, DocPartFormat][] => {
      const chosen = (given[part] && typeof given[part] === 'object' ? given[part] : {}) as Record<string, unknown>;
      const kept = DOC_FORMAT_FIELDS[part].flatMap((field) =>
        VALID[field](chosen[field]) ? [[field, chosen[field]] as const] : []
      );
      return kept.length ? [[part, Object.fromEntries(kept) as DocPartFormat]] : [];
    })
  );
}

const textOf = (format: DocSampleFormat | null | undefined) =>
  format && {
    latin: format.latin,
    east_asian: format.east_asian,
    size_pt: format.size_pt,
    align: format.align,
    bold: format.bold,
    first_line_chars: format.first_line_chars,
  };

/** The format a document has, as if every part of it had been ticked. */
export function formatFromFacts({ body, headings, captions, tables }: DocSampleFacts): DocFormat {
  const heading = (level: number) => textOf(headings.find((entry) => entry.level === level));
  const caption = captions.table ?? captions.figure;
  return cleanFormat({
    body: textOf(body),
    heading1: heading(1),
    heading2: heading(2),
    heading3: heading(3),
    caption: caption && {
      ...textOf(caption),
      table_position: captions.table?.position,
      figure_position: captions.figure?.position,
    },
    ...(tables.count > 0
      ? {
          table: {
            width: tables.full_width ? 'full' : undefined,
            place: tables.place,
            border_pt: tables.border_pt,
            border_color: tables.border_color,
            row_height_cm: tables.row_height_cm,
            vertical: tables.vertical,
            margin_side_cm: tables.margin_side_cm,
            margin_top_cm: tables.margin_top_cm,
            rows_split: tables.rows_split,
            // Written tables always had this, whatever the template does: long ones are hard to read without.
            repeat_header: true,
          },
          table_header: {
            fill: tables.header_fill?.toUpperCase() ?? NO_FILL,
            bold: tables.header_bold,
            align: tables.header_align,
          },
          table_cell: textOf(tables.cell),
        }
      : {}),
  });
}
