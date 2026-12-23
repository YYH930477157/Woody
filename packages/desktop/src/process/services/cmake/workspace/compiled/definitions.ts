/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The definitions in a C source file: functions, macros, tables, constants. Not a full parser, only
 * enough to tell where each one is and what it says, so that two versions of a file can be compared
 * piece by piece and a line can be put down to the function it is in.
 */

import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { blankComments, DIRECTIVE, stripComments } from './conditions';

/** Lines from `start` to `end` and what they say, without comments and layout. */
export type DefinitionPart = { start: number; end: number; text: string };

export type Definition = DefinitionPart & {
  /**
   * `call`: a macro used outside of functions, such as one that registers something. `include`: its
   * name is the file as written, or `*NAME` when a macro names it.
   */
  kind: 'function' | 'macro' | 'data' | 'enum' | 'type' | 'declaration' | 'call' | 'include';
  names: string[];
  /** The `#if` conditions around it. */
  conditions: string[];
  /** Entries of a table. */
  rows: DefinitionPart[];
  /** Constants of an enum with their values as written: `BASE+2` for the second after `BASE`. */
  values: Record<string, string>;
};

export const C_SOURCE = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|inc|inl|def|tbl)$/i;
const ASM_SOURCE = /\.(?:s|asm|s79)$/i;
const IGNORED = /^(?:\..*|node_modules|CMakeFiles|_deps)$/i;
const MAX_FILES = 20_000;
const MAX_BYTES = 16 * 1024 * 1024;

/** Source text in the encodings embedded projects use. */
export function decodeSource(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

/** Spaces only count between words and inside strings. */
const tidy = (text: string): string =>
  text
    .split(/("(?:[^"\\]|\\.)*")/)
    .map((part, index) =>
      index % 2
        ? part
        : part
            .replace(/\s+/g, ' ')
            .replace(/ ?([^\w\s]) ?/g, '$1')
            .trimStart()
    )
    .join('')
    .trim();

const ATTRIBUTES = /\b(?:__attribute__|__attribute|__declspec|__at|_Alignas|_Pragma|__pragma)\s*\(/g;
/** The text without attributes and their arguments. */
function withoutAttributes(text: string): string {
  let out = text;
  for (let match = ATTRIBUTES.exec(out); match; match = ATTRIBUTES.exec(out)) {
    let depth = 0;
    let end = match.index + match[0].length - 1;
    for (; end < out.length; end++) {
      if (out[end] === '(') depth++;
      else if (out[end] === ')' && --depth === 0) break;
    }
    out = `${out.slice(0, match.index)} ${out.slice(end + 1)}`;
    ATTRIBUTES.lastIndex = 0;
  }
  return out;
}

const INCLUDE = /include(?:_next)?\s*(?:"([^"]+)"|<([^>]+)>|([A-Za-z_]\w*))/;
const NAME = /[A-Za-z_]\w*/g;
const lastName = (text: string): string | undefined => text.match(NAME)?.at(-1);

type Item = {
  start: number;
  end: number;
  /** With strings blanked, for its structure; with them, for what it says. */
  shape: string;
  text: string;
  /** Only what is outside of brackets. */
  flat: string;
  conditions: string[];
  parts: DefinitionPart[];
  part: DefinitionPart | null;
  /** The text up to the first `{`. */
  head: string | null;
};

/** Words that say how a function is kept, not what it returns. */
const STORAGE = /\b(?:static|extern|inline|__inline|__inline__|__forceinline|__weak|__irq)\s*$/;
/**
 * The function named before its body: the last `name(` with a type before it, as macros with
 * arguments may stand in front (`RAM("x") void f(void)`), behind, or for the type
 * (`FUNC(void, CODE) F_Main(void)`). Without a type it is a macro that makes a function
 * (`TASK(name, arg)`).
 */
function calledIn(head: string): string | undefined {
  let depth = 0;
  let last: string | undefined;
  let found: string | undefined;
  for (const match of head.matchAll(/([A-Za-z_]\w*)\s*\(|[()]/g)) {
    const name = match[1];
    if (match[0] === ')') depth--;
    else {
      const before = head.slice(0, match.index).trimEnd();
      if (name && depth === 0) {
        last = name;
        const isTyped = /[\w*&:]$/.test(before) && !STORAGE.test(before);
        const followsMacro = before.endsWith(')') && /[a-z]/.test(name) && !/[a-z]/.test(found ?? '');
        if (isTyped || followsMacro) found = name;
      }
      depth++;
    }
  }
  return found ?? last;
}

/** What an item is, from the text before its body. */
function describe(item: Item): Pick<Definition, 'kind' | 'names'> {
  const head = withoutAttributes(item.head ?? item.shape).trim();
  const flat = withoutAttributes(item.flat).replace(/\{\}|\[\]/g, ' ');
  const assigned = /[^=!<>]=(?!=)/.test(item.flat);
  if (/^typedef\b/.test(head)) {
    const name = lastName(flat.replace(/;.*$/, ''));
    return { kind: /^typedef\s+enum\b/.test(head) && item.head !== null ? 'enum' : 'type', names: name ? [name] : [] };
  }
  const called = calledIn(head);
  if (item.head !== null && called && !assigned) return { kind: 'function', names: [called] };
  const tag = /^(?:(?:static|const|extern|volatile)\s+)*(struct|union|enum|class)\b\s*([A-Za-z_]\w*)?/.exec(head);
  if (item.head !== null && tag && !assigned) {
    return { kind: tag[1] === 'enum' ? 'enum' : 'type', names: tag[2] ? [tag[2]] : [] };
  }
  if (!assigned && /^[A-Za-z_]\w*\s*\(\)\s*;?\s*$/.test(flat)) return { kind: 'call', names: [] };
  if (!assigned && (/^extern\b/.test(head) || (/\(/.test(flat) && !/\(\s*\*/.test(head)))) {
    return { kind: 'declaration', names: called ? [called] : [lastName(flat) ?? ''].filter(Boolean) };
  }
  const pointer = /\(\s*\*\s*(?:(?:const|volatile)\s+)*([A-Za-z_]\w*)/.exec(head)?.[1];
  const names = pointer
    ? [pointer]
    : flat
        .replace(/;.*$/, '')
        .split(',')
        .map((part) => lastName(part.replace(/=.*$/, '')))
        .filter((name) => name !== undefined);
  return { kind: 'data', names };
}

/** The constants of an enum; one without a value counts on from the one before. */
function constantsOf(parts: DefinitionPart[]): Record<string, string> {
  const values: Record<string, string> = {};
  let base = '';
  let offset = -1;
  for (const { text } of parts) {
    const [, name, value] = /^(?:#\S+ )*([A-Za-z_]\w*)(?:=(.*))?$/.exec(text) ?? [];
    if (!name) continue;
    if (value === undefined) offset++;
    else [base, offset] = [value, 0];
    values[name] = `${base}+${offset}`;
  }
  return values;
}

/** Entries that share a line belong together: a table of plain numbers has no rows to speak of. */
function rowsOf(parts: DefinitionPart[]): DefinitionPart[] {
  const rows: DefinitionPart[] = [];
  for (const part of parts) {
    const last = rows.at(-1);
    if (last && last.end === part.start) {
      last.end = part.end;
      last.text += `,${part.text}`;
    } else rows.push({ ...part });
  }
  return rows.length > 1 ? rows : [];
}

export function definitionsIn(source: string): Definition[] {
  const shapes = blankComments(source).split(/\r?\n/);
  const texts = stripComments(source).split(/\r?\n/);
  const out: Definition[] = [];
  /** Conditions in force, with the depth of brackets where each began: every branch starts from it. */
  const conditions: { shown: string; group: string[]; depth: number }[] = [];
  let item: Item | null = null;
  let depth = 0;
  const shown = (): string[] => conditions.map((entry) => entry.shown);

  const closePart = (current: Item): void => {
    if (!current.part) return;
    const inner = shown().slice(current.conditions.length);
    const text = tidy(current.part.text);
    // An entry that is only there under a condition changes with it.
    if (text)
      current.parts.push({ ...current.part, text: [...inner.map((entry) => `#${tidy(entry)}`), text].join(' ') });
    current.part = null;
  };
  const close = (): void => {
    if (!item) return;
    closePart(item);
    const { start, end, parts } = item;
    const { kind, names } = describe(item);
    const text = tidy(item.text);
    if (text && text !== ';') {
      out.push({
        kind,
        names,
        start,
        end,
        text,
        conditions: item.conditions,
        rows: kind === 'data' ? rowsOf(parts) : [],
        values: kind === 'enum' ? constantsOf(parts) : {},
      });
    }
    item = null;
    depth = 0;
  };

  for (let index = 0; index < shapes.length; index++) {
    const n = index + 1;
    const [, word, firstRest = ''] = DIRECTIVE.exec(shapes[index]) ?? [];
    if (word) {
      let whole = texts[index];
      let rest = firstRest;
      while (/\\\s*$/.test(shapes[index]) && index + 1 < shapes.length) {
        index++;
        whole = `${whole.replace(/\\\s*$/, ' ')}${texts[index]}`;
        rest = `${rest.replace(/\\\s*$/, ' ')}${shapes[index]}`;
      }
      const condition = tidy(rest);
      if (word === 'if' || word === 'ifdef' || word === 'ifndef') {
        const text = word === 'if' ? condition : `${word === 'ifdef' ? '' : '!'}defined(${condition})`;
        conditions.push({ shown: text, group: [text], depth });
      } else if ((word === 'elif' || word === 'else') && conditions.length) {
        const top = conditions.at(-1)!;
        const before = `!(${top.group.join('||')})`;
        top.shown = word === 'elif' ? `${before}&&${condition}` : before;
        if (word === 'elif') top.group.push(condition);
        depth = top.depth;
      } else if (word === 'endif') conditions.pop();
      else if (word === 'define') {
        const name = /^\s*(\w+)/.exec(rest)?.[1];
        const text = tidy(whole);
        if (name) {
          const place = { start: n, end: index + 1, text, conditions: shown() };
          out.push({ kind: 'macro', names: [name], ...place, rows: [], values: {} });
        }
      } else if (word === 'include' || word === 'include_next') {
        const [, quoted, system, named] = INCLUDE.exec(whole) ?? [];
        const name = quoted ?? system ?? (named && `*${named}`);
        const place = { start: n, end: index + 1, text: tidy(whole), conditions: shown() };
        if (name) out.push({ kind: 'include', names: [name.trim()], ...place, rows: [], values: {} });
      }
      if (item) {
        const current = item as Item;
        current.text += ` ${whole}\n`;
        current.end = index + 1;
      }
      continue;
    }
    const shape = shapes[index];
    const text = texts[index];
    for (let column = 0; column < shape.length; column++) {
      const char = shape[column];
      if (!item) {
        if (/[\s;}]/.test(char)) continue;
        const place = { start: n, end: n, shape: '', text: '', flat: '', conditions: shown() };
        item = { ...place, parts: [], part: null, head: null };
      }
      const current: Item = item;
      current.end = n;
      const opens = char === '{' || char === '(' || char === '[';
      const closes = char === '}' || char === ')' || char === ']';
      if (char === '{' && depth === 0) {
        if (/^(?:extern\s*"_*"|(?:inline\s+)?namespace(?:\s+\w+)?)\s*$/.test(current.shape)) {
          // What is in here stands for itself; the closing bracket is passed over later.
          item = null;
          continue;
        }
        current.head ??= current.shape;
      }
      const inBody = current.head !== null && depth === 1;
      if (inBody && (char === ',' || char === '}')) closePart(current);
      else if (depth > 0 && current.head !== null && !(depth === 1 && closes) && (current.part || /\S/.test(char))) {
        current.part ??= { start: n, end: n, text: '' };
        current.part.end = n;
        current.part.text += text[column] ?? char;
      }
      if (depth === 0 || (depth === 1 && closes)) current.flat += char;
      current.shape += char;
      current.text += text[column] ?? char;
      if (opens) depth++;
      else if (closes) depth = Math.max(0, depth - 1);
      if (depth > 0) continue;
      if (char === ';' || (char === '}' && describe(current).kind === 'function')) close();
    }
    if (item) {
      const current = item as Item;
      current.shape += ' ';
      current.text += '\n';
      if (depth === 0) current.flat += ' ';
      if (current.part) current.part.text += '\n';
    }
  }
  close();
  return out;
}

/** The C and assembler files under a folder, as absolute paths; build folders only give their headers. */
export async function listSources(root: string): Promise<string[]> {
  const files: string[] = [];
  let level = [{ folder: root, built: false }];
  while (level.length > 0 && files.length < MAX_FILES) {
    // oxlint-disable-next-line no-await-in-loop -- one level of folders after another
    const listings = await Promise.all(
      level.map(({ folder }) => fs.readdir(folder, { withFileTypes: true }).catch((): Dirent[] => []))
    );
    const next: typeof level = [];
    listings.forEach((entries, index) => {
      const { folder } = level[index];
      const built = level[index].built || entries.some((entry) => entry.name === 'CMakeCache.txt');
      for (const entry of entries) {
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) {
          if (!IGNORED.test(entry.name)) next.push({ folder: full, built });
        } else if (
          built ? /\.(?:h|hpp|inc|def)$/i.test(entry.name) : C_SOURCE.test(entry.name) || ASM_SOURCE.test(entry.name)
        )
          files.push(full);
      }
    });
    level = next;
  }
  return files.slice(0, MAX_FILES).toSorted();
}

/** The text of a source file; null when it is gone or too large to be written by hand. */
export async function readSource(file: string): Promise<string | null> {
  const stat = await fs.stat(file).catch((): null => null);
  if (!stat?.isFile() || stat.size > MAX_BYTES) return null;
  return fs.readFile(file).then(decodeSource, (): null => null);
}
