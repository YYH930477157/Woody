import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLinkCheck, readSymbols } from '@process/services/cmake/workspace/compiled/linked';

let root: string;
const at = (name: string) => path.join(root, name);

/** A 32-bit little-endian ELF file with nothing but a symbol table. */
function makeElf(names: string[], type = 2): Buffer {
  const strings = Buffer.from(`\0${names.join('\0')}\0`, 'latin1');
  const symbols = Buffer.alloc(16 * (names.length + 1));
  let offset = 1;
  names.forEach((name, index) => {
    const entry = 16 * (index + 1);
    symbols.writeUInt32LE(offset, entry);
    symbols[entry + 12] = 0x12;
    symbols.writeUInt16LE(1, entry + 14);
    offset += name.length + 1;
  });
  const head = Buffer.alloc(52);
  head.write('\x7fELF', 0, 'latin1');
  head[4] = 1;
  head[5] = 1;
  head.writeUInt16LE(type, 16);
  head.writeUInt32LE(52 + symbols.length + strings.length, 32);
  head.writeUInt16LE(40, 46);
  head.writeUInt16LE(3, 48);
  const sections = Buffer.alloc(120);
  const section = (index: number, kind: number, start: number, length: number, link: number) => {
    sections.writeUInt32LE(kind, index * 40 + 4);
    sections.writeUInt32LE(start, index * 40 + 16);
    sections.writeUInt32LE(length, index * 40 + 20);
    sections.writeUInt32LE(link, index * 40 + 24);
  };
  section(1, 2, 52, symbols.length, 2);
  section(2, 3, 52 + symbols.length, strings.length, 0);
  return Buffer.concat([head, symbols, strings, sections]);
}

const SOURCE = [
  'void only_by_dead(void) { show(1); }',
  'void dead(void) { only_by_dead(); }',
  'static int helper(int x) { return x * 2; }',
  'int inlined(int x) { return helper(x) + 1; }',
  'void kept(void) { show(inlined(2)); }',
  'void handler(void) { show(3); }',
  'void listed(void) { show(4); }',
  'const job_t jobs[] = { { 1, listed }, { 2, kept } };',
  'void run(void) { start(jobs); }',
  'int total;',
].join('\n');

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'linked-'));
  await fs.writeFile(at('a.c'), SOURCE);
  await fs.writeFile(at('a.h'), 'void dead(void);\nint inlined(int x);\n');
  await fs.writeFile(at('start.s'), ' DCD handler\n');
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const states = async (names: string[], lines: number[], age = 0) => {
  await fs.writeFile(at('demo.elf'), makeElf(names));
  const time = new Date(Date.now() + 60_000 - age);
  await fs.utimes(at('demo.elf'), time, time);
  const found = await createLinkCheck(root, async () => root)(lines.map((line) => ({ file: at('a.c'), line })));
  return found.map(({ name, state }) => `${name ?? '-'} ${state}`);
};

describe('what the linker left in the program', () => {
  it('only calls a function left out when nothing in the program uses it', async () => {
    expect(await states(['kept', 'run', 'jobs'], [1, 2, 3, 4, 5, 6, 7])).toEqual([
      'only_by_dead left_out',
      'dead left_out',
      'helper linked',
      'inlined linked',
      'kept linked',
      'handler linked',
      'listed linked',
    ]);
  });

  it('says nothing about lines outside of functions, or when the source is newer than the program', async () => {
    expect(await states(['kept'], [10])).toEqual(['- unknown']);
    expect(await states(['kept'], [2], 3_600_000)).toEqual(['- unknown']);
  });

  it('says nothing while a program beside it was stripped of its symbols', async () => {
    const bare = makeElf([]);
    bare.writeUInt32LE(0, 32);
    await fs.writeFile(at('firmware.elf'), bare);
    expect(await states(['kept'], [1, 5])).toEqual(['- unknown', '- unknown']);
  });

  it('says nothing about a function that a macro names', async () => {
    await fs.appendFile(at('a.c'), '\nTASK(blink, 100) { show(5); }\n#define TASK(name, ms) void name##_task(void)\n');
    expect(await states(['kept'], [11])).toEqual(['- unknown']);
  });

  it('reads no symbols from an object file or something else', async () => {
    await fs.writeFile(at('a.elf'), makeElf(['kept'], 1));
    await fs.writeFile(at('b.elf'), 'text');
    expect(await readSymbols(at('a.elf'))).toBeNull();
    expect(await readSymbols(at('b.elf'))).toBeNull();
    expect(await readSymbols(at('gone.elf'))).toBeNull();
  });
});
