/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Looks into the folders of a project, and reads places in its code for the window. */

import fs from 'node:fs';
import path from 'node:path';
import type { CodeView, FolderLook } from '../../shared/types';

const SOURCE = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|inc|inl|s|asm|py|java|js|ts|cs|go|rs)$/i;
const DOCUMENT = /\.(?:docx?|xlsx?|xlsm|pdf|md|txt)$/i;
const LIST = /\.(?:xlsx|xlsm)$/i;
const SKIPPED = new Set(['node_modules', 'out', 'dist', 'target', 'build', 'debug', 'release', '__pycache__']);
const LOOK_LIMIT = 20_000;
/** The lists offered; a folder with more of them is not one of requirements. */
const LISTS_MAX = 50;
const DOCUMENT_DEPTH = 3;
/** Source files read to see whether they are text. */
const SAMPLES = 5;
const SAMPLE_BYTES = 4096;
/** Lines shown above and below a place. */
const ABOVE = 5;
const BELOW = 12;
const LINE_MAX = 240;
const FILE_MAX = 8 * 1024 * 1024;

/** Encrypted files are full of bytes no source has. */
export function isText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true;
  let strange = 0;
  for (const byte of bytes) {
    if (byte === 0) return false;
    if (byte < 32 && ![9, 10, 12, 13].includes(byte)) strange++;
  }
  return strange / bytes.length < 0.02;
}

async function readStart(file: string): Promise<Uint8Array> {
  const handle = await fs.promises.open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(SAMPLE_BYTES), 0, SAMPLE_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Counts what is in a folder and its subfolders. */
export async function lookInto(folder: string, kind: 'code' | 'requirements'): Promise<FolderLook> {
  const look: FolderLook = { exists: false, count: 0, more: false, lists: [], encrypted: false };
  const root = await fs.promises.stat(folder).catch((): null => null);
  if (!path.isAbsolute(folder) || !root?.isDirectory()) return look;
  look.exists = true;
  const wanted = kind === 'code' ? SOURCE : DOCUMENT;
  const samples: string[] = [];
  let level = [folder];
  for (let depth = 0; level.length > 0 && !look.more; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      // oxlint-disable-next-line no-await-in-loop -- one folder after another keeps the disk usable
      const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch((): fs.Dirent[] => []);
      for (const entry of entries) {
        const { name } = entry;
        if (name.startsWith('.') || name.startsWith('~$')) continue;
        const full = path.join(dir, name);
        if (entry.isDirectory()) {
          if (!SKIPPED.has(name.toLowerCase()) && (kind === 'code' || depth < DOCUMENT_DEPTH)) next.push(full);
        } else if (entry.isFile() && wanted.test(name)) {
          look.count++;
          if (kind === 'code' && samples.length < SAMPLES) samples.push(full);
          if (kind === 'requirements' && LIST.test(name) && look.lists.length < LISTS_MAX)
            look.lists.push({ name, path: full });
        }
      }
      if (look.count >= LOOK_LIMIT) {
        look.more = true;
        break;
      }
    }
    level = next;
  }
  const readable = await Promise.all(samples.map((file) => readStart(file).then(isText, (): boolean => true)));
  // One odd file is no reason to worry.
  look.encrypted = readable.length > 0 && readable.filter((plain) => !plain).length * 2 > readable.length;
  return look;
}

/** The absolute path of a file of the project; null for anything outside of it. */
export function insideOf(code: string, file: string): string | null {
  const full = path.resolve(code, file);
  const relative = path.relative(code, full);
  return !relative || relative.startsWith('..') || path.isAbsolute(relative) ? null : full;
}
/** As the window shows a file of the project. */
export const nameInside = (code: string, file: string): string => {
  const full = insideOf(code, file);
  return full ? path.relative(code, full).replace(/\\/g, '/') : path.basename(file);
};

function decode(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

/** Reads lines of the code of a project, `from` counted from 1. */
export async function readLines(code: string, file: string, from: number, count: number): Promise<CodeView | null> {
  const full = insideOf(code, file);
  if (!full) return null;
  try {
    // A link in the project may lead out of it.
    const [real, root] = await Promise.all([fs.promises.realpath(full), fs.promises.realpath(code)]);
    if (!insideOf(root, real)) return null;
    const stat = await fs.promises.stat(real);
    if (!stat.isFile() || stat.size > FILE_MAX) return null;
    const bytes = await fs.promises.readFile(real);
    if (!isText(bytes.subarray(0, SAMPLE_BYTES))) return null;
    const lines = decode(bytes).split(/\r?\n/);
    const first = Math.max(1, Math.min(from, lines.length));
    const shown = lines.slice(first - 1, first - 1 + count).map((line) => line.slice(0, LINE_MAX));
    return { title: nameInside(code, file), first, lines: shown, hit: null };
  } catch {
    return null;
  }
}

/** The lines around a place, with it marked. */
export async function readAround(code: string, file: string, line: number): Promise<CodeView | null> {
  const view = await readLines(code, file, line - ABOVE, ABOVE + BELOW + 1);
  const hit = view?.first ? line - view.first : -1;
  return view && { ...view, hit: hit >= 0 && hit < view.lines.length ? hit : null };
}
