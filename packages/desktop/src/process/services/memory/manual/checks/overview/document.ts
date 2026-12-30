/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The document that says what every file of a project is for. Woody writes it, or the user brings one
 * along that a person wrote: a list, a table, headings with a sentence below or a tree of folders. So
 * reading it means to look for the names of files the project has and for what is said beside them.
 */

export type Described = { files: string[]; text: string };

/** The words of the document that Woody writes. */
export type DocumentWords = {
  title: string;
  /** Who wrote it, and what happens when the user changes it. */
  origin: string;
  /** `{{count}}` files in a folder that is told as one. */
  folder: (count: number) => string;
  separator: string;
};
export type DocumentItem = { id: string; files: readonly string[]; text: string };

const isFolder = (id: string): boolean => id.endsWith('/');
const folderOf = (id: string): string => (isFolder(id) ? id : id.slice(0, id.lastIndexOf('/') + 1) || './');

/** The document as Woody writes it: a section for each folder, a line for each file. */
export function documentText(
  words: DocumentWords,
  about: string,
  folders: Readonly<Record<string, string>>,
  items: readonly DocumentItem[]
): string {
  const sections = new Map<string, DocumentItem[]>();
  for (const item of items) {
    const folder = folderOf(item.id);
    sections.set(folder, [...(sections.get(folder) ?? []), item]);
  }
  return [
    `# ${words.title}`,
    '',
    `> ${words.origin}`,
    ...(about ? ['', about] : []),
    ...[...sections].flatMap(([folder, inside]) => {
      const whole = inside.find(({ id }) => id === folder);
      const said = whole?.text ?? folders[folder] ?? '';
      const files = inside.filter((item) => item !== whole);
      return [
        '',
        `## \`${folder}\`${whole ? words.folder(whole.files.length) : ''}`,
        ...(said ? ['', said] : []),
        ...(files.length > 0 ? [''] : []),
        ...files.map(({ files: names, text }) => {
          // A header beside its source needs no second path.
          const shown = names.map((name) => (folderOf(name) === folder ? name.slice(name.lastIndexOf('/') + 1) : name));
          return `- ${shown.map((name) => `\`${name}\``).join(words.separator)}: ${text}`;
        }),
      ];
    }),
    '',
  ].join('\n');
}

const FILE = /[\w.+\-/\\]*\w\.(?:cpp|cxx|cc|c|hpp|hxx|hh|h|inc|inl|def|tbl)\b/gi;
/** `src/app/` in the text; a single word needs its slash to be a folder. */
const FOLDER = /(?:[\w.+-]+[/\\])+(?:[\w+-]+)?/g;
const HEADING = /^\s{0,3}#{1,6}\s/;
const RULE = /^[\s|:\-=*_+]*$/;
/** What stands around a name and its description in lists, tables and trees. */
const FRAME = /^[\s>|#*+\-–—:：,，、;；.。=/()（）[\]【】`~│├└─┬┌]+|[\s|#*\-–—:：,，、;；=()（[【`~]+$/g;
/** What can stand between the names of files that are told together. */
const BETWEEN = /^[\s`*|()（）[\]【】,，、;；/&+]*(?:和|与|及|and)?[\s`*|()（）[\]【】]*$/;
/** A title before the names, as in "Display (display.c): ..."; more than that is a sentence that mentions a file. */
const TITLE_CHARS = 24;
const TEXT_CHARS = 300;
/** A name that so many files share says nothing without its folder. */
const MOST_ALIKE = 3;
const FOLLOWING_LINES = 4;
/** Nothing said about a file is longer; looking for names takes the square of a line's length. */
const LINE_CHARS = 2000;

/** The document without the pictures that are written into it: endless lines that say nothing. */
export const withoutPictures = (document: string): string =>
  document
    .replace(/!\[([^\]\n]*)\]\([ \t]*<?data:[^)\s]*[^)\n]*\)/gi, '$1')
    .replace(/<img\b[^>]*\bsrc=["']data:[^>]*>/gi, '')
    .replace(/^[ \t]*\[[^\]\n]+\]:[ \t]*<?data:.*$/gim, '');

const norm = (file: string): string =>
  file
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .toLowerCase();

/** The files a line is about, not those its words mention, and what it says without their names. */
function aboutFiles(line: string, isHeading: boolean): { names: string[]; rest: string } {
  const lead: { name: string; start: number; end: number }[] = [];
  for (const { 0: name, index: start } of line.matchAll(FILE)) {
    if (lead.length > 0 && !BETWEEN.test(line.slice(lead.at(-1)!.end, start))) break;
    lead.push({ name, start, end: start + name.length });
  }
  if (lead.length === 0) return { names: [], rest: line };
  const [before, after] = [line.slice(0, lead[0].start), line.slice(lead.at(-1)!.end)];
  const title = before.replace(FRAME, '');
  const isAbout = isHeading || before.includes('|') || title === '' || (title.length <= TITLE_CHARS && tidied(after));
  return isAbout ? { names: lead.map(({ name }) => name), rest: `${before} ${after}` } : { names: [], rest: line };
}

const tidied = (text: string): string =>
  text
    .replace(/`\s*`|[(（]\s*[)）]/g, ' ')
    .replace(FRAME, '')
    .replace(/\s*\|\s*/g, '; ')
    .replace(/\s+/g, ' ')
    .trim();

/** What a document says about files that the project has. `about`: its words before the first of them. */
export function describedIn(document: string, known: readonly string[]): { about: string; entries: Described[] } {
  const byPath = new Map(known.map((file) => [norm(file), file]));
  const byName = new Map<string, string[]>();
  for (const file of known) {
    const name = norm(file).slice(norm(file).lastIndexOf('/') + 1);
    byName.set(name, [...(byName.get(name) ?? []), file]);
  }
  const folders = new Map<string, string[]>();
  for (const file of known) {
    const parts = norm(file).split('/').slice(0, -1);
    parts.forEach((_, depth) => {
      const folder = `${parts.slice(0, depth + 1).join('/')}/`;
      folders.set(folder, [...(folders.get(folder) ?? []), file]);
    });
  }
  let section = '';
  const filesFor = (token: string): string[] => {
    const wanted = norm(token);
    const exact = byPath.get(wanted) ?? byPath.get(section + wanted);
    if (exact) return [exact];
    const alike = (byName.get(wanted.slice(wanted.lastIndexOf('/') + 1)) ?? []).filter(
      (file) => !wanted.includes('/') || norm(file).endsWith(`/${wanted}`)
    );
    const inSection = alike.filter((file) => norm(file).startsWith(section));
    const found = section && inSection.length > 0 ? inSection : alike;
    return found.length > MOST_ALIKE ? [] : found;
  };
  const folderFor = (token: string): string | null => {
    const wanted = `${norm(token).replace(/\/$/, '')}/`;
    return folders.has(wanted) ? wanted : ([...folders.keys()].find((folder) => folder.endsWith(`/${wanted}`)) ?? null);
  };

  const texts = new Map<string, string>();
  const say = (files: readonly string[], text: string): void => {
    for (const file of files) if (!texts.has(file)) texts.set(file, text);
  };
  const told: { files: string[]; text: string; own: boolean }[] = [];
  const about: string[] = [];
  let open: { files: string[]; lines: string[]; own: boolean } | null = null;
  const close = (): void => {
    const text = open?.lines.join(' ').slice(0, TEXT_CHARS) ?? '';
    if (open && text) told.push({ files: open.files, text, own: open.own });
    open = null;
  };
  for (const whole of document.split(/\r?\n/)) {
    const line = whole.slice(0, LINE_CHARS);
    const isHeading = HEADING.test(line);
    const { names, rest: words } = aboutFiles(line, isHeading);
    const files = [...new Set(names.flatMap(filesFor))];
    const rest = tidied(isHeading ? words.replace(FOLDER, ' ') : words);
    if (files.length > 0) {
      close();
      if (rest.length > 1) told.push({ files, text: rest.slice(0, TEXT_CHARS), own: true });
      else open = { files, lines: [], own: true };
      continue;
    }
    const folder = (line.match(FOLDER) ?? []).map(folderFor).find((entry) => entry !== null);
    if (folder) {
      close();
      if (isHeading) section = folder;
      const inside = folders.get(folder)!;
      const said = isHeading ? '' : tidied(line.replace(FOLDER, ' '));
      if (said.length > 1) told.push({ files: inside, text: said.slice(0, TEXT_CHARS), own: false });
      else open = { files: inside, lines: [], own: false };
      continue;
    }
    if (isHeading) {
      close();
      section = '';
      continue;
    }
    if (RULE.test(line)) {
      // An empty line only ends a description that has begun.
      if (open && (open as { lines: string[] }).lines.length > 0) close();
      continue;
    }
    if (open) {
      const current = open as { files: string[]; lines: string[]; own: boolean };
      if (current.lines.length < FOLLOWING_LINES) current.lines.push(rest);
    } else if (told.length === 0 && !line.startsWith('>')) about.push(rest);
  }
  close();
  // What is said about a file itself goes before what is said about its folder.
  for (const { files, text } of told.filter(({ own }) => own)) say(files, text);
  for (const { files, text } of told.filter(({ own }) => !own).toSorted((a, b) => a.files.length - b.files.length))
    say(files, text);
  const entries = new Map<string, string[]>();
  for (const file of known) {
    const text = texts.get(file);
    if (text) entries.set(text, [...(entries.get(text) ?? []), file]);
  }
  return {
    about: about.join(' ').slice(0, TEXT_CHARS * 2),
    entries: [...entries].map(([text, files]) => ({ files, text })),
  };
}
