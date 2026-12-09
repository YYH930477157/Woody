/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlaneSurveyBlock } from '@/common/types/todo/planeSurvey';

/**
 * Plane rich text (the editor's HTML) as lines of text, and the same HTML with its text hidden.
 * A company's description template shows as text that recurs across work items: its headings
 * ("原因分析：", "【解决方案】", a bold line, a table's field names) and its prompts. Everything else is
 * the work item's own content.
 */

export type HtmlBlock = {
  /** Structural elements from the outside in, e.g. "h3", "ul>li>p", "table>tr>td>p". */
  path: string;
  /** The line's text, whitespace collapsed. */
  text: string;
  /** A heading in front of the content on the same line: a bold run, "原因分析：" or "【原因分析】". */
  lead?: string;
  /** The lead is a bold run. */
  leadBold?: boolean;
  /** Every character is bold. */
  bold: boolean;
  images: number;
  /** Table cell position, from 0. */
  row?: number;
  col?: number;
};

const BLOCK_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'td',
  'th',
  'pre',
  'blockquote',
  'div',
  'dt',
  'dd',
  'caption',
  'figcaption',
]);
const PATH_TAGS = new Set([...BLOCK_TAGS, 'ul', 'ol', 'dl', 'table', 'tr']);
const VOID_TAGS = new Set(['br', 'img', 'hr', 'input', 'col', 'source', 'wbr', 'meta', 'link']);
const BOLD_TAGS = new Set(['strong', 'b']);
const SKIPPED_TAGS = new Set(['script', 'style']);
const KEPT_ATTRIBUTES = new Set([
  'class',
  'colspan',
  'rowspan',
  'data-type',
  'data-checked',
  'type',
  'checked',
  'start',
  'align',
]);
const MAX_HTML = 200_000;
const LEAD_MAX = 24;
const ATTRIBUTE_MAX = 80;

const TOKEN = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</g;
const ATTRIBUTE = /([^\s=/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g;

const NAMED: Record<string, string> = { nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === '#') {
      const value = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : match;
    }
    return NAMED[code.toLowerCase()] ?? match;
  });
}

/** Whitespace collapsed and trimmed: how texts are compared. */
export const normalizeText = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Length in characters, not UTF-16 units. */
export const textLength = (text: string): number => Array.from(text).length;

/** A heading written into the line itself: "【原因分析】…" or "原因分析：…", when content follows it. */
export function textLead(text: string): string | undefined {
  const match = text.match(/^【[^】]{1,22}】/) ?? text.match(/^[^：:]{1,22}[：:]/);
  const lead = match?.[0].trim();
  return lead && normalizeText(text.slice(match![0].length)) ? lead : undefined;
}

type Segment = { text: string; bold: boolean };

/** The lines of a description, in reading order. Empty paragraphs and cells are kept as empty lines. */
export function htmlBlocks(html: string | null | undefined): HtmlBlock[] {
  const source = (html ?? '').slice(0, MAX_HTML);
  const blocks: HtmlBlock[] = [];
  const stack: string[] = [];
  const opened: number[] = [];
  const tables: { row: number; col: number }[] = [];
  let segments: Segment[] = [];
  let images = 0;
  let boldDepth = 0;
  let skipping = 0;

  const path = (): string => stack.filter((tag) => PATH_TAGS.has(tag)).join('>');

  const emit = (force: boolean): void => {
    const raw = segments.map((segment) => segment.text).join('');
    const text = normalizeText(raw);
    if (!text && images === 0 && !force) {
      segments = [];
      return;
    }
    const visible = segments.map((segment) => ({ ...segment, text: segment.text.replace(/\s+/g, '') }));
    const total = visible.reduce((sum, segment) => sum + segment.text.length, 0);
    const boldChars = visible.reduce((sum, segment) => sum + (segment.bold ? segment.text.length : 0), 0);
    const block: HtmlBlock = { path: path() || 'text', text, bold: total > 0 && boldChars === total, images };
    const firstText = segments.findIndex((segment) => normalizeText(segment.text));
    if (firstText >= 0 && segments[firstText].bold && boldChars < total) {
      let end = firstText;
      while (end < segments.length && (segments[end].bold || !normalizeText(segments[end].text))) end += 1;
      const lead = normalizeText(
        segments
          .slice(firstText, end)
          .map((segment) => segment.text)
          .join('')
      );
      if (lead && textLength(lead) <= LEAD_MAX) {
        block.lead = lead;
        block.leadBold = true;
      }
    }
    block.lead ??= textLead(text);
    const table = tables.at(-1);
    if (table && stack.some((tag) => tag === 'td' || tag === 'th')) {
      block.row = Math.max(0, table.row);
      block.col = Math.max(0, table.col);
    }
    blocks.push(block);
    segments = [];
    images = 0;
  };

  for (const match of source.matchAll(TOKEN)) {
    const [token, closing, rawName] = match;
    if (token.startsWith('<!--')) continue;
    if (!rawName) {
      if (!skipping) segments.push({ text: decode(token === '<' ? '<' : token), bold: boldDepth > 0 });
      continue;
    }
    const name = rawName.toLowerCase();
    if (SKIPPED_TAGS.has(name)) {
      skipping = Math.max(0, skipping + (closing ? -1 : 1));
      continue;
    }
    if (skipping) continue;
    if (closing) {
      if (BOLD_TAGS.has(name)) boldDepth = Math.max(0, boldDepth - 1);
      const at = stack.lastIndexOf(name);
      if (at < 0) continue;
      if (BLOCK_TAGS.has(name)) emit(opened.at(-1) === blocks.length);
      // Close what the editor left open inside, too.
      while (stack.length > at) {
        const tag = stack.pop()!;
        if (BLOCK_TAGS.has(tag)) opened.pop();
        if (tag === 'table') tables.pop();
      }
      continue;
    }
    if (name === 'br') {
      emit(false);
      continue;
    }
    if (name === 'img') {
      images += 1;
      continue;
    }
    if (name === 'hr') {
      emit(false);
      blocks.push({ path: 'hr', text: '', bold: false, images: 0 });
      continue;
    }
    if (VOID_TAGS.has(name) || token.endsWith('/>')) continue;
    if (BOLD_TAGS.has(name)) boldDepth += 1;
    if (BLOCK_TAGS.has(name) || PATH_TAGS.has(name)) emit(false);
    if (name === 'table') tables.push({ row: -1, col: -1 });
    if (name === 'tr' && tables.length) tables[tables.length - 1] = { row: tables.at(-1)!.row + 1, col: -1 };
    if ((name === 'td' || name === 'th') && tables.length) tables.at(-1)!.col += 1;
    stack.push(name);
    if (BLOCK_TAGS.has(name)) opened.push(blocks.length);
  }
  emit(false);
  return blocks;
}

/**
 * Texts of a description that may be template text: whole short lines and the headings in front
 * of content. Table cells count only in the header row and the first column, where a template
 * names its fields; the other cells hold values. Each text says whether it looks like a heading
 * here: a line of its own, a bold run or a 【】 heading. A plain "word：" in front of content does
 * not, since content can start that way too (a customer's name, say).
 */
export function templateCandidates(blocks: HtmlBlock[], maxLength: number): Map<string, boolean> {
  const found = new Map<string, boolean>();
  const add = (text: string, heading: boolean) => found.set(text, Boolean(found.get(text)) || heading);
  for (const block of blocks) {
    if (block.row !== undefined && block.row > 0 && (block.col ?? 0) > 0) continue;
    if (block.text && textLength(block.text) <= maxLength) add(block.text, true);
    if (block.lead) add(block.lead, Boolean(block.leadBold) || block.lead.startsWith('【'));
  }
  return found;
}

/** A line as the report shows it: template text kept, the rest counted. */
export function maskBlock(block: HtmlBlock, keep: ReadonlySet<string>): PlaneSurveyBlock {
  const masked: PlaneSurveyBlock = { path: block.path, hidden: 0 };
  if (block.text && keep.has(block.text)) masked.text = block.text;
  else if (block.lead && keep.has(block.lead)) {
    masked.lead = block.lead;
    masked.hidden = textLength(normalizeText(block.text.slice(block.text.indexOf(block.lead) + block.lead.length)));
  } else masked.hidden = textLength(block.text);
  if (block.bold) masked.bold = true;
  if (block.images) masked.images = block.images;
  if (block.row !== undefined) masked.row = block.row;
  if (block.col !== undefined) masked.col = block.col;
  return masked;
}

function maskTextNode(raw: string, keep: ReadonlySet<string>): string {
  const text = normalizeText(decode(raw));
  if (!text || keep.has(text)) return raw;
  const lead = textLead(text);
  if (lead && keep.has(lead)) return `${lead}[${textLength(normalizeText(text.slice(lead.length)))}]`;
  return `[${textLength(text)}]`;
}

function keptAttributes(raw: string): string {
  const kept: string[] = [];
  for (const [, name, value] of raw.matchAll(ATTRIBUTE)) {
    const key = name.toLowerCase();
    if (!KEPT_ATTRIBUTES.has(key)) continue;
    const plain = (value ?? '')
      .replace(/^["']|["']$/g, '')
      .slice(0, ATTRIBUTE_MAX)
      .replace(/"/g, '&quot;');
    kept.push(value === undefined ? key : `${key}="${plain}"`);
  }
  return kept.length ? ` ${kept.join(' ')}` : '';
}

/**
 * The HTML with every text that is not template text replaced by its length in brackets, and only
 * layout attributes left (no links, image sources, mentions or ids), so its markup can be copied.
 */
export function maskHtml(html: string | null | undefined, keep: ReadonlySet<string>, max: number) {
  const parts: string[] = [];
  let skipping = 0;
  for (const match of (html ?? '').slice(0, MAX_HTML).matchAll(TOKEN)) {
    const [token, closing, rawName, attributes] = match;
    if (token.startsWith('<!--')) continue;
    if (!rawName) {
      if (!skipping) parts.push(maskTextNode(token, keep));
      continue;
    }
    const name = rawName.toLowerCase();
    if (SKIPPED_TAGS.has(name)) {
      skipping = Math.max(0, skipping + (closing ? -1 : 1));
      continue;
    }
    if (skipping) continue;
    parts.push(
      closing ? `</${name}>` : `<${name}${keptAttributes(attributes ?? '')}${token.endsWith('/>') ? ' /' : ''}>`
    );
  }
  const masked = parts.join('');
  return { html: masked.slice(0, max), truncated: masked.length > max };
}
