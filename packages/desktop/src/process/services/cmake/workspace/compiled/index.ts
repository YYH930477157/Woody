/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Which code the configured build really compiles. Embedded code is full of `#if`, and neither a
 * text search nor the code index knows which branch is in use, so the project's own compiler is
 * asked: the file in question is preprocessed with the arguments of its compile command, only when
 * somebody asks and again when a source changed. Nothing is built and no file is written.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { ProcessRunner } from '../../processRunner';
import { branchAt, branchStates, type Branch } from './conditions';
import {
  createOutputReader,
  parseCompileCommands,
  preprocessorArguments,
  splitCommandLine,
  type CompileUnit,
  type MacroDefinition,
  type UnitResult,
} from './preprocess';

export type { Branch, BranchState } from './conditions';

/** The configured build a project's questions are answered from. */
export type CompileContext = {
  buildDirectory: string;
  /** The compilers chosen in the CMake panel; no other program is started. */
  compilers: string[];
  env: NodeJS.ProcessEnv;
  /** The chosen variant, e.g. `buildType=Debug, product=a1`. */
  label: string;
};

export type FileStatus =
  /** Compiled, or included by a compiled file; `units` are the files it was looked at through. */
  | { state: 'compiled'; branches: Branch[]; units: string[] }
  /** No compile command and no compiled file includes it. */
  | { state: 'unused' }
  /** The time was up before a file that includes it was found, or the compiler failed. */
  | { state: 'unknown'; reason: string };

export type LineStatus = { state: 'compiled' | 'skipped' | 'unused' | 'unknown'; condition?: string };

export type MacroStatus = {
  name: string;
  /** The compiled file whose macros these are. */
  unit: string;
  /** Null when no file looked at defines it. */
  definition: MacroDefinition | null;
  /** The macros its value uses, with theirs. */
  uses: { name: string; definition: MacroDefinition }[];
  /** False when the time was up before every compiled file was looked at. */
  complete: boolean;
};

/** Files a unit read, with their state then: enough to skip it when looking for a header. */
type Reads = { files: string[]; keys: Set<string>; stamp: string };
/** Modification times, read once per question. */
type Stats = Map<string, Promise<number>>;
type Question = { deadline: number; stats: Stats };

const COMMANDS_MAX_BYTES = 64 * 1024 * 1024;
const SOURCE_MAX_BYTES = 8 * 1024 * 1024;
const UNIT_TIMEOUT_MS = 60_000;
/** A question is answered within this time; work still running ends in the cache for the next one. */
const QUESTION_MS = 20_000;
/** Compilations a header is looked at through: more could differ, but these cover the usual case. */
const HEADER_UNITS = 3;
const PARALLEL = 4;
/** Full results are large (every line and macro of every header), so only the last few stay. */
const CACHED_RESULTS = 16;
const MACRO_DEPTH = 4;

const keyOf = (file: string): string => {
  const normal = path.normalize(file);
  return process.platform === 'win32' ? normal.toLowerCase() : normal;
};
const unitKey = (unit: CompileUnit): string => `${keyOf(unit.file)}\n${unit.args.join(' ')}`;
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Runs at most `size` pieces of work at a time. */
function createLimit(size: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (active >= size) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await work();
    } finally {
      // The place goes straight to the next one waiting.
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

export function createCompiledCode(context: CompileContext, runner: ProcessRunner, now: () => number = Date.now) {
  const results = new Map<string, UnitResult>();
  const reads = new Map<string, Reads>();
  const running = new Map<string, Promise<UnitResult>>();
  /** The unit each macro asked about was found in. */
  const definedIn = new Map<string, string>();
  const limited = createLimit(PARALLEL);
  let commands: { stamp: number; units: CompileUnit[] } | null = null;

  const ask = (budgetMs = QUESTION_MS): Question => ({ deadline: now() + budgetMs, stats: new Map() });

  const within = <T>(work: Promise<T>, { deadline }: Question): Promise<T> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), Math.max(0, deadline - now()));
      work.then(resolve, reject).finally(() => clearTimeout(timer));
    });

  const units = async (): Promise<CompileUnit[]> => {
    const file = path.join(context.buildDirectory, 'compile_commands.json');
    const stat = await fs.stat(file).catch(() => {
      throw new Error('compiled.notConfigured');
    });
    if (commands?.stamp === stat.mtimeMs) return commands.units;
    if (stat.size > COMMANDS_MAX_BYTES) throw new Error('compiled.tooLarge');
    commands = { stamp: stat.mtimeMs, units: parseCompileCommands(await fs.readFile(file, 'utf8')) };
    results.clear();
    reads.clear();
    return commands.units;
  };

  const stampOf = async (files: readonly string[], stats: Stats): Promise<string> => {
    const times = files.map((file) => {
      const known = stats.get(file);
      if (known) return known;
      const time = fs.stat(file).then(
        (stat) => stat.mtimeMs,
        () => 0
      );
      stats.set(file, time);
      return time;
    });
    return (await Promise.all(times)).join(',');
  };

  /** What the unit read last time, unless one of those files changed since. */
  const fresh = async (unit: CompileUnit, stats: Stats): Promise<Reads | null> => {
    const known = reads.get(unitKey(unit));
    return known && (await stampOf(known.files, stats)) === known.stamp ? known : null;
  };

  /** Response files hold the include folders of long commands. */
  const expand = async (unit: CompileUnit): Promise<string[]> =>
    (
      await Promise.all(
        unit.args.map(async (arg) =>
          arg.startsWith('@')
            ? splitCommandLine(await fs.readFile(path.resolve(unit.directory, arg.slice(1)), 'utf8'))
            : [arg]
        )
      )
    ).flat();

  const compute = async (unit: CompileUnit): Promise<UnitResult> => {
    const compiler = context.compilers.find((known) => keyOf(known) === keyOf(unit.compiler));
    if (!compiler) throw new Error('compiled.otherCompiler');
    const reader = createOutputReader(unit.directory);
    let rest = '';
    let errors = '';
    const { code } = await runner({
      executable: compiler,
      args: [...preprocessorArguments(await expand(unit)), '-w', '-E', '-dDI', unit.file],
      cwd: unit.directory,
      env: context.env,
      timeoutMs: UNIT_TIMEOUT_MS,
      signal: new AbortController().signal,
      onOutput: (text) => {
        const lines = (rest + text).split(/\r?\n/);
        rest = lines.pop() ?? '';
        for (const line of lines) reader.line(line);
      },
      // Kept apart: a message between the lines of the output would shift their numbers.
      onError: (text) => {
        errors ||=
          text
            .split(/\r?\n/)
            .find((line) => /: (?:fatal )?error: /.test(line))
            ?.trim() ?? '';
      },
    });
    if (rest) reader.line(rest);
    if (code !== 0) throw new Error(errors || `compiler exit ${code}`);
    return reader.result;
  };

  const preprocess = async (unit: CompileUnit, stats: Stats): Promise<UnitResult> => {
    const key = unitKey(unit);
    const known = results.get(key);
    if (known && (await fresh(unit, stats))) return known;
    const started = running.get(key);
    if (started) return started;
    const work = limited(() => compute(unit))
      .then(async (result) => {
        const files = [...result.kept.keys()];
        reads.set(key, { files, keys: new Set(files.map(keyOf)), stamp: await stampOf(files, new Map()) });
        results.delete(key);
        results.set(key, result);
        if (results.size > CACHED_RESULTS) results.delete(results.keys().next().value!);
        return result;
      })
      .finally(() => running.delete(key));
    running.set(key, work);
    return work;
  };

  /** The lines of `file` the unit kept, or null when it does not read that file. */
  const linesOf = async (unit: CompileUnit, file: string, stats: Stats): Promise<Set<number> | null> => {
    const key = keyOf(file);
    const known = await fresh(unit, stats);
    if (known && !known.keys.has(key)) return null;
    const { kept } = await preprocess(unit, stats);
    for (const [name, lines] of kept) if (keyOf(name) === key) return lines;
    return null;
  };

  /** Tells for each unit whether its source has the word. */
  const mention = (all: CompileUnit[], word: string): Promise<boolean[]> =>
    Promise.all(
      all.map(async (unit) =>
        (await fs.readFile(unit.file, 'latin1').catch((): string => '')).toLowerCase().includes(word.toLowerCase())
      )
    );

  /** `first`, then those whose source has `word`, then one of each folder after another. */
  const likely = async (all: CompileUnit[], first: CompileUnit[], word: string): Promise<CompileUnit[]> => {
    const naming = await mention(all, word);
    const seen = new Map<string, number>();
    const turns = all.map((unit) => {
      const folder = keyOf(path.dirname(unit.file));
      const turn = seen.get(folder) ?? 0;
      seen.set(folder, turn + 1);
      return { unit, turn };
    });
    // A library's hundreds of files may come first, and none of them sees the project's headers.
    const mixed = turns.toSorted((a, b) => a.turn - b.turn).map(({ unit }) => unit);
    return [...new Set([...first, ...all.filter((_, index) => naming[index]), ...mixed])];
  };

  /** Compiled files that may include `file`, those known to first. */
  const candidates = async (all: CompileUnit[], file: string): Promise<CompileUnit[]> => {
    const key = keyOf(file);
    const known = all.filter((unit) => reads.get(unitKey(unit))?.keys.has(key));
    return known.length >= HEADER_UNITS ? known : likely(all, known, path.basename(file));
  };

  /** Compiled files that may define a macro, the one it was found in before first. */
  const definers = async (all: CompileUnit[], name: string): Promise<CompileUnit[]> => {
    const before = all.filter((unit) => unitKey(unit) === definedIn.get(name));
    return before.length > 0 ? [...new Set([...before, ...all])] : likely(all, [], name);
  };

  type Looked = { found: { unit: CompileUnit; lines: Set<number> }[]; error: string | null };

  /** The compilations that read `file`; `error` tells why there may be more. */
  const lookThrough = async (file: string, question: Question): Promise<Looked> => {
    const all = await units();
    const own = all.filter((unit) => keyOf(unit.file) === keyOf(file));
    const queue = own.length > 0 ? own : await candidates(all, file);
    const wanted = own.length > 0 ? own.length : HEADER_UNITS;
    const found: Looked['found'] = [];
    let error: string | null = null;
    for (let start = 0; start < queue.length && found.length < wanted; start += PARALLEL) {
      if (now() > question.deadline) return { found, error: error ?? 'timeout' };
      // oxlint-disable-next-line no-await-in-loop -- a few at a time, stopping once enough are found
      await Promise.all(
        queue.slice(start, start + PARALLEL).map(async (unit) => {
          try {
            const lines = await within(linesOf(unit, file, question.stats), question);
            if (lines) found.push({ unit, lines });
          } catch (cause) {
            error ??= reasonOf(cause);
          }
        })
      );
    }
    return { found, error };
  };

  const fileStatus = async (file: string, question: Question): Promise<FileStatus> => {
    const { found, error } = await lookThrough(file, question);
    if (found.length === 0) return error ? { state: 'unknown', reason: error } : { state: 'unused' };
    const kept = new Set(found.flatMap(({ lines }) => [...lines]));
    const stat = await fs.stat(file);
    if (stat.size > SOURCE_MAX_BYTES) return { state: 'unknown', reason: 'compiled.tooLarge' };
    // Directives are ASCII in every encoding the sources use.
    const source = await fs.readFile(file, 'latin1');
    return { state: 'compiled', branches: branchStates(source, kept), units: found.map(({ unit }) => unit.file) };
  };

  return {
    label: context.label,

    file: (file: string): Promise<FileStatus> => fileStatus(file, ask()),

    /** The state of single lines, e.g. of search results; what is not known in time stays open. */
    async lines(places: readonly { file: string; line: number }[], budgetMs: number): Promise<LineStatus[]> {
      const question = ask(budgetMs);
      const files = new Map<string, Promise<FileStatus>>();
      for (const { file } of places) {
        if (files.has(file)) continue;
        files.set(
          file,
          within(fileStatus(file, question), question).catch(
            (error: unknown) => ({ state: 'unknown', reason: reasonOf(error) }) as const
          )
        );
      }
      return Promise.all(
        places.map(async ({ file, line }): Promise<LineStatus> => {
          const status = await files.get(file)!;
          if (status.state !== 'compiled') return { state: status.state };
          const branch = branchAt(status.branches, line);
          return branch ? { state: branch.state, condition: branch.condition } : { state: 'compiled' };
        })
      );
    },

    /** A macro's value at the end of a compiled file: the one asked about, else the first that defines it. */
    async macro(name: string, file?: string): Promise<MacroStatus | null> {
      const question = ask();
      const looked = file ? await lookThrough(file, question) : null;
      const queue = looked ? looked.found.map(({ unit }) => unit) : await definers(await units(), name);
      let complete = !looked?.error;
      let last: string | null = null;
      for (let start = 0; start < queue.length; start += PARALLEL) {
        const some = queue.slice(start, start + PARALLEL);
        // oxlint-disable-next-line no-await-in-loop -- a few at a time, stopping at one that defines it
        const looks = await Promise.all(
          some.map((unit) => within(preprocess(unit, question.stats), question).catch((): null => null))
        );
        if (looks.includes(null)) complete = false;
        last = some.findLast((_, index) => looks[index])?.file ?? last;
        const at = looks.findIndex((result) => result?.macros.has(name));
        if (at < 0) {
          if (now() >= question.deadline) break;
          continue;
        }
        const [unit, result] = [some[at], looks[at]!];
        if (!file) definedIn.set(name, unitKey(unit));
        const definition = result.macros.get(name)!;
        const uses = new Map<string, MacroDefinition>();
        const follow = (value: string, depth: number) => {
          for (const [word] of value.matchAll(/[A-Za-z_]\w*/g)) {
            const used = result.macros.get(word);
            if (!used || word === name || uses.has(word)) continue;
            uses.set(word, used);
            if (depth < MACRO_DEPTH) follow(used.value, depth + 1);
          }
        };
        follow(definition.value, 1);
        return {
          name,
          unit: unit.file,
          definition,
          uses: [...uses].map(([word, used]) => ({ name: word, definition: used })),
          complete: true,
        };
      }
      return last ? { name, unit: last, definition: null, uses: [], complete } : null;
    },
  };
}

export type CompiledCode = ReturnType<typeof createCompiledCode>;
