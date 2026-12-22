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
  DOC_CODE_GUIDE_MAX,
  DOC_RULES_MAX,
  DOC_STANDARD_KINDS,
  DOC_TEMPLATE_EXTENSIONS,
  isDocStandardKind,
  type ChapterLabel,
  type DocStandard,
  type DocStandardKind,
  type DocStandards,
  type DocStandardsSaveParams,
  type DocTemplate,
} from '@/common/types/todo/docStandards';

const STANDARDS_FILE = 'standards.json';
const TEMPLATES_DIR = 'templates';
/** Largest template copied; company templates with pictures stay well below this. */
export const TEMPLATE_MAX_BYTES = 100 * 1024 * 1024;

type StoredFile = { version: 1; standards: DocStandard[]; code_guide: string; updated_at: number };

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
        updated_at: typeof entry.updated_at === 'number' ? entry.updated_at : 0,
      };
    }
    return {
      standards,
      code_guide: typeof parsed.code_guide === 'string' ? parsed.code_guide : '',
      updated_at: typeof parsed.updated_at === 'number' ? parsed.updated_at : 0,
    };
  } catch {
    return { standards, code_guide: '', updated_at: 0 };
  }
}

function writeStored(dir: string, data: DocStandards): void {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, STANDARDS_FILE);
  const stored: StoredFile = {
    version: 1,
    standards: DOC_STANDARD_KINDS.map((kind) => data.standards[kind]),
    code_guide: data.code_guide,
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
      if (typeof input.code_guide === 'string') {
        const text = cleanText(input.code_guide);
        if (text.length > DOC_CODE_GUIDE_MAX) throw new Error('docStandards.tooLong');
        data.code_guide = text;
      }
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

    /** Copy `source` in as the kind's template, or drop the template when `source` is null. */
    async setTemplate(kind: DocStandardKind, source: string | null): Promise<DocStandards> {
      if (!isDocStandardKind(kind)) throw new Error('docStandards.kind');
      const data = readStored(dir);
      const current = data.standards[kind].template;
      let template: DocTemplate | null = null;
      if (source) {
        const ext = path.extname(source).slice(1).toLowerCase();
        if (!DOC_TEMPLATE_EXTENSIONS[kind].includes(ext)) throw new Error('docStandards.templateType');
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

const KIND_TITLES: Record<DocStandardKind, string> = {
  manual: 'user manual',
  spec: 'order specification',
  check: 'requirement consistency check',
};

const dateOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** What the documentation expert reads from doc_standard: the rules, the template, the code guide. */
export function describeDocStandard(data: DocStandards, kind: DocStandardKind): string {
  const standard = data.standards[kind];
  const lines = [`Document standard for the ${KIND_TITLES[kind]} (${kind}), set by the user in Woody.`, ''];
  if (standard.template) {
    lines.push(
      `Template: ${standard.template.path}`,
      `(a copy of "${standard.template.name}", saved ${dateOf(standard.template.saved_at)}). ${kind === 'manual' ? 'manual_run fills a copy of it by itself. Without manual_run, copy' : 'Copy'} it to your output file and write into that copy; never change this file. Keep its cover, revision table, page header and footer, styles and table of contents.`
    );
  } else {
    lines.push('Template: none. Build the document as your skill describes.');
  }
  lines.push('', 'Rules (they override your skill where they differ):');
  lines.push(standard.rules.trim() || 'None set. Follow your skill.');
  lines.push('', 'Where the code keeps the defaults the documents report:');
  lines.push(data.code_guide.trim() || 'Not described. Find them as your skill describes.');
  const others = DOC_STANDARD_KINDS.filter(
    (other) => other !== kind && (data.standards[other].template || data.standards[other].rules.trim())
  );
  if (others.length) {
    lines.push(
      '',
      `Standards are also set for: ${others.map((other) => `${KIND_TITLES[other]} (${other})`).join(', ')}.`
    );
  }
  return lines.join('\n');
}
