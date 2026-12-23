import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEmulator, evaluate } from '@process/services/cmake/workspace/compiled/emulate';

let root: string;
const at = (name: string) => path.join(root, ...name.split('/'));
const write = async (files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    // oxlint-disable-next-line no-await-in-loop -- a few small files
    await fs.mkdir(path.dirname(at(name)), { recursive: true });
    // oxlint-disable-next-line no-await-in-loop -- as above
    await fs.writeFile(at(name), text);
  }
};
const run = async (args: string[] = [], compiler = 'keil-armcc', source = 'src/a.c') => {
  const result = await createEmulator()({ file: at(source), directory: root, compiler, args });
  const of = (map: Map<string, Set<number>> | undefined, name: string) => [...(map?.get(at(name)) ?? [])];
  return {
    kept: (name: string) => of(result.kept, name),
    unsure: (name: string) => of(result.unsure, name),
    macro: (name: string) => result.macros.get(name)?.value,
    isOpen: (name: string) => !result.isUndefined!(name),
  };
};

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'emulate-'));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('the value of a condition', () => {
  const macros = new Map(
    Object.entries({
      TWO: { params: null, body: '2' },
      CHAIN: { params: null, body: '(TWO + 1)' },
      LOOP: { params: null, body: 'LOOP + 1' },
      MAX: { params: ['a', 'b'], body: '((a) > (b) ? (a) : (b))' },
      JOIN: { params: ['a', 'b'], body: 'a ## b' },
      HAS: { params: null, body: 'defined(TWO)' },
    })
  );
  const value = (text: string, sure = true) => {
    const found = evaluate(text, macros, () => sure);
    return `${found.value}${found.sure ? '' : '?'}`;
  };

  it.each([
    ['CHAIN * 2 == 6', '1'],
    ['1 + 2 << 1 | 1', '7'],
    ['0x10u == 16UL && 010 == 8', '1'],
    ['!defined(TWO) || defined NOPE', '0'],
    ['MAX(TWO, 5) == 5', '1'],
    ['JOIN(T, WO) == 2', '1'],
    ['HAS', '1'],
    ['LOOP', '1'],
    ["'A' == 65", '1'],
    ['-1 < 0 ? 4 : 5', '4'],
    ['NOPE == 0', '1'],
  ])('%s is %s', (text, expected) => {
    expect(value(text)).toBe(expected);
  });

  it('is only in doubt when the unknown name decides', () => {
    expect(value('NOPE || TWO', false)).toBe('1');
    expect(value('NOPE && 0', false)).toBe('0');
    expect(value('NOPE || 0', false)).toBe('0?');
    expect(value('1 +', true)).toMatch(/\?$/);
  });
});

describe('following the directives of a source file', () => {
  it('uses the defines, headers and earlier definitions of the unit', async () => {
    await write({
      'inc/config.h':
        '#ifndef CONFIG_H\n#define CONFIG_H\n#if PRODUCT == 2\n#define DEPTH 200\n#else\n#define DEPTH 50\n#endif\n#endif\n',
      'src/a.c':
        '#include "config.h"\n#include "config.h"\n#if DEPTH > 100\nint big;\n#elif defined(EXTRA)\nint extra;\n#else\nint small;\n#endif\n',
    });
    const two = await run(['-Iinc', '-DPRODUCT=2']);
    expect(two.kept('src/a.c')).toEqual([1, 2, 3, 4]);
    expect(two.kept('inc/config.h')).toEqual([1, 2, 3, 4]);
    expect(two.macro('DEPTH')).toBe('200');
    expect((await run(['-Iinc', '-DEXTRA'])).kept('src/a.c')).toEqual([1, 2, 5, 6]);
    expect((await run(['-Iinc'])).kept('src/a.c')).toEqual([1, 2, 7, 8]);
  });

  it('reads a definition that goes on after a comment over several lines', async () => {
    await write({ 'src/a.c': '#define RUN(x) do { \\\n  /* first\n   * then */ x; \\\n  } while (0)\nint a;\n' });
    const { kept, macro } = await run();
    expect(macro('RUN')).toBe('(x) do { x; } while (0)');
    expect(kept('src/a.c')).toEqual([1, 5]);
  });

  it('is not sure once a header of the project is missing, but knows the compiler and header guards', async () => {
    await write({
      'inc/a.h': '#ifndef __A_H\n#define __A_H\nint a;\n#endif\n',
      'src/a.c':
        '#include <stdint.h>\n#include "a.h"\n#ifdef FEATURE\nint one;\n#endif\n#include "gone.h"\n#ifdef FEATURE\nint two;\n#endif\n#ifdef __ICCARM__\nint iar;\n#endif\n#if __FPU_PRESENT\nint fpu;\n#endif\n',
    });
    const keil = await run(['-Iinc']);
    expect(keil.unsure('inc/a.h')).toEqual([]);
    expect(keil.unsure('src/a.c')).toEqual([7, 13]);
    expect((await run(['-Iinc'], 'ICCARM')).kept('src/a.c')).toContain(11);
  });

  it('leaves to the compiler what only the compiler knows', async () => {
    await write({ 'src/a.c': '#if __has_attribute(noinit)\nint a;\n#endif\n' });
    expect((await run([], 'keil-armclang')).unsure('src/a.c')).toEqual([1]);
  });

  it('takes neither side of an #if that only the compiler can decide', async () => {
    await write({
      'src/fast.h': '#define SPEED 9\nint fast;\n',
      'src/a.c':
        '#define MODE 0\n#if __has_attribute(noinit)\n#define MODE 1\n#include "fast.h"\n#else\nint b;\n#endif\n#if MODE == 1\nint c;\n#endif\n#ifndef SPEED\nint d;\n#endif\n#ifdef OTHER\nint e;\n#endif\n',
    });
    const { kept, unsure, macro, isOpen } = await run([], 'keil-armclang');
    expect(unsure('src/a.c')).toEqual([2, 5, 8, 11]);
    expect(kept('src/a.c')).toEqual([1]);
    expect(unsure('src/fast.h')).toEqual([0]);
    expect([macro('MODE'), macro('SPEED'), isOpen('MODE'), isOpen('SPEED')]).toEqual([
      undefined,
      undefined,
      true,
      true,
    ]);
  });

  it('knows that a default leaves the name defined, though not with which value', async () => {
    await write({
      'src/a.c':
        '#include "gone.h"\n#ifndef DEPTH\n#define DEPTH 1\n#endif\n#ifdef DEPTH\nint a;\n#endif\n#if DEPTH > 1\nint b;\n#endif\n',
    });
    const { kept, unsure, macro } = await run();
    expect(kept('src/a.c')).toEqual([1, 5, 6]);
    expect(unsure('src/a.c')).toEqual([2, 8]);
    expect(macro('DEPTH')).toBeUndefined();
  });

  it('compiles the code around a branch that cannot be told', async () => {
    await write({ 'src/a.c': '#ifndef READY\n#if __OPTIMIZE__\nint a;\n#endif\n#endif\n' });
    const { kept, unsure } = await run([], 'keil-armclang');
    expect(kept('src/a.c')).toEqual([1]);
    expect(unsure('src/a.c')).toEqual([2]);
  });

  it.each([
    ['keil-armcc', '__GNUC_MINOR__', [], []],
    ['keil-armcc', '__GNUC_MINOR__', ['--gnu'], [1]],
    ['keil-armclang', '__clang_major__', [], [1]],
    ['keil-armclang', '__SIZEOF_INT__', [], [1]],
    ['keil-armclang', '__ICCARM__', [], []],
    ['ICCARM', '__CORE__', [], [1]],
    ['ICCARM', '__AVR_ATmega128__', [], []],
    ['ICCAVR', '__AVR_ATmega128__', [], [1]],
    ['keil-c51', '__MODEL__', [], [1]],
    ['keil-armcc', '_SERIES_16FX', [], []],
  ])('%s asked for %s with %j: in doubt at %j', async (compiler, name, args, expected) => {
    await write({ 'src/a.c': `#if ${name}\nint a;\n#endif\n` });
    expect((await run(args, compiler)).unsure('src/a.c')).toEqual(expected);
  });

  it('knows a C++ source', async () => {
    const text = '#ifdef __cplusplus\nint a;\n#endif\n';
    await write({ 'src/a.c': text, 'src/b.cpp': text });
    expect((await run()).kept('src/a.c')).toEqual([]);
    expect((await run([], 'keil-armcc', 'src/b.cpp')).kept('src/b.cpp')).toEqual([1, 2]);
  });

  it('fails for a source that is gone', async () => {
    await expect(run()).rejects.toThrow('compiled.sourceMissing');
  });
});
