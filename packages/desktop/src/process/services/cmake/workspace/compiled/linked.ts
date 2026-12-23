/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Which compiled functions made it into the program. The linker drops what nothing uses, and the
 * symbol table of the program tells what is left. A function can also be missing there because it
 * was put into its callers, so one is only called left out when nothing that is left uses it.
 */

import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { C_SOURCE, definitionsIn, listSources, readSource, type Definition } from './definitions';

const PROGRAM = /(?:\.(?:elf|axf|out|exe)|^[^.]+)$/i;
const SEARCH_DEPTH = 5;
const MAX_TABLE_BYTES = 128 * 1024 * 1024;
/** Who uses a function that is missing, who uses those, and so on. */
const MAX_ROUNDS = 6;

type Read = (offset: number, length: number) => Promise<Buffer>;

const textAt = (table: Buffer, offset: number): string => {
  const end = table.indexOf(0, offset);
  return offset < table.length ? table.toString('latin1', offset, end < 0 ? table.length : end) : '';
};

async function elfSymbols(read: Read): Promise<Symbols> {
  const head = await read(0, 64);
  const wide = head[4] === 2;
  const little = head[5] === 1;
  const u16 = (from: Buffer, at: number) => (little ? from.readUInt16LE(at) : from.readUInt16BE(at));
  const u32 = (from: Buffer, at: number) => (little ? from.readUInt32LE(at) : from.readUInt32BE(at));
  const address = (from: Buffer, at: number) =>
    wide ? Number(little ? from.readBigUInt64LE(at) : from.readBigUInt64BE(at)) : u32(from, at);
  // Programs and position-independent ones; an object file says nothing about linking.
  if (![2, 3].includes(u16(head, 16))) return null;
  const table = address(head, wide ? 40 : 32);
  const size = u16(head, wide ? 58 : 46);
  const count = u16(head, wide ? 60 : 48);
  if (!table || !count) return 'stripped';
  const sections = await read(table, size * count);
  const section = (index: number) => {
    const at = index * size;
    return {
      type: u32(sections, at + 4),
      offset: address(sections, at + (wide ? 24 : 16)),
      length: address(sections, at + (wide ? 32 : 20)),
      link: u32(sections, at + (wide ? 40 : 24)),
    };
  };
  const found = Array.from({ length: count }, (_, index) => section(index)).find(({ type }) => type === 2);
  if (!found) return 'stripped';
  const [symbols, names] = await Promise.all([
    read(found.offset, found.length),
    read(section(found.link).offset, section(found.link).length),
  ]);
  const entry = wide ? 24 : 16;
  const out = new Set<string>();
  for (let at = 0; at + entry <= symbols.length; at += entry) {
    const kind = symbols[at + (wide ? 4 : 12)] & 15;
    const place = u16(symbols, at + (wide ? 6 : 14));
    // Data and functions that have a place in the program.
    if (kind <= 2 && place !== 0) out.add(textAt(names, u32(symbols, at)));
  }
  return out;
}

/** Names in a program; `stripped` when it has none, null when the file is no program. */
type Symbols = Set<string> | 'stripped' | null;
async function windowsSymbols(read: Read): Promise<Symbols> {
  const start = (await read(0x3c, 4)).readUInt32LE(0);
  const head = await read(start, 24);
  if (head.toString('latin1', 0, 4) !== 'PE\0\0') return null;
  const table = head.readUInt32LE(12);
  const count = head.readUInt32LE(16);
  if (!table || !count) return 'stripped';
  const symbols = await read(table, count * 18);
  const length = (await read(table + count * 18, 4)).readUInt32LE(0);
  const names = await read(table + count * 18, length);
  // 32-bit programs put an underscore before every C name.
  const underscore = head.readUInt16LE(4) === 0x14c;
  const out = new Set<string>();
  for (let at = 0; at + 18 <= symbols.length; at += 18 * (1 + symbols[at + 17])) {
    const long = symbols.readUInt32LE(at) === 0;
    const name = long ? textAt(names, symbols.readUInt32LE(at + 4)) : textAt(symbols.subarray(at, at + 8), 0);
    if (symbols.readInt16LE(at + 12) > 0) out.add(underscore ? name.replace(/^_/, '') : name);
  }
  return out;
}

/** The functions and data in a program. */
export async function readSymbols(file: string): Promise<Symbols> {
  const handle = await fs.open(file, 'r').catch((): null => null);
  if (!handle) return null;
  const read: Read = async (offset, length) => {
    if (length < 0 || length > MAX_TABLE_BYTES) throw new Error('compiled.programUnreadable');
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    if (bytesRead < length) throw new Error('compiled.programUnreadable');
    return buffer;
  };
  try {
    const magic = (await read(0, 4)).toString('latin1');
    const symbols = await (magic === '\x7fELF'
      ? elfSymbols(read)
      : magic.startsWith('MZ')
        ? windowsSymbols(read)
        : null);
    return symbols instanceof Set && symbols.size === 0 ? 'stripped' : symbols;
  } catch {
    // It may be the program in question.
    return 'stripped';
  } finally {
    await handle.close();
  }
}

/** The files that may be a program: the one named, or those in a folder and below. */
async function programsAt(place: string, depth = 0): Promise<string[]> {
  const stat = await fs.stat(place).catch((): null => null);
  if (!stat) return [];
  if (stat.isFile()) return [place];
  if (depth > SEARCH_DEPTH) return [];
  const entries = await fs.readdir(place, { withFileTypes: true }).catch((): Dirent[] => []);
  const found = await Promise.all(
    entries.map((entry) => {
      const full = path.join(place, entry.name);
      if (entry.isDirectory())
        return /^(?:CMakeFiles|_deps|\..*)$/i.test(entry.name) ? [] : programsAt(full, depth + 1);
      return PROGRAM.test(entry.name) ? [full] : [];
    })
  );
  return found.flat();
}

export type LinkState = 'linked' | 'left_out' | 'unknown';

/** Answers for functions of the code under `root`, from the program built at `output`. */
export function createLinkCheck(root: string, output: () => Promise<string | null>) {
  const symbols = new Map<string, { stamp: number; names: Symbols }>();

  /** The programs with their symbols and the time of the oldest one. */
  const built = async (): Promise<{ names: Set<string>; time: number } | null> => {
    const place = await output();
    const files = place ? await programsAt(place) : [];
    const read = await Promise.all(
      files.map(async (file) => {
        const { mtimeMs: stamp } = await fs.stat(file);
        const known = symbols.get(file);
        if (known?.stamp === stamp) return known;
        const entry = { stamp, names: await readSymbols(file) };
        symbols.set(file, entry);
        return entry;
      })
    );
    // A test program beside a stripped firmware says nothing about the firmware.
    if (read.some(({ names }) => names === 'stripped')) return null;
    const programs = read.flatMap(({ stamp, names }) => (names instanceof Set ? [{ stamp, names }] : []));
    if (programs.length === 0) return null;
    return {
      names: new Set(programs.flatMap(({ names }) => [...names])),
      time: Math.min(...programs.map(({ stamp }) => stamp)),
    };
  };

  /** Names among `missing` that nothing in the program uses. */
  const unusedOf = async (
    missing: ReadonlySet<string>,
    kept: ReadonlySet<string>
  ): Promise<{ unused: Set<string>; made: Set<string> }> => {
    const files = await listSources(root);
    const texts = new Map<string, string>();
    for (let start = 0; start < files.length; start += 64) {
      // oxlint-disable-next-line no-await-in-loop -- a few files at a time
      await Promise.all(
        files.slice(start, start + 64).map(async (file) => {
          const text = await readSource(file);
          if (text !== null) texts.set(file, text);
        })
      );
    }
    const parsed = new Map<string, Definition[]>();
    const users = new Map<string, Set<string>>();
    /** Used by something that is in the program, or that cannot be judged. */
    const used = new Set<string>();
    const made = new Set<string>();
    let wanted = [...missing];
    for (let round = 0; wanted.length > 0; round++) {
      if (round === MAX_ROUNDS) {
        for (const name of wanted) used.add(name);
        break;
      }
      for (const name of wanted) users.set(name, new Set());
      const any = new RegExp(`\\b(?:${wanted.join('|')})\\b`);
      const words = new RegExp(any.source, 'g');
      for (const [file, text] of texts) {
        if (!any.test(text)) continue;
        if (!C_SOURCE.test(file)) {
          for (const [name] of text.matchAll(words)) used.add(name);
          continue;
        }
        const definitions = parsed.get(file) ?? definitionsIn(text);
        parsed.set(file, definitions);
        for (const { kind, names, text: words_ } of definitions) {
          if (kind === 'declaration' || kind === 'type' || kind === 'include') continue;
          for (const [name] of words_.matchAll(words)) {
            if (names.includes(name)) {
              // The function goes by a name that the macro makes.
              if (kind === 'macro') made.add(name);
              continue;
            }
            if (kind === 'call' || names.length === 0 || names.some((user) => kept.has(user))) used.add(name);
            else for (const user of names) users.get(name)!.add(user);
          }
        }
      }
      wanted = [...new Set(wanted.flatMap((name) => [...users.get(name)!]))].filter((name) => !users.has(name));
    }
    // Whoever is used makes used what it uses.
    for (let before = -1; before !== used.size; ) {
      before = used.size;
      for (const [name, by] of users) if ([...by].some((user) => used.has(user))) used.add(name);
    }
    return { unused: new Set([...missing].filter((name) => !used.has(name) && !made.has(name))), made };
  };

  /** For each line the state of the function it is in; `unknown` outside of functions and without a fresh program. */
  return async (places: readonly { file: string; line: number }[]): Promise<{ state: LinkState; name?: string }[]> => {
    const program = await built();
    if (!program) return places.map(() => ({ state: 'unknown' }));
    const files = new Map<string, Promise<Definition[]>>();
    for (const { file } of places) {
      if (files.has(file)) continue;
      files.set(
        file,
        fs.stat(file).then(async ({ mtimeMs }) => {
          // The program was built before the last change of this file.
          if (mtimeMs > program.time || !/\.c$/i.test(file)) return [];
          return definitionsIn((await readSource(file)) ?? '');
        })
      );
    }
    const names = await Promise.all(
      places.map(async ({ file, line }) => {
        const definitions = await files.get(file)!.catch((): Definition[] => []);
        return definitions.find((entry) => entry.kind === 'function' && entry.start <= line && entry.end >= line)
          ?.names[0];
      })
    );
    const missing = new Set(names.filter((name): name is string => name !== undefined && !program.names.has(name)));
    const { unused, made } = missing.size ? await unusedOf(missing, program.names) : { unused: missing, made: missing };
    return names.map((name) =>
      name === undefined || made.has(name)
        ? { state: 'unknown' }
        : { state: unused.has(name) ? 'left_out' : 'linked', name }
    );
  };
}

export type LinkCheck = ReturnType<typeof createLinkCheck>;
