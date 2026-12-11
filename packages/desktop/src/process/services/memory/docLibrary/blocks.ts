/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * What a document reader produces (headings, paragraphs and tables in reading order), its full
 * text as Markdown, and its passages: cut by chapter, about {@link CHUNK_TARGET} characters each,
 * tables by rows with their header repeated.
 */

export type Block =
  | { kind: 'heading'; level: number; text: string; page?: number }
  | { kind: 'para'; text: string; page?: number }
  | { kind: 'table'; rows: string[][]; page?: number };

export type Extracted = { blocks: Block[]; pages?: number };

export type Chunk = { n: number; section: string[]; page?: number; text: string };

export const CHUNK_TARGET = 800;
export const CHUNK_MAX = 1200;
const OVERLAP = 120;
/** Text before a table this short goes into the table's first passage (a caption, a lead-in). */
const TABLE_INTRO_MAX = 300;
/**
 * Rows per table passage. A question is usually about one row (a parameter, an object, an
 * event), and its vector match fades as more rows share the passage: measured with
 * Qwen3-Embedding on a 15-row parameter table, 3 rows ranked the asked row first where 15 did not.
 */
export const TABLE_ROWS_MAX = 3;

const clean = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t 　]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const cellText = (cell: string): string => clean(cell).replace(/\n+/g, ' ').replace(/\|/g, '\\|');

/** A Markdown table row. */
export const tableRow = (cells: string[]): string => `| ${cells.map(cellText).join(' | ')} |`;

const tableLines = (rows: string[][]): string[] => {
  if (rows.length === 0) return [];
  const width = Math.max(...rows.map((row) => row.length));
  const pad = (row: string[]) => [...row, ...Array.from({ length: width - row.length }, () => '')];
  const [head, ...body] = rows.map(pad);
  return [tableRow(head), `|${' --- |'.repeat(width)}`, ...body.map(tableRow)];
};

/** The full text: the title, headings by level, paragraphs and tables. */
export function toMarkdown(title: string, blocks: Block[]): string {
  const out: string[] = [`# ${title}`];
  let page: number | undefined;
  for (const block of blocks) {
    if (block.page !== undefined && block.page !== page) {
      page = block.page;
      out.push(`<!-- page ${page} -->`);
    }
    if (block.kind === 'heading') {
      out.push(`${'#'.repeat(Math.min(Math.max(1, block.level) + 1, 6))} ${clean(block.text)}`);
    } else if (block.kind === 'para') {
      const text = clean(block.text);
      if (text) out.push(text);
    } else {
      const table = tableLines(block.rows).join('\n');
      if (table) out.push(table);
    }
  }
  return `${out.join('\n\n')}\n`;
}

/** Splits text longer than the maximum at sentence ends, else hard at the maximum. */
function splitLong(text: string): string[] {
  if (text.length <= CHUNK_MAX) return [text];
  const sentences = text.match(/[^。！？；.!?;\n]+[。！？；.!?;\n]*/g) ?? [text];
  const parts: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > CHUNK_TARGET) {
      parts.push(current);
      current = '';
    }
    let rest = sentence;
    while (rest.length > CHUNK_MAX) {
      parts.push(rest.slice(0, CHUNK_MAX));
      rest = rest.slice(CHUNK_MAX);
    }
    current += rest;
  }
  if (current) parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** The end of a passage carried into the next one, cut at a sentence start when there is one. */
function overlapOf(text: string): string {
  if (text.length <= OVERLAP) return text;
  const tail = text.slice(-OVERLAP);
  const start = tail.search(/(?<=[。！？；.!?;\n])\s*\S/);
  return (start > 0 ? tail.slice(start) : tail).trim();
}

/** Passages by chapter. Headings start a new passage; tables are cut by rows with the header kept. */
export function chunkBlocks(blocks: Block[]): Chunk[] {
  const chunks: Chunk[] = [];
  let section: string[] = [];
  let parts: string[] = [];
  let length = 0;
  let page: number | undefined;

  const emit = (text: string, at: number | undefined) => {
    if (text.trim()) chunks.push({ n: chunks.length, section: [...section], page: at, text: text.trim() });
  };
  const flush = (carry: boolean) => {
    if (parts.length === 0) return;
    const text = parts.join('\n');
    emit(text, page);
    parts = carry ? [overlapOf(text)] : [];
    length = carry ? parts[0].length : 0;
    // Clear page even when carrying overlap so the next passage records the page of its own content.
    page = undefined;
  };
  const addText = (text: string, at: number | undefined) => {
    for (const piece of splitLong(text)) {
      if (length > 0 && length + piece.length > CHUNK_TARGET) flush(true);
      if (parts.length === 0 || page === undefined) page = at;
      parts.push(piece);
      length += piece.length + 1;
    }
  };

  for (const block of blocks) {
    if (block.kind === 'heading') {
      flush(false);
      const level = Math.max(1, block.level);
      section = [...section.slice(0, level - 1), clean(block.text)];
      continue;
    }
    if (block.kind === 'para') {
      const text = clean(block.text);
      if (text) addText(text, block.page);
      continue;
    }
    const lines = tableLines(block.rows);
    if (lines.length === 0) continue;
    // A short lead-in (a caption) stays with the table; a longer text is its own passage.
    const intro = length > 0 && length <= TABLE_INTRO_MAX ? parts.join('\n') : '';
    const introPage = page;
    if (!intro) flush(false);
    else {
      parts = [];
      length = 0;
    }
    const [head, rule, ...rows] = lines;
    let batch: string[] = [];
    let batchLength = 0;
    let first = true;
    const emitRows = () => {
      if (batch.length === 0) return;
      const text = [first && intro ? intro : '', head, rule, ...batch].filter(Boolean).join('\n');
      emit(text, first && intro ? (introPage ?? block.page) : block.page);
      first = false;
      batch = [];
      batchLength = 0;
    };
    if (rows.length === 0) {
      emit([intro, head].filter(Boolean).join('\n'), intro ? (introPage ?? block.page) : block.page);
    }
    for (const row of rows) {
      if (batch.length >= TABLE_ROWS_MAX || (batch.length > 0 && batchLength + row.length > CHUNK_MAX)) emitRows();
      batch.push(row);
      batchLength += row.length + 1;
    }
    emitRows();
    page = undefined;
  }
  flush(false);
  return chunks;
}

/** What is searched and embedded: the passage with its document and chapter in front. */
export const passageText = (title: string, chunk: Pick<Chunk, 'section' | 'text'>): string =>
  `${[title, ...chunk.section].join(' > ')}\n${chunk.text}`;

/** How many chapters a document has. */
export const sectionCount = (blocks: Block[]): number => blocks.filter((block) => block.kind === 'heading').length;
