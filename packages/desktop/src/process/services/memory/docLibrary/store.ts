/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The library on disk, `<workspace>/.woody/doc-library/`:
 * - `library.json`: the documents and the embedding model of the stored vectors
 * - `text/<id>.md`: each document's full text
 * - `chunks/<id>.json`: its passages
 * - `vectors/<id>.f32`: one normalized float32 vector per passage, in passage order
 * Writes go to a temporary file first, then replace the old one.
 */

import { createHash, randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import type { DocRecord } from '@/common/types/todo/docLibrary';
import type { Chunk } from './blocks';

export const LIBRARY_DIR = path.join('.woody', 'doc-library');

export type LibraryFile = {
  version: 1;
  /** The embedding model the stored vectors come from. */
  model: string | null;
  dims: number | null;
  docs: DocRecord[];
};

export const emptyLibrary = (): LibraryFile => ({ version: 1, model: null, dims: null, docs: [] });

export const libraryRoot = (workspace: string): string => path.join(workspace, LIBRARY_DIR);

const DOC_ID_RE = /^[0-9a-f]{16}$/;

/** Whether a string is a doc id produced by {@link docId} (prevents path traversal). */
export const isValidDocId = (id: string): boolean => DOC_ID_RE.test(id);

/** A stable id for a source path: the same file always lands in the same entry. */
export function docId(source: string): string {
  const key = path.resolve(source).replace(/\\/g, '/');
  return createHash('sha1')
    .update(process.platform === 'win32' ? key.toLowerCase() : key)
    .digest('hex')
    .slice(0, 16);
}

async function writeAtomic(file: string, data: string | Uint8Array): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(temp, data);
    await fs.promises.rename(temp, file);
  } catch (error) {
    await fs.promises.rm(temp, { force: true }).catch((): undefined => undefined);
    throw error;
  }
}

const textFile = (root: string, id: string) => path.join(root, 'text', `${id}.md`);
const chunksFile = (root: string, id: string) => path.join(root, 'chunks', `${id}.json`);
const vectorsFile = (root: string, id: string) => path.join(root, 'vectors', `${id}.f32`);

export const textPath = textFile;

export async function readLibrary(root: string): Promise<LibraryFile> {
  try {
    const parsed = JSON.parse(await fs.promises.readFile(path.join(root, 'library.json'), 'utf8')) as LibraryFile;
    if (!parsed || !Array.isArray(parsed.docs)) return emptyLibrary();
    return { version: 1, model: parsed.model ?? null, dims: parsed.dims ?? null, docs: parsed.docs };
  } catch {
    return emptyLibrary();
  }
}

export const writeLibrary = (root: string, library: LibraryFile): Promise<void> =>
  writeAtomic(path.join(root, 'library.json'), `${JSON.stringify(library, null, 2)}\n`);

export async function writeDocument(root: string, id: string, markdown: string, chunks: Chunk[]): Promise<void> {
  await writeAtomic(textFile(root, id), markdown);
  await writeAtomic(chunksFile(root, id), JSON.stringify(chunks));
  await fs.promises.rm(vectorsFile(root, id), { force: true });
}

export async function readChunks(root: string, id: string): Promise<Chunk[]> {
  try {
    const parsed = JSON.parse(await fs.promises.readFile(chunksFile(root, id), 'utf8')) as Chunk[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** The stored vectors of a document: as many whole vectors of `dims` as the file holds. */
export async function readVectors(root: string, id: string, dims: number): Promise<Float32Array[]> {
  if (!Number.isInteger(dims) || dims <= 0) return [];
  let buffer: Buffer;
  try {
    buffer = await fs.promises.readFile(vectorsFile(root, id));
  } catch {
    return [];
  }
  const count = Math.floor(buffer.byteLength / (dims * 4));
  const copy = new Float32Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + count * dims * 4));
  return Array.from({ length: count }, (_, index) => copy.subarray(index * dims, (index + 1) * dims));
}

/** Size in bytes of the stored vector file, or 0 when absent. */
export async function vectorsByteLength(root: string, id: string): Promise<number> {
  try {
    return (await fs.promises.stat(vectorsFile(root, id))).size;
  } catch {
    return 0;
  }
}

/**
 * Appends vectors after the ones already stored. When `expectedOffsetBytes` is given, any tail
 * left behind by a previously interrupted batch write past that offset is overwritten or truncated
 * so passage indices stay aligned with their vectors.
 */
export async function appendVectors(
  root: string,
  id: string,
  vectors: Float32Array[],
  expectedOffsetBytes?: number
): Promise<void> {
  const file = vectorsFile(root, id);
  const bytes = Buffer.concat(
    vectors.map((vector) => Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength))
  );
  if (expectedOffsetBytes === 0) {
    await writeAtomic(file, bytes);
    return;
  }
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  if (expectedOffsetBytes !== undefined && expectedOffsetBytes > 0) {
    const size = await vectorsByteLength(root, id);
    if (size > expectedOffsetBytes) await fs.promises.truncate(file, expectedOffsetBytes);
  }
  await fs.promises.appendFile(file, bytes);
}

export const clearVectors = (root: string, id: string): Promise<void> =>
  fs.promises.rm(vectorsFile(root, id), { force: true });

export async function removeDocument(root: string, id: string): Promise<void> {
  await Promise.all([
    fs.promises.rm(textFile(root, id), { force: true }),
    fs.promises.rm(chunksFile(root, id), { force: true }),
    clearVectors(root, id),
  ]);
}
