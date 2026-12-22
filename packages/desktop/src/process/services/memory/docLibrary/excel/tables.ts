/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Splits a sheet into its tables. A sheet often holds notes and several tables below each other,
 * each under its own title or header; read as one table, every row gets the first row as header.
 */

import { maskSecrets } from './secrets';

/** A row as Excel shows it: its number in the sheet and its cells from column A. */
export type SheetRow = {
  n: number;
  cells: string[];
  /** Every filled cell is bold or shaded, as header rows are. */
  emphasized?: boolean;
};

export type SheetTable = {
  kind: 'table';
  title: string | null;
  header: SheetRow;
  rows: SheetRow[];
};

export type SheetPart = { kind: 'note'; n: number; text: string } | SheetTable;

const HEADER_CELL_MAX = 60;
const NAMES_A_TABLE = /^(?:table\b|表\s*[\d:：]|表格)/i;

const filled = (row: SheetRow): string[] => row.cells.filter(Boolean);

/** The text of a row that says one thing; copies of its beginning further right do not count. */
function singleText(row: SheetRow): string | null {
  const [text, ...rest] = filled(row);
  return text && rest.every((cell) => text.startsWith(cell)) ? text : null;
}

/** Whether a row could name columns: several short, different texts and no plain values. */
function looksLikeHeader(row: SheetRow): boolean {
  const cells = filled(row);
  return (
    cells.length >= 2 &&
    new Set(cells).size === cells.length &&
    cells.every((cell) => cell.length <= HEADER_CELL_MAX && !/^[\d\s.,%:+-]+$|^[√×✓✗]$/.test(cell))
  );
}

/** Whether a row repeats a table's header: at least half of the columns, and two or more, agree. */
function repeatsHeader(row: SheetRow, header: SheetRow): boolean {
  const agree = row.cells.filter((cell, column) => cell && cell === header.cells[column]).length;
  return agree >= Math.max(2, Math.ceil(Math.min(filled(row).length, filled(header).length) / 2));
}

/** Drops header cells that repeat an earlier one above an empty column (a header filled too far right). */
function trimHeader(table: SheetTable): void {
  const { cells } = table.header;
  for (let column = cells.length - 1; column > 0; column--) {
    if (cells[column] && cells.indexOf(cells[column]) < column && !table.rows.some((row) => row.cells[column])) {
      cells[column] = '';
    }
  }
  while (cells.length > 0 && !cells.at(-1)) cells.pop();
}

function maskTable(table: SheetTable): void {
  for (const row of table.rows) {
    const shown = [...row.cells];
    row.cells = shown.map((cell, column) => maskSecrets(cell, table.header.cells[column] ?? '', shown));
  }
  // The first line of a list of names and values is taken for its header.
  const titles = [...table.header.cells];
  table.header.cells = titles.map((cell) => maskSecrets(cell, '', titles));
  if (table.title) table.title = maskSecrets(table.title, '', [table.title]);
}

/** The notes and tables of a sheet in reading order; `rows` leaves out the empty ones. */
export function sheetParts(rows: readonly SheetRow[]): SheetPart[] {
  const parts: SheetPart[] = [];
  let table: SheetTable | null = null;
  let title: { n: number; text: string } | null = null;

  const start = (header: SheetRow) => {
    table = { kind: 'table', title: title?.text ?? null, header: { ...header, cells: [...header.cells] }, rows: [] };
    title = null;
    parts.push(table);
  };

  rows.forEach((row, index) => {
    const current = table as SheetTable | null;
    const next = rows[index + 1];
    const gap = index > 0 && row.n - rows[index - 1].n > 1;
    const text = singleText(row);
    const leadsTable =
      text !== null &&
      next !== undefined &&
      looksLikeHeader(next) &&
      (!current || gap || repeatsHeader(next, current.header) || NAMES_A_TABLE.test(text));
    if (leadsTable) {
      title = { n: row.n, text };
      table = null;
    } else if (!current) {
      if (text !== null) parts.push({ kind: 'note', n: row.n, text: maskSecrets(text, '', [text]) });
      else start(row);
    } else if (
      repeatsHeader(row, current.header) ||
      // Without a title, only a header's look tells it from a row of texts after a blank line.
      (gap &&
        row.emphasized &&
        looksLikeHeader(row) &&
        (current.rows.some((entry) => !entry.emphasized) || filled(row).length !== filled(current.header).length))
    ) {
      start(row);
    } else {
      current.rows.push({ ...row, cells: [...row.cells] });
    }
  });

  const tables = parts.filter((part): part is SheetTable => part.kind === 'table');
  for (const entry of tables) {
    trimHeader(entry);
    maskTable(entry);
    if (!entry.title && tables.length > 1) entry.title = filled(entry.header)[0] ?? null;
  }
  return parts;
}
