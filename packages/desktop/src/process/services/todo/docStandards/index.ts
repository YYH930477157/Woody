/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The document standards (rules, templates, where the code keeps its defaults) in
 * doc-standards/standards.json beside todo.json, with each template copied into
 * doc-standards/templates/. Only the main process writes them; the documentation expert reads
 * them through the todo MCP.
 */

import fs from 'fs';
import path from 'path';
import {
  CHECK_CHATS_MAX,
  DOC_CODE_GUIDE_MAX,
  DOC_RULES_MAX,
  DOC_STANDARD_KINDS,
  DOC_TEMPLATE_EXTENSION,
  GUIDE_NAME_MAX,
  GUIDE_TEXT_MAX,
  GUIDE_WORDS_MAX,
  isBuiltinLanguage,
  isCheckChats,
  isDocStandardKind,
  type BuiltinLanguage,
  type ChapterLabel,
  type DocStandard,
  type DocStandardKind,
  type DocStandards,
  type DocStandardsSaveParams,
  type DocTemplate,
  type ModuleGuide,
} from '@/common/types/todo/docStandards';
import {
  cleanFormat,
  DOC_FORMAT_PARTS,
  NO_FILL,
  type DocFormat,
  type DocFormatPart,
  type DocPartFormat,
} from '@/common/types/todo/docFormat';
import { NOT_FOR_CUSTOMERS } from '../../memory/manual/checks/guides/texts';

const STANDARDS_FILE = 'standards.json';
const TEMPLATES_DIR = 'templates';
/** Largest template copied; company templates with pictures stay well below this. */
export const TEMPLATE_MAX_BYTES = 100 * 1024 * 1024;

type StoredFile = {
  version: 1;
  standards: DocStandard[];
  code_guide: string;
  check_chats?: number;
  updated_at: number;
};

const blank = (kind: DocStandardKind): DocStandard => ({ kind, rules: '', template: null, updated_at: 0 });

/** Windows line ends become plain ones; the text is otherwise kept as the user wrote it. */
const cleanText = (text: string): string => text.replace(/\r\n?/g, '\n');

const isTemplate = (value: unknown): value is DocTemplate => {
  const template = value as Partial<DocTemplate> | null;
  return (
    typeof template?.name === 'string' && typeof template.path === 'string' && typeof template.saved_at === 'number'
  );
};

const isLabel = (value: unknown): value is ChapterLabel => {
  const label = value as Partial<ChapterLabel> | null;
  return (
    typeof label?.title === 'string' &&
    Number.isInteger(label.level) &&
    Number.isInteger(label.nth) &&
    (label.source === 'generated' || label.source === 'by_hand')
  );
};

const isGuide = (value: unknown): value is ModuleGuide => {
  const guide = value as Partial<ModuleGuide> | null;
  return (
    typeof guide?.id === 'string' &&
    typeof guide.name === 'string' &&
    typeof guide.text === 'string' &&
    Array.isArray(guide.words) &&
    guide.words.every((word) => typeof word === 'string')
  );
};

function readStored(dir: string): DocStandards {
  const standards = Object.fromEntries(DOC_STANDARD_KINDS.map((kind) => [kind, blank(kind)])) as Record<
    DocStandardKind,
    DocStandard
  >;
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, STANDARDS_FILE), 'utf8')) as Partial<StoredFile>;
    for (const entry of Array.isArray(parsed.standards) ? parsed.standards : []) {
      if (!isDocStandardKind(entry?.kind)) continue;
      standards[entry.kind] = {
        kind: entry.kind,
        rules: typeof entry.rules === 'string' ? entry.rules : '',
        template: isTemplate(entry.template) ? entry.template : null,
        ...(Array.isArray(entry.chapters) ? { chapters: entry.chapters.filter(isLabel) } : {}),
        ...(isBuiltinLanguage(entry.builtin) ? { builtin: entry.builtin } : {}),
        ...(Array.isArray(entry.guides) ? { guides: entry.guides.filter(isGuide) } : {}),
        ...(entry.format ? { format: cleanFormat(entry.format) } : {}),
        updated_at: typeof entry.updated_at === 'number' ? entry.updated_at : 0,
      };
    }
    return {
      standards,
      code_guide: typeof parsed.code_guide === 'string' ? parsed.code_guide : '',
      check_chats: isCheckChats(parsed.check_chats) ? parsed.check_chats : CHECK_CHATS_MAX,
      updated_at: typeof parsed.updated_at === 'number' ? parsed.updated_at : 0,
    };
  } catch {
    return { standards, code_guide: '', check_chats: CHECK_CHATS_MAX, updated_at: 0 };
  }
}

/** What the file holds for documents this version does not write, such as the order specification of an earlier one. */
function otherStandards(file: string): DocStandard[] {
  try {
    const { standards } = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<StoredFile>;
    return Array.isArray(standards) ? standards.filter((entry) => entry && !isDocStandardKind(entry.kind)) : [];
  } catch {
    return [];
  }
}

function writeStored(dir: string, data: DocStandards): void {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, STANDARDS_FILE);
  const stored: StoredFile = {
    version: 1,
    standards: [...DOC_STANDARD_KINDS.map((kind) => data.standards[kind]), ...otherStandards(file)],
    code_guide: data.code_guide,
    check_chats: data.check_chats,
    updated_at: data.updated_at,
  };
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(stored, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/** The document standards in `dir`; `now` is replaceable for tests. */
export function createDocStandardsStore(dir: string, now: () => number = Date.now) {
  const templatesDir = path.join(dir, TEMPLATES_DIR);

  return {
    get(): DocStandards {
      return readStored(dir);
    },

    save(input: DocStandardsSaveParams): DocStandards {
      const data = readStored(dir);
      const at = now();
      for (const [kind, rules] of Object.entries(input.rules ?? {})) {
        if (!isDocStandardKind(kind) || typeof rules !== 'string') continue;
        const text = cleanText(rules);
        if (text.length > DOC_RULES_MAX) throw new Error('docStandards.tooLong');
        data.standards[kind] = { ...data.standards[kind], rules: text, updated_at: at };
      }
      for (const [kind, format] of Object.entries(input.format ?? {})) {
        if (!isDocStandardKind(kind)) continue;
        data.standards[kind] = { ...data.standards[kind], format: cleanFormat(format), updated_at: at };
      }
      if (typeof input.code_guide === 'string') {
        const text = cleanText(input.code_guide);
        if (text.length > DOC_CODE_GUIDE_MAX) throw new Error('docStandards.tooLong');
        data.code_guide = text;
      }
      if (isCheckChats(input.check_chats)) data.check_chats = input.check_chats;
      data.updated_at = at;
      writeStored(dir, data);
      return data;
    },

    /** Which chapters of the user manual are written or filled in by hand; the others are fixed. */
    saveChapters(labels: ChapterLabel[]): DocStandards {
      const data = readStored(dir);
      const at = now();
      const chapters = labels.filter(isLabel).map(({ title, level, nth, source }) => ({ title, level, nth, source }));
      data.standards.manual = { ...data.standards.manual, chapters, updated_at: at };
      data.updated_at = at;
      writeStored(dir, data);
      return data;
    },

    /** Adds a checklist for chapters of the user manual, or changes the one with its id. */
    saveGuide({ id, name, words, text }: ModuleGuide): DocStandards {
      const guide: ModuleGuide = {
        id: id.trim(),
        name: name.trim(),
        words: [...new Set(words.map((word) => word.trim()).filter(Boolean))],
        text: cleanText(text).trim(),
      };
      if (!guide.id || !guide.name || guide.words.length === 0) throw new Error('docStandards.guide');
      if (
        guide.name.length > GUIDE_NAME_MAX ||
        guide.words.length > GUIDE_WORDS_MAX ||
        guide.text.length > GUIDE_TEXT_MAX
      )
        throw new Error('docStandards.guideTooLong');
      const data = readStored(dir);
      const at = now();
      const { guides = [] } = data.standards.manual;
      const isKnown = guides.some((entry) => entry.id === guide.id);
      const next = isKnown ? guides.map((entry) => (entry.id === guide.id ? guide : entry)) : [...guides, guide];
      data.standards.manual = { ...data.standards.manual, guides: next, updated_at: at };
      data.updated_at = at;
      writeStored(dir, data);
      return data;
    },

    /** Takes a checklist of the user away; one Woody brings along is as it was then. */
    removeGuide(id: string): DocStandards {
      const data = readStored(dir);
      const at = now();
      const guides = (data.standards.manual.guides ?? []).filter((guide) => guide.id !== id);
      data.standards.manual = { ...data.standards.manual, guides, updated_at: at };
      data.updated_at = at;
      writeStored(dir, data);
      return data;
    },

    /** The language of the template Woody brings along for the user manual. */
    setBuiltin(language: BuiltinLanguage): DocStandards {
      if (!isBuiltinLanguage(language)) throw new Error('docStandards.kind');
      const data = readStored(dir);
      const at = now();
      data.standards.manual = { ...data.standards.manual, builtin: language, updated_at: at };
      data.updated_at = at;
      writeStored(dir, data);
      return data;
    },

    /** Copy `source` in as the kind's template, or drop the template when `source` is null. */
    async setTemplate(kind: DocStandardKind, source: string | null): Promise<DocStandards> {
      if (!isDocStandardKind(kind)) throw new Error('docStandards.kind');
      const data = readStored(dir);
      const current = data.standards[kind].template;
      let template: DocTemplate | null = null;
      if (source) {
        const ext = path.extname(source).slice(1).toLowerCase();
        if (ext !== DOC_TEMPLATE_EXTENSION) throw new Error('docStandards.templateType');
        const stat = await fs.promises.stat(source).catch((): null => null);
        if (!stat?.isFile()) throw new Error('docStandards.templateMissing');
        if (stat.size > TEMPLATE_MAX_BYTES) throw new Error('docStandards.templateTooLarge');
        await fs.promises.mkdir(templatesDir, { recursive: true });
        const target = path.join(templatesDir, `${kind}.${ext}`);
        const tmp = `${target}.tmp`;
        await fs.promises.copyFile(source, tmp);
        await fs.promises.rename(tmp, target);
        template = { name: path.basename(source), path: target, saved_at: now() };
      }
      if (current && current.path !== template?.path && current.path.startsWith(templatesDir)) {
        await fs.promises.rm(current.path, { force: true }).catch((): undefined => undefined);
      }
      data.standards[kind] = { ...data.standards[kind], template, updated_at: now() };
      data.updated_at = now();
      writeStored(dir, data);
      return data;
    },
  };
}

export type DocStandardsStore = ReturnType<typeof createDocStandardsStore>;

const PART_TITLES: Record<DocFormatPart, string> = {
  body: 'Body text',
  heading1: 'Headings of level 1',
  heading2: 'Headings of level 2',
  heading3: 'Headings of level 3',
  caption: 'Captions',
  table: 'Tables',
  table_header: 'Header rows of tables',
  table_cell: 'Text in tables',
};
const ALIGN_TEXT = { left: 'left-aligned', center: 'centred', right: 'right-aligned', both: 'justified' };

const partText = (format: DocPartFormat): string => {
  const { latin, east_asian, size_pt, bold, align, first_line_chars, table_position, figure_position } = format;
  return [
    latin && `Latin font ${latin}`,
    east_asian && `Chinese font ${east_asian}`,
    size_pt && `${size_pt} pt`,
    bold !== undefined && (bold ? 'bold' : 'not bold'),
    align && ALIGN_TEXT[align],
    first_line_chars !== undefined &&
      (first_line_chars > 0 ? `first line indented ${first_line_chars} characters` : 'first line not indented'),
    table_position && `${table_position} tables`,
    figure_position && `${figure_position} figures`,
    format.fill && (format.fill === NO_FILL ? 'no fill' : `fill ${format.fill}`),
    format.width && (format.width === 'full' ? 'as wide as the text' : 'as wide as the contents need'),
    format.place && `${ALIGN_TEXT[format.place]} on the page`,
    format.border_pt !== undefined && (format.border_pt > 0 ? `all lines ${format.border_pt} pt` : 'no lines'),
    format.border_color && `line colour ${format.border_color}`,
    format.row_height_cm !== undefined &&
      (format.row_height_cm > 0 ? `rows at least ${format.row_height_cm} cm high` : 'row height from the text'),
    format.vertical && `text at the ${format.vertical} of the cell`,
    format.margin_side_cm !== undefined && `left and right cell margins ${format.margin_side_cm} cm`,
    format.margin_top_cm !== undefined && `top and bottom cell margins ${format.margin_top_cm} cm`,
    format.repeat_header !== undefined &&
      (format.repeat_header ? 'header row repeated on every page' : 'header row not repeated'),
    format.rows_split !== undefined &&
      (format.rows_split ? 'rows may break across pages' : 'rows never break across pages'),
  ]
    .filter(Boolean)
    .join(', ');
};

/** The ticked format in words, a line for each part. */
export const describeFormat = (format: DocFormat): string[] =>
  DOC_FORMAT_PARTS.flatMap((part) => (format[part] ? [`- ${PART_TITLES[part]}: ${partText(format[part])}`] : []));

const dateOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/**
 * What the documentation expert reads from doc_standard: the rules, the template, the code guide.
 * `builtin` is the file of the built-in template, and `guides` that of the checklists.
 */
export function describeDocStandard(
  data: DocStandards,
  { builtin, language, guides }: { builtin?: string; language?: BuiltinLanguage; guides?: string } = {}
): string {
  const standard = data.standards.manual;
  const lines = [
    'Document standard for the user manual (manual), set by the user in Woody.',
    '',
    'When you are asked for a user manual, or for the manual of some area such as the display, call manual_run with op: write first, also without a requirement list: Woody then has it written by all that stands below, checked against the code and read by a second reader. The rest is for what manual_run hands you, and for writing without that tool.',
    '',
  ];
  if (standard.template) {
    lines.push(
      `Template: ${standard.template.path}`,
      `(a copy of "${standard.template.name}", saved ${dateOf(standard.template.saved_at)}). manual_run fills a copy of it by itself. Without manual_run, copy it to your output file and write into that copy; never change this file. Keep its cover, revision table, page header and footer, styles and table of contents.`
    );
  } else if (builtin) {
    lines.push(
      `Template: ${builtin}`,
      `(the general one Woody brings along, in ${language === 'en' ? 'English' : 'Chinese'}).`,
      `Language: ${language === 'en' ? 'English' : 'Chinese'}, ${standard.builtin ? 'which the user chose in Settings' : 'as the app is set'}. The whole manual is written in it, whatever language the user talks to you in, unless they ask for another one.`,
      'manual_run fills a copy of it by itself. Without manual_run, copy it to your output file and write into that copy; never change this file. Fill in blanks such as 【产品名称】 or [Product name], and remove the paragraphs in the style for writing guides.'
    );
  } else {
    lines.push('Template: none. Build the document as your skill describes.');
  }
  const format = describeFormat(standard.format ?? {});
  if (format.length) {
    lines.push(
      '',
      'Format the user chose. It wins over the template and the rules; what it does not name follows the template. manual_run applies it by itself.',
      ...format
    );
  }
  if (guides) {
    lines.push(
      '',
      `Checklists, what chapters about display, load profile and so on have to tell and in which order: ${guides}`,
      'manual_run asks them by itself. Without manual_run, read the file, answer every line for your chapters from the code, and write the chapters in that order.'
    );
  }
  lines.push(
    '',
    `The manual is for customers, who never see the code. No chapter, table, note or appendix of it names a source file, a line number, a function, variable or macro, quotes a statement, or mentions the source code, whatever your skill says. Leave out what customers have no use for, also when the code has it: ${NOT_FOR_CUSTOMERS}. Evidence and open points go in a separate internal file beside the manual, named like it with _待确认 (or _to-confirm) at the end. Without manual_run nothing checks this for you: read the finished text once more before you report, and take out what is left.`
  );
  lines.push(
    '',
    'One manual covers all types (models) of the product; never write one for each. What holds for all is told without naming a type. Where they differ, such as a function, screen or value that only some have, say for which type it holds right where it is told, in a table with a column for the types.'
  );
  lines.push('', 'Rules (they override your skill where they differ):');
  lines.push(standard.rules.trim() || 'None set. Follow your skill.');
  lines.push('', 'Where the code keeps the defaults the documents report:');
  lines.push(data.code_guide.trim() || 'Not described. Find them as your skill describes.');
  return lines.join('\n');
}
