/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The text of a chapter as the agent hands it in: Markdown with headings, paragraphs, lists and
 * tables, plus `{{table:name}}` for a table filled from the list, and `{{figure:1}}` or
 * `{{keep_table:1}}` for a picture or a whole table the template's chapter has. A `Table: …` or `Figure: …` line next to one is its caption.
 */

export type Run = { text: string; bold: boolean };

export type Content =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'para'; runs: Run[] }
  | { kind: 'bullet'; runs: Run[] }
  | { kind: 'table'; rows: string[][]; caption: string }
  | { kind: 'filled'; name: string; caption: string }
  | { kind: 'figure'; number: number; caption: string }
  | { kind: 'kept'; number: number; caption: string };

const PLACEHOLDER = /^\{\{\s*(table|figure|keep_table)\s*:\s*([^{}]+?)\s*\}\}$/i;
const CAPTION = /^(table|figure|表|图)\s*[:：]\s*(\S.*)$/i;
const RULE_ROW = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;
const CJK_END = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]$/;
const CJK_START = /^[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/;

/** Bold is the only inline format a manual keeps; other marks are dropped. */
export function inlineRuns(text: string): Run[] {
  return text
    .replace(/`([^`]*)`/g, '$1')
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) =>
      /^\*\*[^*]+\*\*$/.test(part) ? { text: part.slice(2, -2), bold: true } : { text: part, bold: false }
    );
}

const tableCells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) =>
      cell
        .replace(/\\\|/g, '|')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/\*\*|`/g, '')
        .trim()
    );

/** Lines of one paragraph become one; Chinese needs no space between them. */
const joinLines = (lines: string[]): string =>
  lines.reduce((text, line) => (CJK_END.test(text) && CJK_START.test(line) ? text + line : `${text} ${line}`));

export function parseChapter(markdown: string): Content[] {
  const out: Content[] = [];
  let paragraph: string[] = [];
  /** A caption waiting for its table or figure below. */
  let caption: { figure: boolean; text: string } | null = null;
  const flush = () => {
    if (paragraph.length) out.push({ kind: 'para', runs: inlineRuns(joinLines(paragraph)) });
    paragraph = [];
  };
  const takeCaption = (figure: boolean): string => {
    const text = caption?.figure === figure ? caption.text : '';
    caption = null;
    return text;
  };
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    const placeholder = PLACEHOLDER.exec(line);
    const named = CAPTION.exec(line);
    const bullet = /^[-*+•]\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (heading) {
      flush();
      out.push({ kind: 'heading', level: heading[1].length, text: heading[2].replace(/\*\*|`/g, '') });
    } else if (placeholder) {
      flush();
      const [, kind, name] = placeholder;
      if (kind.toLowerCase() === 'table') out.push({ kind: 'filled', name, caption: takeCaption(false) });
      else if (kind.toLowerCase() === 'figure') {
        out.push({ kind: 'figure', number: Number(name), caption: takeCaption(true) });
      } else out.push({ kind: 'kept', number: Number(name), caption: takeCaption(false) });
    } else if (named) {
      flush();
      const figure = /^(?:figure|图)$/i.test(named[1]);
      const last = out.at(-1);
      const owner = figure ? last?.kind === 'figure' : last && ['table', 'filled', 'kept'].includes(last.kind);
      const next = lines.slice(index + 1).find((entry) => entry.trim());
      const leads = next && (figure ? /^\s*\{\{\s*figure/i : /^\s*(?:\||\{\{\s*(?:keep_)?table)/i).test(next);
      // A caption belongs to what follows it, else to what stands above.
      if (!leads && owner && last && 'caption' in last && !last.caption) last.caption = named[2];
      else caption = { figure, text: named[2] };
    } else if (line.startsWith('|')) {
      flush();
      const rows: string[][] = [];
      for (; index < lines.length && lines[index].trim().startsWith('|'); index++) {
        if (!RULE_ROW.test(lines[index].trim())) rows.push(tableCells(lines[index]));
      }
      index--;
      const width = Math.max(...rows.map((row) => row.length));
      out.push({
        kind: 'table',
        rows: rows.map((row) => [...row, ...Array<string>(width - row.length).fill('')]),
        caption: takeCaption(false),
      });
    } else if (bullet) {
      flush();
      out.push({ kind: 'bullet', runs: inlineRuns(bullet[1]) });
    } else if (/^\d+[.)、]\s*\S/.test(line)) {
      // Steps keep the numbers they were written with.
      flush();
      out.push({ kind: 'para', runs: inlineRuns(line) });
    } else paragraph.push(line);
  }
  flush();
  return out;
}

export const plainText = (content: Content): string => {
  switch (content.kind) {
    case 'heading':
      return content.text;
    case 'para':
    case 'bullet':
      return content.runs.map((run) => run.text).join('');
    case 'table':
      return [content.caption, ...content.rows.map((row) => row.join(' | '))].join('\n');
    default:
      return content.caption;
  }
};
