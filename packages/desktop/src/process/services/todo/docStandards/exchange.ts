/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The document standards as one file, for colleagues who are to write manuals the same way: the
 * template itself, its chapters, the format, the checklists and the rules in words.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import {
  DOC_TEMPLATE_EXTENSION,
  isBuiltinLanguage,
  type ChapterLabel,
  type DocStandards,
  type ModuleGuide,
} from '@/common/types/todo/docStandards';
import type { DocFormat } from '@/common/types/todo/docFormat';
import { TEMPLATE_MAX_BYTES, type DocStandardsStore } from './index';

const KIND = 'woody-doc-standards';
/** The template takes a third more as text; the rest is small. */
const FILE_MAX_BYTES = Math.ceil(TEMPLATE_MAX_BYTES * 1.4);

const fileSchema = z.object({
  kind: z.literal(KIND),
  version: z.literal(1),
  rules: z.string(),
  code_guide: z.string(),
  format: z.record(z.string(), z.unknown()),
  chapters: z.array(
    z.object({ title: z.string(), level: z.number(), nth: z.number(), source: z.enum(['generated', 'by_hand']) })
  ),
  guides: z.array(z.object({ id: z.string(), name: z.string(), words: z.array(z.string()), text: z.string() })),
  builtin: z.string().nullable(),
  template: z.object({ name: z.string().min(1), content: z.string().min(1) }).nullable(),
});
type StandardsFile = z.infer<typeof fileSchema>;

/** Writes all of the standards for the user manual into `file`. */
export async function exportStandards(store: Pick<DocStandardsStore, 'get'>, file: string): Promise<void> {
  const { standards, code_guide } = store.get();
  const { rules, format = {}, chapters = [], guides = [], builtin, template } = standards.manual;
  const content: StandardsFile = {
    kind: KIND,
    version: 1,
    rules,
    code_guide,
    format,
    chapters,
    guides,
    builtin: builtin ?? null,
    template: template
      ? { name: template.name, content: (await fs.promises.readFile(template.path)).toString('base64') }
      : null,
  };
  await fs.promises.writeFile(file, JSON.stringify(content, null, 2), 'utf8');
}

async function readFile(file: string): Promise<StandardsFile> {
  const stat = await fs.promises.stat(file).catch((): null => null);
  if (!stat?.isFile()) throw new Error('docStandards.templateMissing');
  if (stat.size > FILE_MAX_BYTES) throw new Error('docStandards.templateTooLarge');
  try {
    return fileSchema.parse(JSON.parse(await fs.promises.readFile(file, 'utf8')));
  } catch {
    throw new Error('docStandards.exchangeFile');
  }
}

/** Takes the standards of a file over in place of the user's own; a file that is not one changes nothing. */
export async function importStandards(store: DocStandardsStore, file: string): Promise<DocStandards> {
  const { rules, code_guide, format, chapters, guides, builtin, template } = await readFile(file);
  // Everything that can be refused comes first.
  const content = template ? Buffer.from(template.content, 'base64') : null;
  if (content && content.subarray(0, 2).toString('latin1') !== 'PK') throw new Error('docStandards.exchangeFile');
  store.save({ rules: { manual: rules }, format: { manual: format as DocFormat }, code_guide });
  if (template && content) {
    const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'doc-standards-'));
    try {
      // The name comes from the file: only its last part, and only a Word document.
      const name = path.basename(template.name).replace(/\.[^.]*$/, '') || 'template';
      const copy = path.join(folder, `${name}.${DOC_TEMPLATE_EXTENSION}`);
      await fs.promises.writeFile(copy, content);
      await store.setTemplate('manual', copy);
    } finally {
      await fs.promises.rm(folder, { recursive: true, force: true });
    }
  } else await store.setTemplate('manual', null);
  if (isBuiltinLanguage(builtin)) store.setBuiltin(builtin);
  store.saveChapters(chapters as ChapterLabel[]);
  for (const { id } of store.get().standards.manual.guides ?? []) store.removeGuide(id);
  for (const guide of guides) store.saveGuide(guide as ModuleGuide);
  return store.get();
}
