/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Reads a standard requirement list: one sheet with a row per requirement, and sheets with the
 * tables those requirements refer to (display lists, events, capture objects). Columns are found
 * by their titles, never by their place.
 */

import { readWorkbook, type SheetRow, type SheetTable, type WorkbookSheet } from '../docLibrary/excel';
import type { DetailTable, RequirementItem, RequirementList } from './types';

type Field = 'id' | 'title' | 'module' | 'supported' | 'requirement' | 'description' | 'notes';

/** Titles a column may have, best first; whole titles only: 需求 is not 需求模版. */
const TITLES: Record<Field, string[]> = {
  id: ['需求编号', '编号', '序号', 'requirement id', 'id', 'no', 'no.'],
  title: ['标题', '需求标题', '需求名称', 'title', 'name'],
  module: ['需求功能模块', '功能模块', '模块', 'function module', 'module'],
  supported: ['是否支持', '支持', 'supported', 'support'],
  requirement: ['需求', '需求内容', 'requirement', 'requirements'],
  description: ['描述', '需求描述', 'description'],
  notes: ['说明', '备注', 'notes', 'note', 'remark', 'remarks'],
};
const NEEDED: Field[] = ['module', 'supported', 'requirement'];

const YES = /^(?:是|支持|yes|y|true|√|✓|✔)$/i;
const NO = /^(?:否|不支持|no|n|false|×|✗|x)$/i;
const TICK = /^[√✓✔●]$/;
const MARK = /^(?:[√✓✔●○×✗/-]|n\/a)$/i;

const normal = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();
const STRUCK_PART = /~~([\s\S]*?)~~/g;
/** Whether all of a text is struck out, not just parts of it. */
const isStruck = (text: string): boolean => text.includes('~~') && !text.replace(STRUCK_PART, '').trim();
/** Text without the marks the reader puts around struck-out cells. */
export const plain = (text: string): string => (isStruck(text) ? text.replace(STRUCK_PART, '$1') : text).trim();

function fieldsOf(header: readonly string[]): Partial<Record<Field, number>> {
  const titles = header.map(normal);
  const found: Partial<Record<Field, number>> = {};
  for (const field of Object.keys(TITLES) as Field[]) {
    const column = TITLES[field].map((title) => titles.indexOf(title)).find((index) => index >= 0);
    if (column !== undefined) found[field] = column;
  }
  return found;
}

const tablesOf = (sheet: WorkbookSheet): SheetTable[] =>
  sheet.parts.filter((part): part is SheetTable => part.kind === 'table');

/** Sheets that look like the main list, the longest first. */
function mainSheets(sheets: readonly WorkbookSheet[]): { sheet: WorkbookSheet; tables: SheetTable[]; rows: number }[] {
  return sheets
    .map((sheet) => {
      const tables = tablesOf(sheet).filter((table) => {
        const fields = fieldsOf(table.header.cells);
        return NEEDED.every((field) => fields[field] !== undefined);
      });
      return { sheet, tables, rows: tables.reduce((sum, table) => sum + table.rows.length, 0) };
    })
    .filter(({ tables }) => tables.length > 0)
    .toSorted((a, b) => b.rows - a.rows);
}

function itemOf(row: SheetRow, fields: Partial<Record<Field, number>>): RequirementItem | null {
  const at = (field: Field): string => (fields[field] === undefined ? '' : (row.cells[fields[field]] ?? ''));
  const requirement = plain(at('requirement'));
  const title = plain(at('title'));
  if (!requirement && !title) return null;
  const supported = plain(at('supported'));
  return {
    ref: `R${row.n}`,
    id: plain(at('id')),
    title,
    module: plain(at('module')),
    supported: YES.test(supported) ? true : NO.test(supported) ? false : null,
    requirement,
    notes: [plain(at('description')), plain(at('notes'))].filter(Boolean).join('\n'),
    struck: isStruck(at('requirement')) || (!requirement && isStruck(at('title'))),
  };
}

function detailOf(table: SheetTable, sheet: string, id: string): DetailTable {
  // A column without a title still holds data; its letter names it.
  const width = Math.max(table.header.cells.length, ...table.rows.map((row) => row.cells.length));
  const titles: string[] = [];
  for (let column = 0; column < width; column++) {
    const title = plain(table.header.cells[column] ?? '').replace(/\s+/g, ' ') || `(column ${column + 1})`;
    titles.push(titles.includes(title) ? `${title} (${column + 1})` : title);
  }
  const used = titles.map((_, column) => table.rows.some((row) => row.cells[column]));
  const keep = titles.map((_, column) => column).filter((column) => used[column]);
  const marks = keep.filter((column) => {
    const cells = table.rows.map((row) => plain(row.cells[column] ?? '')).filter(Boolean);
    return cells.some((cell) => TICK.test(cell)) && cells.every((cell) => MARK.test(cell));
  });
  return {
    id,
    sheet,
    title: table.title ?? sheet,
    columns: keep.map((column) => titles[column]),
    marks: marks.map((column) => titles[column]),
    rows: table.rows.map((row) => {
      const texts = row.cells.filter(Boolean);
      return {
        ref: `${id}:${row.n}`,
        cells: keep.map((column) => plain(row.cells[column] ?? '')),
        struck: texts.length > 0 && texts.every((cell) => isStruck(cell)),
      };
    }),
  };
}

/** The list with the sheets that could be its main sheet; `sheet` picks one of them. */
export async function readRequirementList(
  file: string,
  sheet?: string
): Promise<RequirementList & { candidates: string[] }> {
  const sheets = await readWorkbook(file);
  const mains = mainSheets(sheets);
  const main = sheet ? mains.find((entry) => normal(entry.sheet.name) === normal(sheet)) : mains[0];
  if (!main) throw new Error(sheet ? 'manual.noSuchSheet' : 'manual.noMainSheet');
  const items = main.tables.flatMap((table) => {
    const fields = fieldsOf(table.header.cells);
    return table.rows.map((row) => itemOf(row, fields)).filter((item) => item !== null);
  });
  let count = 0;
  const tables = sheets
    .filter((entry) => !mains.some((candidate) => candidate.sheet === entry))
    .flatMap((entry) =>
      tablesOf(entry)
        .filter((table) => table.rows.length > 0)
        .map((table) => detailOf(table, entry.name, `T${++count}`))
    );
  return { sheet: main.sheet.name, items, tables, candidates: mains.map((entry) => entry.sheet.name) };
}

/** Columns about who does what until when. */
const INTERNAL_COLUMN = /负责人|责任人|进展|进度|需求确认|owner|assignee|responsible|progress/i;
export const isInternal = (column: string): boolean => INTERNAL_COLUMN.test(column);

/** Tick columns for a kind of product: its phases, wiring or model. */
const TYPE_COLUMN =
  /[单两三]相|型号|[表机]型|型$|接线|直接(?:式|接入|表)|直通|互感|\d\s*P(?:\d\s*W)?\b|\b(?:single|two|three|poly)[- ]?phase\b|\b[1-3][- ]?ph\b|\bwiring\b|\b(?:type|model|variant)s?\b|\bdirect connect|\bwhole current\b|\btransformer\b|\bCT\b/i;
/** Ticks that say something about the row, whatever else is in the title. */
const ROW_FACT = /是否|默认|使能|启用|\benabled?\b|\bdefault\b/i;
const isTypeColumn = (title: string): boolean => TYPE_COLUMN.test(title) && !ROW_FACT.test(title);

/** The tick columns of a list: the types of the product, and those that tell something about each row. */
export function tickColumns(tables: readonly DetailTable[]): { types: string[]; facts: string[] } {
  const all = [...new Set(tables.flatMap(({ marks }) => marks))];
  return { types: all.filter(isTypeColumn), facts: all.filter((title) => !isTypeColumn(title)) };
}

/**
 * The columns that say something about the product: no types, nothing about the project's work.
 * `types`: tick columns that stand for types, whatever their titles say.
 */
export const factColumns = (table: DetailTable, types: readonly string[] = []): string[] =>
  table.columns.filter(
    (column) =>
      !(table.marks.includes(column) && (isTypeColumn(column) || types.includes(column))) && !isInternal(column)
  );

/** Those of `types` a row is ticked for; null in a table without a column for any of them. */
export function typesTicked(table: DetailTable, cells: readonly string[], types: readonly string[]): string[] | null {
  const columns = table.marks.filter((column) => types.includes(column));
  return columns.length > 0 ? columns.filter((column) => TICK.test(cells[table.columns.indexOf(column)] ?? '')) : null;
}

/** Whether a row is for one of the types; a table without their columns is for all of them. */
export const rowApplies = (table: DetailTable, cells: readonly string[], types: readonly string[]): boolean =>
  typesTicked(table, cells, types)?.length !== 0;

/** Refs as ranges where they follow each other in `known`, for {@link expandRefs}. */
export function compactRefs(refs: readonly string[], known: readonly string[]): string[] {
  const places = refs.map((ref) => known.indexOf(ref)).filter((place) => place >= 0);
  const out: string[] = [];
  const group = (ref: string) => (/^R\d/.test(ref) ? 'R' : ref.split(':')[0]);
  places
    .toSorted((a, b) => a - b)
    .forEach((place, index, sorted) => {
      const [ref, before] = [known[place], known[sorted[index - 1]]];
      const follows = index > 0 && sorted[index - 1] === place - 1 && group(ref) === group(before) && /\d$/.test(ref);
      if (follows && !ref.startsWith('E'))
        out[out.length - 1] = `${out.at(-1)!.split('-')[0]}-${ref.replace(/^T\d+:/, '')}`;
      else out.push(ref);
    });
  return out;
}

/** Expands refs and ranges (`T3:4-40`, `R12-R20`) to the refs in `known`; what fits nothing is returned apart. */
export function expandRefs(refs: readonly string[], known: readonly string[]): { refs: string[]; unknown: string[] } {
  const all = new Set(known);
  const found = new Set<string>();
  const unknown: string[] = [];
  for (const raw of refs) {
    const ref = raw.trim().toUpperCase();
    const range = /^(R|T\d+:)(\d+)\s*[-–~]\s*(?:R|T\d+:)?(\d+)$/.exec(ref);
    const matches = range
      ? known.filter((entry) => {
          const n = entry.startsWith(range[1]) ? Number(entry.slice(range[1].length)) : Number.NaN;
          return n >= Number(range[2]) && n <= Number(range[3]);
        })
      : all.has(ref)
        ? [ref]
        : [];
    if (matches.length === 0) unknown.push(raw);
    for (const match of matches) found.add(match);
  }
  return { refs: [...found], unknown };
}
