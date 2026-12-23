/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Asking the project's own compiler what it compiles: the entries of `compile_commands.json`, the
 * arguments that matter to the preprocessor, and what its output (`-E -dDI`) says about each file.
 */

import path from 'node:path';

export type CompileUnit = { file: string; directory: string; compiler: string; args: string[] };

export type MacroDefinition = { value: string; file: string | null; line: number };

export type UnitResult = {
  /** Lines of each file (absolute path) that left something in the output, or begin a compiled branch. */
  kept: Map<string, Set<number>>;
  /** Macros in force at the end of the unit. */
  macros: Map<string, MacroDefinition>;
  /** Lines of `#if`, `#elif` and `#else` whose outcome only the compiler could tell. */
  unsure?: Map<string, Set<number>>;
  /** Whether a name that is not among the macros is surely not defined; always so when a compiler was asked. */
  isUndefined?: (name: string) => boolean;
};

/** Among the unsure lines of a file: nobody can tell whether the file is included at all. */
export const WHOLE_FILE = 0;

/** Splits a Windows command line the way programs do (CommandLineToArgvW rules). */
export function splitCommandLine(command: string): string[] {
  const args: string[] = [];
  let current = '';
  let quoted = false;
  let started = false;
  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (char === '\\') {
      let slashes = 1;
      while (command[index + 1] === '\\') {
        slashes++;
        index++;
      }
      if (command[index + 1] === '"') {
        current += '\\'.repeat(Math.floor(slashes / 2));
        if (slashes % 2) {
          current += '"';
          index++;
        }
      } else current += '\\'.repeat(slashes);
      started = true;
    } else if (char === '"') {
      quoted = !quoted;
      started = true;
    } else if (/\s/.test(char) && !quoted) {
      if (started) args.push(current);
      current = '';
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (started) args.push(current);
  return args;
}

/** Options with their value in the next argument. */
const WITH_VALUE = /^(?:-[DUI]|-isystem|-iquote|-idirafter|-include|-imacros|-isysroot|--sysroot|-x)$/;
const ALLOWED =
  /^(?:-[DUI].+|-isystem.+|-iquote.+|-idirafter.+|-isysroot.+|--sysroot=.+|-std=.+|-ansi|-nostdinc(?:\+\+)?|-undef|-pthread|-O\w*|-m[\w.=+,-]+|-f(?:no-)?(?:short-enums|short-wchar|signed-char|unsigned-char|pic|PIC|pie|PIE|openmp|exceptions|rtti|freestanding|hosted|fast-math|stack-protector(?:-\w+)?))$/;

/**
 * The arguments that decide what the preprocessor does. Everything else is left out, so a changed
 * `compile_commands.json` cannot make the compiler write files or load plugins.
 */
export function preprocessorArguments(args: readonly string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < args.length; index++) {
    if (WITH_VALUE.test(args[index]) && index + 1 < args.length) kept.push(args[index], args[++index]);
    else if (ALLOWED.test(args[index])) kept.push(args[index]);
  }
  return kept;
}

/** The compile units of `compile_commands.json`; entries that make no sense are left out. */
export function parseCompileCommands(json: string): CompileUnit[] {
  const parsed: unknown = JSON.parse(json);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((value) => {
    const entry = value as { directory?: unknown; file?: unknown; command?: unknown; arguments?: unknown } | null;
    if (typeof entry?.directory !== 'string' || typeof entry.file !== 'string') return [];
    const words = Array.isArray(entry.arguments)
      ? entry.arguments.filter((word): word is string => typeof word === 'string')
      : typeof entry.command === 'string'
        ? splitCommandLine(entry.command)
        : [];
    if (words.length < 2) return [];
    const [compiler, ...args] = words;
    return [{ file: path.resolve(entry.directory, entry.file), directory: entry.directory, compiler, args }];
  });
}

/** Collects what `-E -dDI` prints, line by line. */
export function createOutputReader(directory: string): { line: (text: string) => void; result: UnitResult } {
  const result: UnitResult = { kept: new Map(), macros: new Map() };
  let file: string | null = null;
  let lines: Set<number> | null = null;
  let at = 0;
  const resolved = new Map<string, string>();
  const line = (text: string): void => {
    const marker = /^# (\d+) "((?:[^"\\]|\\.)*)"/.exec(text);
    if (marker) {
      const name = marker[2].replace(/\\(.)/g, '$1');
      at = Number(marker[1]);
      if (name.startsWith('<')) {
        file = null;
        lines = null;
        return;
      }
      file = resolved.get(name) ?? path.resolve(directory, name);
      resolved.set(name, file);
      lines = result.kept.get(file) ?? new Set();
      result.kept.set(file, lines);
      return;
    }
    if (text.trim()) {
      lines?.add(at);
      const define = /^#\s*(define|undef) ([A-Za-z_]\w*)(\([^)]*\))?\s?(.*)$/.exec(text);
      if (define?.[1] === 'define') {
        result.macros.set(define[2], {
          value: `${define[3] ? `${define[3]} ` : ''}${define[4].trim()}`,
          file,
          line: at,
        });
      } else if (define) result.macros.delete(define[2]);
    }
    at++;
  };
  return { line, result };
}
