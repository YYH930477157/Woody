/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What the `doc_library` tool answers an agent, as plain text. */

import type { DocAddResult, DocLibraryState, DocRecord, DocSearchResult } from '@/common/types/todo/docLibrary';
import type { ReadResult } from './service';

const OUTLINE_LINES_MAX = 60;

const where = (section: string[], page?: number): string =>
  [section.length ? section.join(' > ') : '(before the first heading)', page !== undefined ? `page ${page}` : '']
    .filter(Boolean)
    .join(' · ');

const statusText = (doc: DocRecord): string => {
  switch (doc.status) {
    case 'embedding':
      return `vectors ${doc.embedded}/${doc.chunks}`;
    case 'stale':
      return 'source changed, being read again';
    case 'missing':
      return 'source file is gone; the stored text is still searchable';
    case 'failed':
      return `could not be read (${doc.error ?? 'unreadable'})`;
    default:
      return 'ready';
  }
};

export function searchText(query: string, result: DocSearchResult): string {
  const head = `Document library search: ${query}\nMode: ${result.mode === 'hybrid' ? 'keywords + vectors' : 'keywords only'}${result.note ? ` (${result.note})` : ''}`;
  if (result.hits.length === 0) {
    return `${head}\nNothing found. Add the documents with doc_library add, or try other words.`;
  }
  const hits = result.hits.map(
    (hit, rank) =>
      `[${rank + 1}] 《${hit.title}》 ${where(hit.section, hit.page)} · doc=${hit.doc_id} chunk=${hit.chunk}\n${hit.text}`
  );
  return `${head}\n\n${hits.join('\n\n')}\n\nCite the document, chapter and page. For the text around a passage: doc_library read with doc and chunk.`;
}

export function outlineText(read: Pick<ReadResult, 'outline'>): string {
  const lines = read.outline
    .slice(0, OUTLINE_LINES_MAX)
    .map((entry) => `- chunk ${entry.chunk}: ${where(entry.section)}`);
  const more = read.outline.length - lines.length;
  return [...lines, ...(more > 0 ? [`- … ${more} more chapters`] : [])].join('\n');
}

export function readText(read: ReadResult): string {
  const head = `《${read.doc.title}》 (${read.doc.source}) · ${statusText(read.doc)}\nFull text: ${read.text_path}`;
  if (read.chunks.length === 0) return `${head}\nChapters:\n${outlineText(read)}`;
  const body = read.chunks.map((chunk) => `--- chunk ${chunk.n} · ${where(chunk.section, chunk.page)}\n${chunk.text}`);
  return `${head}\n\n${body.join('\n\n')}${read.truncated ? '\n\n(cut here; read further with doc and chunk)' : ''}`;
}

/** Added documents whose chapters are listed; the rest get one line each. */
export const ADD_OUTLINES_MAX = 3;

export function addText(result: DocAddResult, outlines: Map<string, ReadResult['outline']>): string {
  const parts: string[] = [];
  for (const doc of result.added) {
    const outline = outlines.get(doc.id);
    const head = `Added 《${doc.title}》: ${doc.sections} chapters, ${doc.chunks} passages${doc.pages ? `, ${doc.pages} pages` : ''} (doc=${doc.id}).`;
    parts.push(outline ? `${head}\nChapters:\n${outlineText({ outline })}` : head);
  }
  if (result.added.length > 0) {
    parts.push('Vectors are computed in the background; keyword search works now.');
  }
  for (const doc of result.unchanged) {
    parts.push(
      `Already in the library and unchanged: 《${doc.title}》 (doc=${doc.id}, ${doc.chunks} passages, ${statusText(doc)}).`
    );
  }
  for (const failed of result.failed) parts.push(`Could not add ${failed.source}: ${failed.error}.`);
  if (result.skipped > 0) parts.push(`${result.skipped} file(s) skipped: only .docx, .xlsx and .pdf are read.`);
  return parts.join('\n\n') || 'No document found at that path.';
}

export function listText(state: DocLibraryState): string {
  if (state.docs.length === 0)
    return `The document library is empty (${state.root}). Add documents with doc_library add.`;
  const lines = state.docs.map(
    (doc) =>
      `- 《${doc.title}》 ${doc.kind} · ${doc.chunks} passages · ${statusText(doc)} · doc=${doc.id}\n  ${doc.source}`
  );
  const model = state.model ? `vectors from ${state.model}` : 'no vectors yet';
  return `Document library (${state.root}), ${state.docs.length} document(s), ${model}${state.embed_error ? `; vectors stopped: ${state.embed_error}` : ''}\n${lines.join('\n')}`;
}
