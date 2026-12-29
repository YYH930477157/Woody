/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The text of a chapter as the agent hands it in: Markdown with headings, paragraphs, lists, notes
 * and tables, plus lines of their own for what the program puts in: `{{table:name}}` for a table
 * filled from the list, `{{figure:1}}` or `{{keep_table:1}}` for a picture or a whole table of the
 * template's chapter, `{{new_figure:what it shows}}` for a picture a person has to add. A
 * `Table: …` or `Figure: …` line next to one is its caption, and `{{ref:<caption or heading>}}` in
 * a sentence becomes its number.
 */

import { doubledValues } from './wording';

/** `ref`: the caption or heading whose number stands here; its text is only known in the document. */
export type Run = { text: string; bold: boolean; italic?: boolean; ref?: string };

export type Content =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'para'; runs: Run[] }
  /** `list` tells numbered lists apart; each counts from `start`. */
  | { kind: 'item'; ordered: boolean; list: number; start: number; level: number; runs: Run[] }
  | { kind: 'note'; urgent: boolean; runs: Run[] }
  | { kind: 'table'; rows: string[][]; caption: string }
  | { kind: 'filled'; name: string; caption: string }
  | { kind: 'figure'; number: number; caption: string }
  | { kind: 'kept'; number: number; caption: string }
  | { kind: 'new_figure'; shows: string; caption: string };

type Item = Extract<Content, { kind: 'item' }>;

const PLACEHOLDER = /^\{\{\s*(table|figure|keep_table|new_figure)\s*:\s*([^{}]+?)\s*\}\}$/i;
const CAPTION = /^(table|figure|表|图)\s*[:：]\s*(\S.*)$/i;
const RULE_ROW = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;
const RULE_LINE = /^(?:-{3,}|\*{3,}|_{3,})$/;
const BULLET = /^[-*+•]\s+(.*)$/;
const STEP = /^(\d{1,3})(?:[.)]\s+|、\s*)(\S.*)$/;
const CJK_END = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]$/;
const CJK_START = /^[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/;

const URGENT = 'caution|warning|danger|警告|小心|当心|危险';
const LABELS = `note|notice|important|tip|attention|hint|注|注意|说明|提示|${URGENT}`;
/** The word a note starts with, such as `NOTE:` or `注意：`. */
export const NOTE_LABEL = new RegExp(`^\\s*(?:${LABELS})\\s*[:：!！]`, 'i');
export const URGENT_LABEL = new RegExp(`^\\s*(?:${URGENT})\\s*[:：!！]`, 'i');
/** A note without the `>`: a paragraph that starts with such a word in bold. */
const BOLD_LABEL = new RegExp(`^\\*\\*(?:${LABELS})\\s*[:：!！]?\\s*\\*\\*`, 'i');
const ALERT = /^\[!(\w+)\]\s*/;

/** Levels of a list the document has: a point, one below it, and one below that. */
export const LIST_LEVELS = 3;

const INLINE = /(\{\{\s*ref\s*:[^{}]+\}\}|\*\*[^*]+\*\*|(?<![\w*])\*(?![\s*])[^*\n]*[^\s*]\*(?![\w*]))/i;
const REF = /^\{\{\s*ref\s*:\s*([^{}]+?)\s*\}\}$/i;

/** Bold, italic and references are the only inline formats a manual keeps. */
export function inlineRuns(text: string): Run[] {
  return text
    .replace(/`([^`]*)`/g, '$1')
    .split(INLINE)
    .filter(Boolean)
    .map((part): Run => {
      const ref = REF.exec(part)?.[1];
      if (ref) return { text: '', bold: false, ref };
      if (/^\*\*[^*]+\*\*$/.test(part)) return { text: part.slice(2, -2), bold: true };
      if (part.length > 2 && /^\*[^*]+\*$/.test(part)) return { text: part.slice(1, -1), bold: false, italic: true };
      return { text: part, bold: false };
    });
}

const CELL_REF = /(\{\{\s*ref\s*:[^{}]+\}\})/i;

/** The text of a table cell: references are the only format it may have. */
export const cellRuns = (text: string): Run[] =>
  text
    .split(CELL_REF)
    .filter(Boolean)
    .map((part): Run => {
      const ref = REF.exec(part)?.[1];
      return ref ? { text: '', bold: false, ref } : { text: part, bold: false };
    });

/** What a cell says without its references. */
export const plainCell = (text: string): string =>
  cellRuns(text)
    .map((run) => run.text)
    .join('');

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

/** `> [!WARNING] text`, `> **Warning:** text` and `**Warning:** text` are all the same note. */
function noteOf(text: string): Extract<Content, { kind: 'note' }> {
  const alert = ALERT.exec(text)?.[1];
  const words = alert
    ? `**${alert[0].toUpperCase()}${alert.slice(1).toLowerCase()}:** ${text.replace(ALERT, '')}`
    : text;
  const runs = inlineRuns(words);
  return { kind: 'note', urgent: URGENT_LABEL.test(runs.map((run) => run.text).join('')), runs };
}

const indentOf = (line: string): number => /^\s*/.exec(line)![0].replace(/\t/g, '    ').length;

export function parseChapter(markdown: string): Content[] {
  const out: Content[] = [];
  /** Lines of the block in work: a paragraph, or the point of a list they go on with. */
  let open: { lines: string[]; make: (text: string) => Content } | null = null;
  /** A caption waiting for its table or figure below. */
  let caption: { figure: boolean; text: string } | null = null;
  /** Indents of the points the current one is below. */
  let depths: number[] = [];
  let lists = 0;
  /** The numbered list last written to at each level, and its last number. */
  let counting: ({ list: number; last: number } | undefined)[] = [];
  /** Whether nothing but points stands between the last point and here. */
  let inList = false;

  const flush = () => {
    if (open) out.push(open.make(joinLines(open.lines)));
    open = null;
  };
  /** Something else than a point: the next list starts at the margin again. */
  const leaveList = () => {
    flush();
    depths = [];
    inList = false;
  };
  const takeCaption = (figure: boolean): string => {
    const text = caption?.figure === figure ? caption.text : '';
    caption = null;
    return text;
  };
  const point = (indent: number, number: number | null, text: string) => {
    flush();
    while (depths.length && indent <= depths.at(-1)!) depths.pop();
    const level = Math.min(depths.length, LIST_LEVELS - 1);
    depths.push(indent);
    counting = counting.slice(0, level + 1);
    let item: Omit<Item, 'runs'> = { kind: 'item', ordered: false, list: 0, start: 1, level };
    if (number !== null) {
      const before = counting[level];
      // Points in a row belong together whatever their numbers; after a table or a note the number tells.
      const goesOn = before && (inList || number === before.last + 1);
      // Steps below a numbered one are a level of its list: they start again below the next one.
      const above = counting[level - 1]?.list;
      const list = goesOn ? before.list : (above ?? ++lists);
      counting[level] = { list, last: goesOn ? before.last + 1 : number };
      item = { ...item, ordered: true, list, start: goesOn || above ? 1 : number };
    } else counting[level] = undefined;
    inList = true;
    open = { lines: [text], make: (words) => ({ ...item, runs: inlineRuns(words) }) };
  };

  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    const placeholder = PLACEHOLDER.exec(line);
    const named = CAPTION.exec(line);
    const step = STEP.exec(line);
    const bullet = BULLET.exec(line);
    if (!line) flush();
    else if (heading) {
      leaveList();
      counting = [];
      out.push({ kind: 'heading', level: heading[1].length, text: heading[2].replace(/\*\*|`/g, '') });
    } else if (placeholder) {
      leaveList();
      const [, kind, name] = placeholder;
      switch (kind.toLowerCase()) {
        case 'table':
          out.push({ kind: 'filled', name, caption: takeCaption(false) });
          break;
        case 'figure':
          out.push({ kind: 'figure', number: Number(name), caption: takeCaption(true) });
          break;
        case 'new_figure':
          out.push({ kind: 'new_figure', shows: name, caption: takeCaption(true) });
          break;
        default:
          out.push({ kind: 'kept', number: Number(name), caption: takeCaption(false) });
      }
    } else if (named) {
      leaveList();
      const figure = /^(?:figure|图)$/i.test(named[1]);
      const last = out.at(-1);
      const owner = figure
        ? last?.kind === 'figure' || last?.kind === 'new_figure'
        : last && ['table', 'filled', 'kept'].includes(last.kind);
      const next = lines.slice(index + 1).find((entry) => entry.trim());
      const leads = next && (figure ? /^\s*\{\{\s*(?:new_)?figure/i : /^\s*(?:\||\{\{\s*(?:keep_)?table)/i).test(next);
      // A caption belongs to what follows it, else to what stands above.
      if (!leads && owner && last && 'caption' in last && !last.caption) last.caption = named[2];
      else caption = { figure, text: named[2] };
    } else if (line.startsWith('|')) {
      leaveList();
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
    } else if (line.startsWith('>')) {
      const text = line.replace(/^(?:>\s*)+/, '');
      const goesOn = index > 0 && /^\s*>\s*\S/.test(lines[index - 1]) && !BULLET.test(text) && !BOLD_LABEL.test(text);
      if (!text) flush();
      else if (goesOn && open) open.lines.push(text);
      else {
        flush();
        inList = false;
        open = { lines: [text.replace(BULLET, '• $1')], make: noteOf };
      }
    } else if (RULE_LINE.test(line)) leaveList();
    else if (step) point(indentOf(lines[index]), Number(step[1]), step[2]);
    else if (bullet) point(indentOf(lines[index]), null, bullet[1]);
    else if (open) open.lines.push(line);
    else {
      leaveList();
      open = {
        lines: [line],
        make: BOLD_LABEL.test(line) ? noteOf : (text) => ({ kind: 'para', runs: inlineRuns(text) }),
      };
    }
  }
  flush();
  return out;
}

export const plainText = (content: Content): string => {
  switch (content.kind) {
    case 'heading':
      return content.text;
    case 'para':
    case 'item':
    case 'note':
      return content.runs.map((run) => run.text).join('');
    case 'table':
      return [content.caption, ...content.rows.map((row) => row.map(plainCell).join(' | '))].join('\n');
    case 'new_figure':
      return `${content.shows}\n${content.caption}`;
    default:
      return content.caption;
  }
};

/** What `{{ref:…}}` names in a chapter and in its tables filled from the list, each once. */
export function refsIn(content: readonly Content[], filled: readonly { rows: string[][] }[] = []): string[] {
  const cells = [...content.flatMap((part) => (part.kind === 'table' ? [part] : [])), ...filled];
  const runs = [
    ...content.flatMap((part): Run[] => ('runs' in part ? part.runs : [])),
    ...cells.flatMap(({ rows }) => rows.flat().flatMap(cellRuns)),
  ];
  return [...new Set(runs.flatMap(({ ref }): string[] => (ref ? [ref] : [])))];
}

const UNSUPPORTED: [what: string, pattern: RegExp][] = [
  ['a code block (```); write a table, steps or a sentence', /^\s*(?:```|~~~)/m],
  ['a picture as ![…](…); use {{figure:1}} or {{new_figure:what it must show}}', /!\[[^\]]*\]\([^)]*\)/],
  ['a link as […](…); write the words only, or {{ref:…}} for a place in this manual', /(?<!!)\[[^\]]+\]\([^)]*\)/],
  ['HTML tags', /<\/?(?:p|div|span|b|i|u|em|strong|sub|sup|table|tr|t[dh]|ul|ol|li|h\d|hr|img|a)\b[^>]*>/i],
  ['a footnote', /\[\^[^\]]+\]/],
  ['a check box', /^\s*[-*+]\s+\[[ xX]\]\s/m],
];
/** Naming a standard: its clauses have numbers of their own. */
const STANDARD = /\b(?:IEC|EN|ISO|IEEE|ANSI|DL|GB|OIML|MID)\b/;
const TYPED_NUMBER = [
  /\b(?:tables?|figures?|fig\.)\s+\d+(?:[-.]\d+)*/i,
  /\b(?:section|chapter)\s+\d+(?:\.\d+)*/i,
  /(?:^|[^\p{L}\p{N}]|[见如在由按与和及])[表图]\s*\d+/u,
  /第\s*\d+(?:\.\d+)*\s*[章节]/,
];

const SENTENCE_END = /(?<=[。；;！!？?])|(?<=\.)\s+(?=\p{Lu})/u;

/** What Word would show as typed signs, and numbers that nobody keeps right. */
export function formProblems(markdown: string, content: readonly Content[]): string[] {
  const problems = UNSUPPORTED.flatMap(([what, pattern]) => (pattern.test(markdown) ? [`the text has ${what}`] : []));
  const doubled = doubledValues(content.map(plainText).join('\n'));
  if (doubled.length) {
    problems.push(
      `values in two units (${doubled.slice(0, 8).join(', ')}): give each in one, the one a reader thinks in`
    );
  }
  const texts = content.filter((part) => 'runs' in part).map(plainText);
  const stars = texts.find((text) => text.includes('**'));
  if (stars) problems.push(`"**" without its other half near "${stars.slice(0, 60)}"`);
  const typed = texts
    .flatMap((text) => text.split(SENTENCE_END))
    .filter((sentence) => !STANDARD.test(sentence))
    .flatMap((sentence) => TYPED_NUMBER.flatMap((pattern): string[] => sentence.match(pattern) ?? []))
    .map((found) => found.trim());
  if (typed.length) {
    problems.push(
      `typed numbers of tables, figures or chapters (${[...new Set(typed)].slice(0, 8).join(', ')}): they are counted when the manual is built; write {{ref:<its caption or heading, exactly>}} instead`
    );
  }
  return problems;
}
