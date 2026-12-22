/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The document library of a workspace: add files and folders, keep them current with their
 * sources, compute passage vectors in the background, search and read. Changes to one library
 * run one at a time; the vector job calls the model outside that queue and saves each batch
 * inside it, dropping a batch whose document was read again meanwhile.
 */

import fs from 'fs';
import path from 'path';
import {
  DOC_LIBRARY_KINDS,
  type DocAddResult,
  type DocLibraryKind,
  type DocLibraryState,
  type DocRecord,
  type DocSearchHit,
  type DocSearchReason,
  type DocSearchResult,
} from '@/common/types/todo/docLibrary';
import { chunkBlocks, passageText, sectionCount, toMarkdown, type Chunk, type Extracted } from './blocks';
import { embedTexts, EmbeddingError, type EmbeddingEndpoint } from './embedder';
import { extractXlsx } from './excel';
import { extractDocx } from './extractOoxml';
import { extractPdf } from './extractPdf';
import { buildIndex, exactTerms, fuse, keywordRank, vectorRank, type Passage, type PassageIndex } from './search';
import {
  appendVectors,
  clearVectors,
  docId,
  isValidDocId,
  libraryRoot,
  readChunks,
  readLibrary,
  readVectors,
  removeDocument,
  textPath,
  vectorsByteLength,
  writeDocument,
  writeLibrary,
  type LibraryFile,
} from './store';

export const FOLDER_FILES_MAX = 500;
export const SEARCH_K_DEFAULT = 6;
export const SEARCH_K_MAX = 20;
const SOURCE_CHECK_MS = 30_000;
/** After the model failed, polls do not call it again for this long; adding or retrying does. */
const EMBED_RETRY_MS = 5 * 60_000;
/** Query-time embedding degrades promptly to keyword search when the model hangs. */
const SEARCH_EMBED_TIMEOUT_MS = 10_000;
const CACHED_LIBRARIES = 3;
/**
 * How each kind is read. Raise a kind's number when its reader gives a different text: documents
 * read by an older one are read again. xlsx 2: merged cells, one table per header, keys masked.
 */
const READER_VERSIONS: Record<DocLibraryKind, number> = { docx: 1, xlsx: 2, pdf: 1 };
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', '.woody', '.svn', '__pycache__']);

export type DocLibraryDeps = {
  /** The chosen embedding model with its endpoint and key; null when none is chosen. */
  embedding: () => Promise<EmbeddingEndpoint | null>;
  extract?: (file: string, kind: DocLibraryKind) => Promise<Extracted>;
  embed?: typeof embedTexts;
  now?: () => number;
  log?: (message: string, error?: unknown) => void;
};

export type ReadRequest = { doc: string; chunk?: number; around?: number; section?: string };

export type ReadResult = {
  doc: DocRecord;
  text_path: string;
  /** The passages asked for, in order. */
  chunks: Chunk[];
  /** The chapters, with the first passage of each, when no part was asked for. */
  outline: { section: string[]; chunk: number }[];
  truncated: boolean;
};

const READ_CHARS_MAX = 12_000;

const defaultExtract = (file: string, kind: DocLibraryKind): Promise<Extracted> =>
  kind === 'docx' ? extractDocx(file) : kind === 'xlsx' ? extractXlsx(file) : extractPdf(file);

export function kindOf(file: string): DocLibraryKind | null {
  const ext = path.extname(file).slice(1).toLowerCase();
  return (DOC_LIBRARY_KINDS as readonly string[]).includes(ext) ? (ext as DocLibraryKind) : null;
}

const readByOlder = (doc: DocRecord): boolean => (doc.reader ?? 1) < READER_VERSIONS[doc.kind];

const ERROR_KEYS = new Set(['tooLarge', 'unreadable', 'encrypted', 'noText', 'unsupported', 'missing']);
const errorKey = (error: unknown): string => {
  const message = error instanceof Error ? error.message : '';
  return ERROR_KEYS.has(message) ? message : 'unreadable';
};

/** Supported files under a folder, skipping hidden, tool and Office lock files. */
async function collect(target: string, limit: number): Promise<{ files: string[]; skipped: number }> {
  if (limit <= 0) return { files: [], skipped: 0 };
  const stat = await fs.promises.stat(target);
  if (stat.isFile()) return { files: [target], skipped: 0 };
  const files: string[] = [];
  let skipped = 0;
  const visitedDirs = new Set<string>();
  const walk = async (dir: string) => {
    const real = await fs.promises.realpath(dir).catch(() => path.resolve(dir));
    if (visitedDirs.has(real)) return;
    visitedDirs.add(real);
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= limit) return;
      const full = path.join(dir, entry.name);
      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        const linked = await fs.promises.stat(full).catch((): null => null);
        if (!linked) continue;
        isDir = linked.isDirectory();
        isFile = linked.isFile();
      }
      if (isDir) {
        if (!entry.name.startsWith('.') && !SKIPPED_FOLDERS.has(entry.name)) await walk(full);
      } else if (isFile && !entry.name.startsWith('~$')) {
        if (kindOf(full)) files.push(full);
        else skipped++;
      }
    }
  };
  await walk(target);
  return { files, skipped };
}

type Cache = { key: string; index: PassageIndex; refs: { doc: DocRecord; chunk: Chunk }[] };

const statusAfterRead = (embedding: EmbeddingEndpoint | null): DocRecord['status'] =>
  embedding ? 'embedding' : 'ready';

/**
 * Drops every stored vector so all documents are embedded again: vectors of another model, or of
 * another size, cannot be compared with new ones. The caller writes the library afterwards.
 */
async function restartVectors(root: string, library: LibraryFile): Promise<void> {
  for (const doc of library.docs) {
    await clearVectors(root, doc.id);
    doc.embedded = 0;
    if (doc.status === 'ready' && doc.chunks > 0) doc.status = 'embedding';
  }
  library.dims = null;
}

export function createDocLibraryService(deps: DocLibraryDeps) {
  const extract = deps.extract ?? defaultExtract;
  const embed = deps.embed ?? embedTexts;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((message: string, error?: unknown) => console.warn(`[DocLibrary] ${message}`, error ?? ''));

  const queues = new Map<string, Promise<unknown>>();
  const pending = new Map<string, number>();
  const caches = new Map<string, Cache>();
  const checked = new Map<string, number>();
  const jobs = new Map<string, Promise<void>>();
  const embedErrors = new Map<string, { message: string; at: number }>();
  /** Libraries opened since start, so a new model choice reaches each of them. */
  const known = new Set<string>();
  /** Libraries whose vector job must run again when the current one ends, and whether it is forced. */
  const rerun = new Map<string, boolean>();
  /** Bumped when the model choice changes; a job of an older choice stops. */
  let generation = 0;
  let disposed = false;

  /** Runs changes to one library one at a time. */
  const serial = <T>(root: string, work: () => Promise<T>): Promise<T> => {
    pending.set(root, (pending.get(root) ?? 0) + 1);
    const run = (queues.get(root) ?? Promise.resolve()).then(work, work);
    const settled = run.finally(() => pending.set(root, (pending.get(root) ?? 1) - 1));
    queues.set(
      root,
      settled.catch((): undefined => undefined)
    );
    return run;
  };

  const rootOf = async (workspace: string): Promise<string> => {
    if (!workspace || !path.isAbsolute(workspace)) throw new Error('docLibrary.workspace');
    const root = libraryRoot(path.resolve(workspace));
    // A team worktree links the chosen folder's .woody, so both spellings name one library.
    const knowledge = await fs.promises.realpath(path.dirname(root)).catch((): null => null);
    const real = knowledge ? path.join(knowledge, path.basename(root)) : root;
    known.add(real);
    return real;
  };

  /** Reads one file into the library (inside the queue). */
  async function ingest(
    root: string,
    library: LibraryFile,
    file: string,
    by: DocRecord['added_by'],
    force: boolean,
    embedding: EmbeddingEndpoint | null
  ): Promise<'added' | 'unchanged' | { error: string }> {
    const source = path.resolve(file);
    const id = docId(source);
    const existing = library.docs.find((doc) => doc.id === id);
    const kind = kindOf(source);
    if (!kind) return { error: 'unsupported' };
    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(source);
    } catch {
      return { error: 'missing' };
    }
    const mtime = Math.floor(stat.mtimeMs);
    if (
      existing &&
      !force &&
      existing.size === stat.size &&
      existing.mtime === mtime &&
      !readByOlder(existing) &&
      existing.status !== 'failed' &&
      existing.status !== 'stale' &&
      existing.status !== 'missing'
    ) {
      return 'unchanged';
    }
    const title = path.basename(source, path.extname(source));
    const at = now();
    try {
      const extracted = await extract(source, kind);
      const chunks = chunkBlocks(extracted.blocks);
      if (chunks.length === 0) throw new Error('noText');
      const markdown = toMarkdown(title, extracted.blocks);
      await writeDocument(root, id, markdown, chunks);
      const record: DocRecord = {
        id,
        source,
        title,
        kind,
        reader: READER_VERSIONS[kind],
        size: stat.size,
        mtime,
        added_at: existing?.added_at ?? at,
        updated_at: at,
        added_by: existing?.added_by ?? by,
        status: statusAfterRead(embedding),
        ...(extracted.pages ? { pages: extracted.pages } : {}),
        sections: sectionCount(extracted.blocks),
        chunks: chunks.length,
        chars: markdown.length,
        embedded: 0,
      };
      library.docs = [...library.docs.filter((doc) => doc.id !== id), record];
      return 'added';
    } catch (error) {
      const key = errorKey(error);
      log(`could not read ${source}: ${key}`, error);
      const failed: DocRecord = existing
        ? {
            ...existing,
            reader: READER_VERSIONS[kind],
            size: stat.size,
            mtime,
            updated_at: at,
            status: 'failed',
            error: key,
          }
        : {
            id,
            source,
            title,
            kind,
            reader: READER_VERSIONS[kind],
            size: stat.size,
            mtime,
            added_at: at,
            updated_at: at,
            added_by: by,
            status: 'failed',
            error: key,
            sections: 0,
            chunks: 0,
            chars: 0,
            embedded: 0,
          };
      library.docs = [...library.docs.filter((doc) => doc.id !== id), failed];
      return { error: key };
    }
  }

  /** Marks documents whose source changed or vanished; changed ones are read again. */
  async function checkSources(root: string, force = false): Promise<void> {
    if (!force && now() - (checked.get(root) ?? 0) < SOURCE_CHECK_MS) return;
    checked.set(root, now());
    const reread = await serial(root, async () => {
      const library = await readLibrary(root);
      const changed: DocRecord[] = [];
      let dirty = false;
      for (const doc of library.docs) {
        let stat: fs.Stats | null = null;
        try {
          stat = await fs.promises.stat(doc.source);
        } catch {
          stat = null;
        }
        if (!stat) {
          if (doc.status !== 'missing') {
            doc.status = 'missing';
            dirty = true;
          }
        } else if (
          stat.size !== doc.size ||
          Math.floor(stat.mtimeMs) !== doc.mtime ||
          doc.status === 'missing' ||
          readByOlder(doc)
        ) {
          doc.status = 'stale';
          changed.push(doc);
          dirty = true;
        }
      }
      if (dirty) await writeLibrary(root, library);
      if (changed.length === 0) return 0;
      const embedding = await deps.embedding().catch((): null => null);
      for (const doc of changed) await ingest(root, library, doc.source, doc.added_by, true, embedding);
      await writeLibrary(root, library);
      return changed.length;
    });
    if (reread > 0) kick(root, true);
  }

  /**
   * Starts the vector job of a library unless it is running. After the model failed, only a forced
   * start (something added, a retry, a new model) calls it again before {@link EMBED_RETRY_MS}.
   */
  function kick(root: string, force = false): void {
    if (disposed) return;
    if (jobs.has(root)) {
      rerun.set(root, force || (rerun.get(root) ?? false));
      return;
    }
    const failed = embedErrors.get(root);
    if (force) embedErrors.delete(root);
    else if (failed && now() - failed.at < EMBED_RETRY_MS) return;
    const job = runEmbedding(root)
      .catch((error: unknown) => log('vector job failed', error))
      .finally(() => {
        jobs.delete(root);
        const again = rerun.get(root);
        rerun.delete(root);
        if (again !== undefined) kick(root, again);
      });
    jobs.set(root, job);
  }

  async function runEmbedding(root: string): Promise<void> {
    const started = generation;
    const current = () => !disposed && started === generation;
    const endpoint = await deps.embedding().catch((): null => null);
    // No model: every readable document is complete as it is, searched by keywords.
    const prepared = await serial(root, async () => {
      const library = await readLibrary(root);
      let dirty = false;
      if (!endpoint) {
        for (const doc of library.docs) {
          if (doc.status === 'embedding') {
            doc.status = 'ready';
            dirty = true;
          }
        }
      } else if (library.model !== endpoint.model) {
        await restartVectors(root, library);
        library.model = endpoint.model;
        dirty = true;
      } else {
        for (const doc of library.docs) {
          if (doc.status === 'ready' && doc.chunks > 0 && doc.embedded < doc.chunks) {
            doc.status = 'embedding';
            dirty = true;
          }
        }
      }
      if (dirty) await writeLibrary(root, library);
      return library;
    });
    if (!endpoint) return;
    let library = prepared;
    let dimsReset = false;
    for (;;) {
      if (!current()) return;
      // A document whose source is gone stays searchable, so it gets vectors too.
      const doc = library.docs.find(
        (entry) =>
          (entry.status === 'embedding' || entry.status === 'missing') &&
          entry.chunks > 0 &&
          entry.embedded < entry.chunks
      );
      if (!doc) return;
      // If a stored vector file is shorter than library.json claims, restart from 0 so offsets stay aligned.
      let startEmbedded = doc.embedded;
      if (startEmbedded > 0) {
        const expectedBytes = library.dims ? startEmbedded * library.dims * 4 : 0;
        const actualBytes = await vectorsByteLength(root, doc.id);
        if (!expectedBytes || actualBytes < expectedBytes) {
          await serial(root, async () => {
            const latest = await readLibrary(root);
            const record = latest.docs.find((entry) => entry.id === doc.id);
            if (!record || record.updated_at !== doc.updated_at) return;
            await clearVectors(root, doc.id);
            record.embedded = 0;
            await writeLibrary(root, latest);
          });
          startEmbedded = 0;
        }
      }
      const chunks = await readChunks(root, doc.id);
      const texts = chunks.slice(startEmbedded).map((chunk) => passageText(doc.title, chunk));
      const signal = { cancelled: false };
      // Where this job's next vectors belong; anyone else moving it (a reset) makes them unwanted.
      let position = startEmbedded;
      try {
        await embed(endpoint, texts, {
          kind: 'passage',
          signal,
          onBatch: (vectors) =>
            serial(root, async () => {
              const latest = await readLibrary(root);
              const record = latest.docs.find((entry) => entry.id === doc.id);
              // Read again, removed or reset meanwhile, or another model chosen: these vectors are not wanted.
              if (
                !current() ||
                !record ||
                record.updated_at !== doc.updated_at ||
                latest.model !== endpoint.model ||
                record.embedded !== position
              ) {
                signal.cancelled = true;
                return;
              }
              const dims = vectors[0]?.length ?? 0;
              if (!dims || vectors.some((vector) => vector.length !== dims)) {
                throw new EmbeddingError('the embedding service returned inconsistent vector dimensions', 'format');
              }
              if (latest.dims !== null && latest.dims !== dims) {
                // A size that changes again within one run means the service itself is inconsistent.
                if (dimsReset) {
                  throw new EmbeddingError(
                    `vector dimensions changed from ${latest.dims} to ${dims} for ${endpoint.model}`,
                    'format'
                  );
                }
                // Same model name, another size (a different service behind it): start every document again.
                dimsReset = true;
                await restartVectors(root, latest);
                await writeLibrary(root, latest);
                signal.cancelled = true;
                return;
              }
              const offsetBytes = record.embedded * dims * 4;
              await appendVectors(root, doc.id, vectors, offsetBytes);
              embedErrors.delete(root);
              record.embedded = Math.min(record.chunks, record.embedded + vectors.length);
              position = record.embedded;
              if (record.embedded >= record.chunks && record.status === 'embedding') record.status = 'ready';
              latest.dims = dims;
              await writeLibrary(root, latest);
            }),
        });
      } catch (error) {
        const message = error instanceof EmbeddingError ? error.message : String(error);
        embedErrors.set(root, { message, at: now() });
        log('embedding stopped', error);
        return;
      }
      library = await readLibrary(root);
      const after = library.docs.find((entry) => entry.id === doc.id);
      // Nothing moved (the model returned too few vectors): stop rather than loop.
      if (after && after.updated_at === doc.updated_at && after.embedded === startEmbedded && !signal.cancelled) {
        return;
      }
    }
  }

  async function state(workspace: string): Promise<DocLibraryState> {
    const root = await rootOf(workspace);
    await checkSources(root);
    const library = await readLibrary(root);
    const endpoint = await deps.embedding().catch((): null => null);
    const needsEmbedding =
      library.docs.some((doc) => doc.status === 'embedding') ||
      (endpoint !== null &&
        library.docs.some(
          (doc) =>
            doc.chunks > 0 &&
            (doc.status === 'ready' || doc.status === 'missing') &&
            (library.model !== endpoint.model || doc.embedded < doc.chunks)
        ));
    if (needsEmbedding) kick(root);
    return {
      root,
      docs: [...library.docs].toSorted((a, b) => a.title.localeCompare(b.title)),
      model: library.model,
      dims: library.dims,
      busy: (pending.get(root) ?? 0) > 0 || jobs.has(root),
      embed_error: embedErrors.get(root)?.message ?? null,
    };
  }

  async function add(workspace: string, targets: string[], by: DocRecord['added_by']): Promise<DocAddResult> {
    const root = await rootOf(workspace);
    const result = await serial(root, async () => {
      const out: DocAddResult = { added: [], unchanged: [], failed: [], skipped: 0 };
      const files: string[] = [];
      const seenIds = new Set<string>();
      for (const target of targets) {
        if (files.length >= FOLDER_FILES_MAX) break;
        try {
          const found = await collect(path.resolve(target), FOLDER_FILES_MAX - files.length);
          for (const file of found.files) {
            const id = docId(file);
            if (!seenIds.has(id)) {
              seenIds.add(id);
              files.push(file);
            }
          }
          out.skipped += found.skipped;
        } catch {
          out.failed.push({ source: path.resolve(target), error: 'missing' });
        }
      }
      const library = await readLibrary(root);
      const embedding = await deps.embedding().catch((): null => null);
      for (const file of files) {
        const outcome = await ingest(root, library, file, by, false, embedding);
        const record = library.docs.find((doc) => doc.id === docId(file));
        if (outcome === 'added' && record) out.added.push(record);
        else if (outcome === 'unchanged' && record) out.unchanged.push(record);
        else if (typeof outcome === 'object') out.failed.push({ source: path.resolve(file), error: outcome.error });
      }
      await writeLibrary(root, library);
      return out;
    });
    kick(root, true);
    return result;
  }

  async function remove(workspace: string, id: string): Promise<void> {
    if (!isValidDocId(id)) throw new Error('docLibrary.notFound');
    const root = await rootOf(workspace);
    await serial(root, async () => {
      const library = await readLibrary(root);
      const before = library.docs.length;
      library.docs = library.docs.filter((doc) => doc.id !== id);
      if (library.docs.length === before) return;
      await removeDocument(root, id);
      await writeLibrary(root, library);
    });
  }

  async function reindex(workspace: string, id: string): Promise<void> {
    if (!isValidDocId(id)) throw new Error('docLibrary.notFound');
    const root = await rootOf(workspace);
    await serial(root, async () => {
      const library = await readLibrary(root);
      const doc = library.docs.find((entry) => entry.id === id);
      if (!doc) throw new Error('docLibrary.notFound');
      const embedding = await deps.embedding().catch((): null => null);
      await ingest(root, library, doc.source, doc.added_by, true, embedding);
      await writeLibrary(root, library);
    });
    kick(root, true);
  }

  /** Validated path to a stored document's Markdown text, without triggering source checks. */
  async function textFilePath(workspace: string, id: string): Promise<string> {
    if (!isValidDocId(id)) throw new Error('docLibrary.notFound');
    const root = await rootOf(workspace);
    const library = await readLibrary(root);
    if (!library.docs.some((entry) => entry.id === id)) throw new Error('docLibrary.notFound');
    return textPath(root, id);
  }

  /** The searchable passages of a library, rebuilt when a document or the vectors change. */
  async function passages(root: string, library: LibraryFile): Promise<Cache> {
    const docs = library.docs.filter((doc) => doc.chunks > 0);
    const key = JSON.stringify([
      library.model,
      library.dims,
      docs.map((doc) => [doc.id, doc.updated_at, doc.embedded]),
    ]);
    const cached = caches.get(root);
    if (cached?.key === key) return cached;
    const items: Passage[] = [];
    const refs: Cache['refs'] = [];
    for (const doc of docs) {
      const chunks = await readChunks(root, doc.id);
      const vectors = library.dims ? await readVectors(root, doc.id, library.dims) : [];
      chunks.forEach((chunk, at) => {
        items.push({ text: passageText(doc.title, chunk), vector: vectors[at] });
        refs.push({ doc, chunk });
      });
    }
    const built: Cache = { key, index: buildIndex(items), refs };
    // Vectors take memory: keep the libraries searched last.
    caches.delete(root);
    caches.set(root, built);
    while (caches.size > CACHED_LIBRARIES) caches.delete(caches.keys().next().value as string);
    return built;
  }

  async function search(workspace: string, query: string, k = SEARCH_K_DEFAULT): Promise<DocSearchResult> {
    const root = await rootOf(workspace);
    await checkSources(root);
    const library = await readLibrary(root);
    const { index, refs } = await passages(root, library);
    const limit = Math.min(SEARCH_K_MAX, Math.max(1, Math.floor(k) || SEARCH_K_DEFAULT));
    const rankings = [keywordRank(index, query)];
    let note: string | undefined;
    let reason: DocSearchReason | undefined;
    let mode: DocSearchResult['mode'] = 'keyword';
    const endpoint = await deps.embedding().catch((): null => null);
    const hasVectors = index.passages.some((passage) => passage.vector);
    if (!endpoint) {
      reason = 'noModel';
      note = 'no embedding model is chosen, so only keywords were matched';
    } else if (index.passages.length === 0) {
      // Empty library: nothing to embed or search with vectors.
    } else if (library.model !== endpoint.model || !hasVectors) {
      reason = 'pending';
      note = 'the passage vectors are still being computed, so only keywords were matched';
      kick(root);
    } else {
      try {
        const [vector] = await embed(endpoint, [query], {
          kind: 'query',
          delays: [],
          timeoutMs: SEARCH_EMBED_TIMEOUT_MS,
        });
        const lacking = library.docs.filter((doc) => doc.chunks > 0 && doc.embedded < doc.chunks);
        if (vector?.length && library.dims !== null && vector.length !== library.dims) {
          // The service behind this model name now answers in another size: compute the passages again.
          await serial(root, async () => {
            const latest = await readLibrary(root);
            if (latest.model !== endpoint.model || latest.dims === null || latest.dims === vector.length) return;
            await restartVectors(root, latest);
            await writeLibrary(root, latest);
          });
          kick(root, true);
          reason = 'pending';
          note = 'the passage vectors are being computed again for a new vector size, so only keywords were matched';
        } else if (vector?.length) {
          rankings.push(vectorRank(index, vector));
          mode = 'hybrid';
        }
        if (reason !== 'pending' && lacking.length > 0) {
          reason = 'partial';
          note = `vectors are still being computed for: ${lacking.map((doc) => doc.title).join(', ')}`;
        }
      } catch (error) {
        reason = 'unreachable';
        note = `the embedding model could not be reached (${error instanceof Error ? error.message : String(error)}), so only keywords were matched`;
      }
    }
    const hits: DocSearchHit[] = fuse(index, rankings, exactTerms(query), limit).map(({ index: at, score }) => {
      const { doc, chunk } = refs[at];
      return Object.assign(
        { doc_id: doc.id, title: doc.title, source: doc.source, chunk: chunk.n, section: chunk.section },
        chunk.page !== undefined ? { page: chunk.page } : {},
        { text: chunk.text, score }
      );
    });
    return { hits, mode, ...(note ? { note } : {}), ...(reason ? { reason } : {}) };
  }

  /** A document by id, title or file name. */
  const findDoc = (library: LibraryFile, ref: string): DocRecord | undefined => {
    const wanted = ref.trim().toLowerCase();
    return (
      library.docs.find((doc) => doc.id === ref.trim()) ??
      library.docs.find((doc) => doc.title.toLowerCase() === wanted) ??
      library.docs.find((doc) => path.basename(doc.source).toLowerCase() === wanted) ??
      library.docs.find((doc) => doc.title.toLowerCase().includes(wanted))
    );
  };

  async function read(workspace: string, request: ReadRequest): Promise<ReadResult> {
    const root = await rootOf(workspace);
    const library = await readLibrary(root);
    const doc = findDoc(library, request.doc);
    if (!doc) throw new Error('docLibrary.notFound');
    const chunks = await readChunks(root, doc.id);
    const outline: ReadResult['outline'] = [];
    const seen = new Set<string>();
    for (const chunk of chunks) {
      const key = chunk.section.join('\u0000');
      if (!seen.has(key)) {
        seen.add(key);
        outline.push({ section: chunk.section, chunk: chunk.n });
      }
    }
    let picked: Chunk[] = [];
    if (request.chunk !== undefined) {
      const around = Math.min(5, Math.max(0, Math.floor(request.around ?? 1)));
      picked = chunks.filter((chunk) => Math.abs(chunk.n - request.chunk!) <= around);
    } else if (request.section?.trim()) {
      const wanted = request.section.trim().toLowerCase();
      // Prefer exact chapter matches over prefix matches over substring matches.
      const tiers = [
        (name: string) => name.toLowerCase() === wanted,
        (name: string) => name.toLowerCase().startsWith(`${wanted} `),
        (name: string) => name.toLowerCase().startsWith(wanted),
        (name: string) => name.toLowerCase().includes(wanted),
      ];
      let hit: ReadResult['outline'][number] | undefined;
      let matchedTier: ((name: string) => boolean) | undefined;
      for (const tier of tiers) {
        const found = outline.find((entry) => entry.section.some(tier));
        if (found) {
          hit = found;
          matchedTier = tier;
          break;
        }
      }
      if (hit && matchedTier) {
        const depth = hit.section.findIndex(matchedTier) + 1;
        const prefix = hit.section.slice(0, depth).join('\u0000');
        picked = chunks.filter((chunk) => chunk.section.slice(0, depth).join('\u0000') === prefix);
      }
    }
    let total = 0;
    let truncated = false;
    const limited: Chunk[] = [];
    for (const chunk of picked) {
      if (total + chunk.text.length > READ_CHARS_MAX && limited.length > 0) {
        truncated = true;
        break;
      }
      limited.push(chunk);
      total += chunk.text.length;
    }
    return { doc, text_path: textPath(root, doc.id), chunks: limited, outline, truncated };
  }

  return {
    state,
    add,
    remove,
    reindex,
    textFilePath,
    search,
    read,
    /** Re-checks sources and restarts the vector job, e.g. after the model changed. */
    refresh: async (workspace: string) => {
      const root = await rootOf(workspace);
      await checkSources(root, true);
      kick(root, true);
    },
    /** After the model choice changed: stops vector jobs of the old one and starts every library's again. */
    modelChanged: () => {
      generation++;
      for (const root of known) kick(root, true);
    },
    /** Waits for queued changes and the vector job (tests, shutdown). */
    idle: async (workspace: string) => {
      const root = await rootOf(workspace);
      for (;;) {
        await queues.get(root);
        const job = jobs.get(root);
        if (!job) return;
        await job;
      }
    },
    dispose: () => {
      disposed = true;
    },
  };
}

export type DocLibraryService = ReturnType<typeof createDocLibraryService>;
