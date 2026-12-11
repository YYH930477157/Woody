/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Reads the text layer of a PDF with pdf.js, in this process. Lines are rebuilt from the text
 * positions, wide gaps become column breaks (" | ") so tables stay readable, page headers and
 * footers that repeat on most pages are dropped, and short numbered lines ("5.2 捕获对象",
 * "第三章 …") become headings. Scanned pages have no text layer and give nothing.
 */

import fs from 'fs';
import { createRequire } from 'node:module';
import path from 'path';
import type { Block, Extracted } from './blocks';
import { FILE_MAX_BYTES } from './extractOoxml';

/** One positioned piece of text, as pdf.js reports it (only what is used here). */
export type PdfItem = { str: string; x: number; y: number; width: number; height: number };
export type PdfLine = { text: string; y: number; height: number; columns: boolean };

const CJK = /[　-鿿＀-￯]/;

/** Rebuilds a page's lines from its text items, top to bottom. */
export function pageLines(items: PdfItem[]): PdfLine[] {
  const pieces = items.filter((item) => item.str.trim());
  if (pieces.length === 0) return [];
  pieces.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfItem[][] = [];
  for (const item of pieces) {
    const row = rows.at(-1);
    const tolerance = Math.max(2, (row?.[0].height ?? item.height) * 0.5);
    if (row && Math.abs(row[0].y - item.y) <= tolerance) row.push(item);
    else rows.push([item]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let text = '';
    let columns = false;
    let end = -Infinity;
    const size = Math.max(...row.map((item) => item.height)) || 10;
    for (const item of row) {
      const gap = item.x - end;
      if (text) {
        if (gap > size * 1.2) {
          text += ' | ';
          columns = true;
        } else if (gap > size * 0.2 && !(CJK.test(text.at(-1) ?? '') && CJK.test(item.str[0] ?? ''))) text += ' ';
      }
      text += item.str;
      end = item.x + item.width;
    }
    return { text: text.replace(/\s+/g, ' ').trim(), y: row[0].y, height: size, columns };
  });
}

const normalized = (text: string): string => text.replace(/\d+/g, '#').replace(/\s+/g, '');

/**
 * Lines repeated at the top or bottom of most pages (headers, footers, page numbers), as
 * normalized text, digits ignored.
 */
export function repeatedEdges(pages: PdfLine[][]): Set<string> {
  const counts = new Map<string, number>();
  for (const lines of pages) {
    const edges = new Set([...lines.slice(0, 2), ...lines.slice(-2)].map((line) => normalized(line.text)));
    for (const edge of edges) counts.set(edge, (counts.get(edge) ?? 0) + 1);
  }
  const needed = Math.max(3, Math.ceil(pages.length * 0.5));
  return new Set([...counts].filter(([, count]) => count >= needed).map(([text]) => text));
}

const CHAPTER = /^第[一二三四五六七八九十百零\d]+([章节条部篇])\s*\S/;
const NUMBERED = /^(\d{1,2}(?:\.\d{1,3}){0,4})\.?\s*([\p{Script=Han}A-Za-z(（].*)$/u;
const APPENDIX = /^(附录|Appendix|Annex)\s*[A-Z\d一二三四五六七八九十]+/i;

/** The heading level of a line, or null for body text. */
export function headingLevelOf(text: string, bodySize: number, size: number): number | null {
  if (text.length > 60 || /[。，；：,;:]$/.test(text) || /\|/.test(text)) return null;
  if (size < bodySize * 0.95) return null;
  const chapter = CHAPTER.exec(text);
  if (chapter)
    return chapter[1] === '章' || chapter[1] === '部' || chapter[1] === '篇' ? 1 : chapter[1] === '节' ? 2 : 3;
  if (APPENDIX.test(text)) return 1;
  const numbered = NUMBERED.exec(text);
  if (!numbered) return null;
  const parts = numbered[1].split('.');
  // "1 本标准适用于…" as a running sentence is not a heading; a heading is short.
  if (parts.length === 1 && (text.length > 30 || size < bodySize * 1.05)) return null;
  return parts.length;
}

/** Joins wrapped lines into paragraphs; headings and table rows stay on their own. */
export function pageBlocks(lines: PdfLine[], page: number, bodySize: number, drop: Set<string>): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let lastY: number | null = null;
  let lastHeight = bodySize;
  const flush = () => {
    if (para.length === 0) return;
    let text = '';
    for (const line of para) {
      const joinCjk = CJK.test(text.at(-1) ?? '') && CJK.test(line[0] ?? '');
      text += text && !joinCjk && !text.endsWith('-') ? ` ${line}` : line;
    }
    blocks.push({ kind: 'para', text, page });
    para = [];
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const isEdge = index < 2 || index >= lines.length - 2;
    if (isEdge && drop.has(normalized(line.text))) continue;
    const gap = lastY === null ? 0 : lastY - line.y;
    lastY = line.y;
    let level = headingLevelOf(line.text, bodySize, line.height);
    // "2.5 kV …" wrapped onto a new line of a paragraph is body text: headings stand apart or stand out.
    if (level !== null && para.length > 0 && line.height < bodySize * 1.05 && gap < lastHeight * 1.6) level = null;
    if (level !== null) {
      flush();
      blocks.push({ kind: 'heading', level, text: line.text, page });
      continue;
    }
    if (line.columns) {
      flush();
      blocks.push({ kind: 'para', text: line.text, page });
      continue;
    }
    // "1." or "a)" opens a list item; "2.5 kV" does not.
    const listStart = /^(\d{1,2}[).、](?!\d)|[•·▪◆■\-–]\s|[a-z][).]\s)/.test(line.text);
    if (gap > lastHeight * 1.8 || listStart) flush();
    lastHeight = line.height;
    para.push(line.text);
  }
  flush();
  return blocks;
}

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjs: Promise<PdfJs> | undefined;

/** Browser classes pdf.js only draws with; it builds one DOMMatrix as it loads. */
const RENDERING_CLASSES = ['DOMMatrix', 'ImageData', 'Path2D'] as const;

/**
 * pdf.js in Node fills in its drawing classes from the native @napi-rs/canvas package, which the
 * installer leaves out (it only reads text here). Empty stand-ins let it load; text extraction
 * never draws.
 */
export function standInRenderingClasses(scope: Record<string, unknown> = globalThis as Record<string, unknown>): void {
  for (const name of RENDERING_CLASSES) {
    if (!scope[name]) scope[name] = class {};
  }
}

const loadPdfJs = (): Promise<PdfJs> => {
  standInRenderingClasses();
  return (pdfjs ??= import('pdfjs-dist/legacy/build/pdf.mjs').catch((error: unknown) => {
    pdfjs = undefined;
    throw error;
  }));
};

/** pdf.js data folders (character maps for CJK fonts, standard fonts), with the trailing "/" pdf.js asks for. */
function dataFolder(name: string): string {
  // The main process is built as CommonJS; tests run modules without __filename.
  const from = typeof __filename === 'string' ? __filename : path.join(process.cwd(), 'index.js');
  const pkg = createRequire(from).resolve('pdfjs-dist/package.json');
  return `${path.join(path.dirname(pkg), name).replace(/\\/g, '/')}/`;
}

export async function extractPdf(file: string): Promise<Extracted> {
  const stat = await fs.promises.stat(file);
  if (stat.size > FILE_MAX_BYTES) throw new Error('tooLarge');
  const data = new Uint8Array(await fs.promises.readFile(file));
  const { getDocument } = await loadPdfJs();
  let document;
  try {
    document = await getDocument({
      data,
      cMapUrl: dataFolder('cmaps'),
      cMapPacked: true,
      standardFontDataUrl: dataFolder('standard_fonts'),
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      verbosity: 0,
    }).promise;
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    throw new Error(name === 'PasswordException' ? 'encrypted' : 'unreadable', { cause: error });
  }
  try {
    const pages: PdfLine[][] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      const items: PdfItem[] = [];
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const [a, b, , , x, y] = item.transform as number[];
        items.push({ str: item.str, x, y, width: item.width, height: item.height || Math.hypot(a, b) });
      }
      pages.push(pageLines(items));
      page.cleanup();
    }
    const all = pages.flat();
    if (all.length === 0) throw new Error('noText');
    const sizes = all.map((line) => line.height).toSorted((a, b) => a - b);
    const bodySize = sizes[Math.floor(sizes.length / 2)] || 10;
    const drop = repeatedEdges(pages);
    const blocks = pages.flatMap((lines, index) => pageBlocks(lines, index + 1, bodySize, drop));
    return { blocks, pages: document.numPages };
  } finally {
    await document.destroy();
  }
}
