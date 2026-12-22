/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The document library: the full text of the project's documents, cut into passages by chapter
 * and searched by keywords and vectors. It lives in the workspace's `.woody/doc-library/`; see
 * docs/prds/workspaces/doc-library.md.
 */

export const DOC_LIBRARY_KINDS = ['docx', 'xlsx', 'pdf'] as const;
export type DocLibraryKind = (typeof DOC_LIBRARY_KINDS)[number];

/**
 * - ready: text and passages stored, vectors complete (or no vector model chosen)
 * - embedding: vectors still being computed
 * - stale: the source file changed since it was read; it is read again
 * - missing: the source file is gone; the stored text stays searchable
 * - failed: the file could not be read (see `error`)
 */
export type DocStatus = 'ready' | 'embedding' | 'stale' | 'missing' | 'failed';

export type DocRecord = {
  id: string;
  /** Absolute path of the source file. */
  source: string;
  title: string;
  kind: DocLibraryKind;
  /** Version of the reader that produced the stored text; 1 when absent. */
  reader?: number;
  size: number;
  mtime: number;
  added_at: number;
  updated_at: number;
  added_by: 'user' | 'agent';
  status: DocStatus;
  /** Why the file could not be read: a key under {@link DOC_LIBRARY_ERROR_PREFIX}. */
  error?: string;
  pages?: number;
  sections: number;
  chunks: number;
  chars: number;
  /** Passages with a vector from the library's current model. */
  embedded: number;
};

/** The embedding model chosen for every library on this computer. */
export type DocLibraryEmbedding = { provider_id: string; model: string };

export type DocLibraryState = {
  /** The library folder, `<workspace>/.woody/doc-library`. */
  root: string;
  docs: DocRecord[];
  /** The embedding model the stored vectors come from, if any. */
  model: string | null;
  dims: number | null;
  /** Reading or vector work is queued or running. */
  busy: boolean;
  /** Why vectors are not being computed (the model could not be reached), if they are not. */
  embed_error: string | null;
};

export type DocSearchHit = {
  doc_id: string;
  title: string;
  source: string;
  chunk: number;
  /** Chapter path, outermost first. */
  section: string[];
  page?: number;
  text: string;
  score: number;
};

/**
 * Why a search was not fully hybrid: no model chosen, vectors not computed yet, the model could
 * not be reached, or some documents still lack vectors.
 */
export type DocSearchReason = 'noModel' | 'pending' | 'unreachable' | 'partial';

export type DocSearchResult = {
  hits: DocSearchHit[];
  /** hybrid: keywords and vectors; keyword: keywords only (see `note`). */
  mode: 'hybrid' | 'keyword';
  /** Why vectors were not used, or which documents still lack them, for an agent to read. */
  note?: string;
  reason?: DocSearchReason;
};

export type DocAddResult = {
  added: DocRecord[];
  /** Already stored and unchanged. */
  unchanged: DocRecord[];
  /** Files that could not be read, with the reason key. */
  failed: { source: string; error: string }[];
  /** Files skipped because their type is not supported. */
  skipped: number;
};

export type DocLibraryModelTest = { ok: true; dims: number } | { ok: false; error: string };

export const DOC_LIBRARY_ERROR_PREFIX = 'team.workbench.library.errors.';
