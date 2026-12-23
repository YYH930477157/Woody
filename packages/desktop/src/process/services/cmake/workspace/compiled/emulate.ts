/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * What the preprocessor of a Keil or IAR project keeps, worked out from the project's own settings:
 * those tools leave no compile commands behind, and their compilers may not be installed here. Only
 * directives are followed (`#if`, `#define`, `#include`), which is all it takes to tell which lines
 * are compiled. Where a header is missing or the compiler itself would have to be asked, the branch
 * is marked as not sure instead of guessed.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { DIRECTIVE, logicalLines, stripComments } from './conditions';
import { WHOLE_FILE, type CompileUnit, type MacroDefinition, type UnitResult } from './preprocess';

type Macro = MacroDefinition & { params: string[] | null; body: string };
type Value = { value: bigint; sure: boolean };
type SourceLine = { n: number; word: string; rest: string };

const ZERO = BigInt(0);
const ONE = BigInt(1);
const BITS = BigInt(64);
const INCLUDE_DEPTH = 100;
/** The body of a macro that is defined, but whose value cannot be told: nobody can be sure of this name. */
const UNKNOWN_VALUE = '__unknown_value__';
const SOURCE_MAX_BYTES = 16 * 1024 * 1024;

const ARM = { __arm__: '1', __STDC__: '1', __STDC_VERSION__: '199901L' };
/** What each compiler defines by itself, as far as sources ask for it. */
const PREDEFINED: Record<string, Record<string, string>> = {
  'keil-armcc': { ...ARM, __CC_ARM: '1', __ARMCC_VERSION: '5060750', __arm: '1' },
  'keil-armclang': { ...ARM, __ARMCC_VERSION: '6160001', __clang__: '1', __GNUC__: '4' },
  'keil-c51': { __C51__: '960', __STDC__: '1' },
  'keil-c251': { __C251__: '560', __STDC__: '1' },
  iar: { __IAR_SYSTEMS_ICC__: '9', __STDC__: '1', __STDC_VERSION__: '199901L' },
};
const IAR_TARGETS: Record<string, string> = {
  ICCARM: '__ICCARM__',
  ICC430: '__ICC430__',
  ICCAVR: '__ICCAVR__',
  ICCRL78: '__ICCRL78__',
  ICCRX: '__ICCRX__',
  ICCSTM8: '__ICCSTM8__',
  ICC8051: '__ICC8051__',
};
/** Compilers sources tell apart: when it is none of those in use, the name is surely not defined. */
const OTHER_COMPILERS =
  /^(?:__GNUC\w*|__CC_ARM|__ARMCC_VERSION|__clang\w*|__ICC\w+__|__IAR_SYSTEMS\w*|__TI_\w+|__TASKING__|__CSMC__|__C51__|__C251__|__CX51__|__ghs__|__CWCC__|__MWERKS__|__cplusplus|__MINGW\w*|__CYGWIN\w*|__linux\w*|__unix\w*|__APPLE__|__x86_64__|__i386\w*|__DOXYGEN__|__LINT__|__lint)$/;
/** Names of processors that a compiler for ARM never defines; sources that run on many ask for them. */
const OTHER_PROCESSORS =
  /^__(?:IAR_(?:V850|78K)|78K|AVR|MSP430|RX|RL78|H8|SH\d|V850|M32C|R8C|mips|riscv|ppc|powerpc|xtensa|microblaze|nios|tricore|C166|PIC\d|dsPIC|HC1|HCS12|18|m68k|mcf|coldfire|x86|i.86|amd64)/i;
/** What a compiler may define by itself, depending on the processor and options; the rest it surely does not. */
const MAY_DEFINE = {
  armcc:
    /^(?:__(?:TARGET_|APCS_|OPTIMI[SZ]E|SOFTFP__|thumb|arm|ARM|STDC|STRICT_ANSI|BIG_ENDIAN|CHAR_UNSIGNED|FEATURE_|FP_|sizeof_|EXCEPTIONS|RTTI|UID|MULTIFILE|MODULE__|EDG__|ARRAY_|PLACEMENT|WCHAR|CLK_TCK|USING_)|_BOOL|_WCHAR_T|_PLACEMENT)/,
  c51: /^__(?:MODEL__|STDC|DATE2__|INTR4__|MODSRC__|FLOAT64__)/,
  other: /^(?:__\w+__$|__(?:ARM|clang|GNUC|thumb|llvm))/,
};
/** Headers that come with a compiler or its device packs: they switch nothing of the product. */
const TOOL_HEADER =
  /^(?:(?:assert|complex|ctype|errno|fenv|float|inttypes|iso646|limits|locale|math|setjmp|signal|stdalign|stdarg|stdatomic|stdbool|stddef|stdint|stdio|stdlib|stdnoreturn|string|tgmath|threads|time|uchar|wchar|wctype|intrins|intrinsics|absacc|rt_\w+|arm_\w+|core_\w+|cmsis_\w+|cmsis_compiler|mpu_\w+|RTE_Components|DLib_\w+|yvals|sys\/\w+)\.h|\w+)$/i;

const TOKEN =
  /\s*(?:(0[xX][\da-fA-F]+|0[bB][01]+|\d+)[uUlL]*(?![\w.])|([A-Za-z_]\w*)|('(?:[^'\\]|\\.)+')|(<<|>>|<=|>=|==|!=|&&|\|\||##|[-+*/%~!<>&|^?:(),#])|(\S))/y;

function tokensOf(text: string): string[] {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(text); match; match = TOKEN.exec(text)) {
    tokens.push(match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5]);
  }
  return tokens;
}

const isName = (token: string | undefined): token is string => token !== undefined && /^[A-Za-z_]/.test(token);

/** Reads the arguments of a call whose `(` is at `at`; null when it is not closed. */
function argumentsAt(tokens: string[], at: number): { args: string[][]; end: number } | null {
  const args: string[][] = [[]];
  let depth = 0;
  for (let index = at; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === '(' && depth++ === 0) continue;
    if (token === ')' && --depth === 0) return { args, end: index };
    if (token === ',' && depth === 1) args.push([]);
    else args.at(-1)!.push(token);
  }
  return null;
}

/** Pastes `a ## b` in the body of a macro. */
function pasted(tokens: string[]): string[] {
  const out: string[] = [];
  for (let index = 0; index < tokens.length; index++) {
    if (tokens[index] === '##' && out.length && index + 1 < tokens.length) out.push(out.pop()! + tokens[++index]);
    else out.push(tokens[index]);
  }
  return out;
}

const BINARY: Record<string, [level: number, apply: (a: bigint, b: bigint) => bigint]> = {
  '|': [3, (a, b) => a | b],
  '^': [4, (a, b) => a ^ b],
  '&': [5, (a, b) => a & b],
  '==': [6, (a, b) => BigInt(a === b)],
  '!=': [6, (a, b) => BigInt(a !== b)],
  '<': [7, (a, b) => BigInt(a < b)],
  '>': [7, (a, b) => BigInt(a > b)],
  '<=': [7, (a, b) => BigInt(a <= b)],
  '>=': [7, (a, b) => BigInt(a >= b)],
  '<<': [8, (a, b) => (b >= ZERO && b < BITS ? a << b : ZERO)],
  '>>': [8, (a, b) => (b >= ZERO ? a >> b : ZERO)],
  '+': [9, (a, b) => a + b],
  '-': [9, (a, b) => a - b],
  '*': [10, (a, b) => a * b],
  '/': [10, (a, b) => (b === ZERO ? ZERO : a / b)],
  '%': [10, (a, b) => (b === ZERO ? ZERO : a % b)],
};

/** The value of an `#if` expression; `isSure` tells whether a name nobody defined is surely undefined. */
export function evaluate(
  expression: string,
  macros: ReadonlyMap<string, Pick<Macro, 'params' | 'body'>>,
  isSure: (name: string) => boolean
): Value {
  let doubts = false;
  /** Undefined names with a doubt become this token, so that `||` and `&&` can still settle the result. */
  const DOUBT = '?0';
  const absent = (name: string): string => (isSure(name) ? '0' : DOUBT);
  const expand = (tokens: string[], active: ReadonlySet<string>): string[] => {
    const out: string[] = [];
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      if (token === 'defined') {
        const name = tokens[index + 1] === '(' ? tokens[index + 2] : tokens[index + 1];
        index += tokens[index + 1] === '(' ? 3 : 1;
        out.push(macros.has(name) ? '1' : absent(name));
        continue;
      }
      const macro = isName(token) && !active.has(token) ? macros.get(token) : undefined;
      if (!macro) {
        out.push(token);
        continue;
      }
      const within = new Set([...active, token]);
      const body = tokensOf(macro.body);
      if (!macro.params) {
        out.push(...expand(pasted(body), within));
        continue;
      }
      const call = tokens[index + 1] === '(' ? argumentsAt(tokens, index + 1) : null;
      if (!call) {
        out.push(token);
        continue;
      }
      index = call.end;
      const filled = body.flatMap((part, at) => {
        const place = macro.params!.indexOf(part);
        if (place < 0) return [part];
        const raw = call.args[place] ?? [];
        return body[at - 1] === '##' || body[at + 1] === '##' ? raw : expand(raw, active);
      });
      out.push(...expand(pasted(filled), within));
    }
    return out;
  };

  const tokens = expand(tokensOf(expression), new Set());
  let at = 0;
  const unary = (): Value => {
    const token = tokens[at++];
    if (token === '(') {
      const inner = choice();
      if (tokens[at++] !== ')') doubts = true;
      return inner;
    }
    if (token === '!') {
      const { value, sure } = unary();
      return { value: BigInt(value === ZERO), sure };
    }
    if (token === '-' || token === '+' || token === '~') {
      const { value, sure } = unary();
      return { value: token === '-' ? -value : token === '~' ? ~value : value, sure };
    }
    if (token === DOUBT) return { value: ZERO, sure: false };
    if (/^\d/.test(token ?? '')) {
      return { value: BigInt(/^0[0-7]+$/.test(token) ? `0o${token.slice(1)}` : token), sure: true };
    }
    if (token?.startsWith("'")) {
      const text = token.slice(1, -1);
      return { value: BigInt(text.length === 1 ? text.charCodeAt(0) : 0), sure: text.length === 1 };
    }
    if (isName(token)) {
      if (token === 'true') return { value: ONE, sure: true };
      const call = tokens[at] === '(' ? argumentsAt(tokens, at) : null;
      if (call) at = call.end + 1;
      return { value: ZERO, sure: !call && absent(token) !== DOUBT };
    }
    doubts = true;
    return { value: ZERO, sure: false };
  };
  const binary = (lowest: number): Value => {
    let left = unary();
    for (;;) {
      const operator = BINARY[tokens[at] ?? ''];
      if (!operator || operator[0] < lowest) return left;
      at++;
      const right = binary(operator[0] + 1);
      left = { value: operator[1](left.value, right.value), sure: left.sure && right.sure };
    }
  };
  const both = (): Value => {
    let left = binary(3);
    while (tokens[at] === '&&') {
      at++;
      const right = binary(3);
      const no = (part: Value) => part.sure && part.value === ZERO;
      left = {
        value: BigInt(left.value !== ZERO && right.value !== ZERO),
        sure: no(left) || no(right) || (left.sure && right.sure),
      };
    }
    return left;
  };
  const either = (): Value => {
    let left = both();
    while (tokens[at] === '||') {
      at++;
      const right = both();
      const yes = (part: Value) => part.sure && part.value !== ZERO;
      left = {
        value: BigInt(left.value !== ZERO || right.value !== ZERO),
        sure: yes(left) || yes(right) || (left.sure && right.sure),
      };
    }
    return left;
  };
  function choice(): Value {
    const test = either();
    if (tokens[at] !== '?') return test;
    at++;
    const yes = choice();
    if (tokens[at++] !== ':') doubts = true;
    const no = choice();
    const chosen = test.value !== ZERO ? yes : no;
    return { value: chosen.value, sure: test.sure && chosen.sure };
  }
  const result = choice();
  return { value: result.value, sure: result.sure && !doubts && at === tokens.length && tokens.length > 0 };
}

/** `NAME=value` as on a command line; a name alone is 1. */
function definitionOf(argument: string): [name: string, value: string] {
  const at = argument.indexOf('=');
  return at < 0 ? [argument, '1'] : [argument.slice(0, at), argument.slice(at + 1)];
}

export type Emulator = (unit: CompileUnit) => Promise<UnitResult>;

/** Files are read once and again when they changed; folders are listed once per unit. */
export function createEmulator(): Emulator {
  const sources = new Map<string, { stamp: number; lines: SourceLine[] }>();
  const nameOf = (name: string): string => (process.platform === 'win32' ? name.toLowerCase() : name);

  const linesOf = async (file: string): Promise<SourceLine[] | null> => {
    const stat = await fs.stat(file).catch((): null => null);
    if (!stat?.isFile() || stat.size > SOURCE_MAX_BYTES) return null;
    const known = sources.get(file);
    if (known?.stamp === stat.mtimeMs) return known.lines;
    // Directives are ASCII in every encoding the sources use.
    const text = stripComments(await fs.readFile(file, 'latin1'));
    const lines = logicalLines(text).flatMap(({ n, text: line }): SourceLine[] => {
      if (!line.trim()) return [];
      const [, word = '', rest = ''] = DIRECTIVE.exec(line) ?? [];
      return [{ n, word, rest: rest.trim() }];
    });
    sources.set(file, { stamp: stat.mtimeMs, lines });
    return lines;
  };

  return async (unit) => {
    const result: UnitResult = { kept: new Map(), macros: new Map(), unsure: new Map() };
    const macros = result.macros as Map<string, Macro>;
    const folders = new Map<string, Promise<Set<string>>>();
    const once = new Set<string>();
    let missing = false;
    /** Defined or not, or with another value, depending on an `#if` that cannot be told. */
    const uncertain = new Set<string>();
    /** Headers read under such an `#if`: once is enough, as all they define is uncertain. */
    const doubted = new Set<string>();

    const listing = (folder: string): Promise<Set<string>> => {
      const known = folders.get(folder);
      if (known) return known;
      const names = fs.readdir(folder).then(
        (found) => new Set(found.map(nameOf)),
        () => new Set<string>()
      );
      folders.set(folder, names);
      return names;
    };
    const find = async (name: string, places: readonly string[]): Promise<string | null> => {
      for (const place of places) {
        const file = path.resolve(place, name);
        // oxlint-disable-next-line no-await-in-loop -- the first folder that has it wins
        if ((await listing(path.dirname(file))).has(nameOf(path.basename(file)))) return file;
      }
      return null;
    };

    const define = (name: string, params: string[] | null, body: string, file: string | null, line: number): void => {
      const value = `${params ? `(${params.join(',')}) ` : ''}${body}`;
      macros.set(name, { value, file, line, params, body });
      uncertain.delete(name);
    };
    const predefined = {
      ...PREDEFINED[unit.compiler.startsWith('ICC') ? 'iar' : unit.compiler],
      ...(IAR_TARGETS[unit.compiler] ? { [IAR_TARGETS[unit.compiler]]: '1' } : {}),
    };
    for (const [name, value] of Object.entries(predefined)) define(name, null, value, null, 0);
    if (unit.compiler === 'keil-armclang') {
      // Only the compiler knows the answers.
      for (const asked of ['attribute', 'builtin', 'extension', 'feature', 'include'])
        define(`__has_${asked}`, ['x'], UNKNOWN_VALUE, null, 0);
    }

    // It is defined for C++; its value depends on the language version.
    if (/\.(?:cc|cpp|cxx)$/i.test(unit.file)) define('__cplusplus', null, UNKNOWN_VALUE, null, 0);
    const isGnu = unit.compiler === 'keil-armclang' || unit.args.includes('--gnu');
    const mayDefine =
      unit.compiler === 'keil-armcc' && !isGnu
        ? MAY_DEFINE.armcc
        : unit.compiler.startsWith('keil-c')
          ? MAY_DEFINE.c51
          : MAY_DEFINE.other;
    const isForArm = /^(?:keil-arm|ICCARM$)/.test(unit.compiler);
    /** Whether the compiler surely does not define a name by itself. */
    const isForeign = (name: string): boolean =>
      (OTHER_COMPILERS.test(name) && !(isGnu && /^__(?:GNUC|clang)/.test(name))) ||
      (isForArm && OTHER_PROCESSORS.test(name));

    const isUndefined = (name: string): boolean =>
      name !== UNKNOWN_VALUE && !uncertain.has(name) && (isForeign(name) || (!mayDefine.test(name) && !missing));
    result.isUndefined = isUndefined;

    const quoted: string[] = [];
    const includes: string[] = [];
    const first: string[] = [];
    for (let index = 0; index < unit.args.length; index++) {
      const [, option, joined] = /^(-[DUI?]|-isystem|-iquote|-include|-imacros)(.*)$/.exec(unit.args[index]) ?? [];
      if (!option) continue;
      const value = joined || (unit.args[++index] ?? '');
      if (option === '-D') {
        const [name, body] = definitionOf(value);
        const call = /^(\w+)\(([^)]*)\)$/.exec(name);
        define(call?.[1] ?? name, call ? call[2].split(',').map((part) => part.trim()) : null, body, null, 0);
      } else if (option === '-U') macros.delete(value);
      else if (option === '-?') uncertain.add(value);
      else if (option === '-iquote') quoted.push(path.resolve(unit.directory, value));
      else if (option === '-I' || option === '-isystem') includes.push(path.resolve(unit.directory, value));
      else first.push(value);
    }

    /** `doubt`: nobody can tell whether this file is included here. */
    const visit = async (file: string, trail: readonly string[], doubt: boolean): Promise<void> => {
      if (once.has(nameOf(file)) || trail.length > INCLUDE_DEPTH || (doubt && doubted.has(nameOf(file)))) return;
      const lines = await linesOf(file);
      if (!lines) return;
      if (doubt) doubted.add(nameOf(file));
      const isKnown = result.kept.has(file);
      const kept = result.kept.get(file) ?? new Set<number>();
      result.kept.set(file, kept);
      const unsure = result.unsure!.get(file) ?? new Set<number>();
      result.unsure!.set(file, unsure);
      if (!doubt) unsure.delete(WHOLE_FILE);
      else if (!isKnown) unsure.add(WHOLE_FILE);
      /**
       * `on`: these lines may be compiled; `doubt`: nobody can tell whether they are; `taken`:
       * whether a branch of the group was; `lacks`: the name it asks to be undefined.
       */
      const groups: { on: boolean; doubt: boolean; taken: 'no' | 'maybe' | 'yes'; outer: boolean; lacks: string }[] =
        [];
      const active = () => groups.at(-1)?.on ?? true;
      const isOpen = () => doubt || groups.some((entry) => entry.doubt);
      /** Notes about the branch that begins here that it is compiled, or may be. */
      const mark = (n: number) => {
        if (active()) (isOpen() ? unsure : kept).add(n);
      };
      for (const [index, { n, word, rest }] of lines.entries()) {
        const test = (expression: string, guard: string | null = null): Value =>
          evaluate(expression, macros, (name) => name === guard || isUndefined(name));
        if (word === 'if' || word === 'ifdef' || word === 'ifndef') {
          const outer = active();
          const [name] = /^\w+/.exec(rest) ?? [''];
          // The guard of a header asks for a name that only the header itself defines.
          const next = lines[index + 1];
          const [, own = '', body] = (next?.word === 'define' && /^(\w+)(.*)$/.exec(next.rest)) || [];
          const guard = index === 0 || (own === name && !body && /^_|_H/i.test(own)) ? own : null;
          const known = !outer
            ? { value: ZERO, sure: true }
            : word === 'if'
              ? test(rest, guard)
              : test(`${word === 'ifndef' ? '!' : ''}defined(${name})`, guard);
          const on = outer && !(known.sure && known.value === ZERO);
          const taken = !on ? 'no' : known.sure ? 'yes' : 'maybe';
          const lacks = word === 'ifndef' ? name : (/^!\s*defined\s*\(?\s*(\w+)\s*\)?$/.exec(rest)?.[1] ?? '');
          groups.push({ on, doubt: on && !known.sure, taken, outer, lacks });
          mark(n);
          continue;
        }
        const group = groups.at(-1);
        if ((word === 'elif' || word === 'else') && group) {
          const isLeft = group.outer && group.taken !== 'yes';
          const known = !isLeft
            ? { value: ZERO, sure: true }
            : word === 'elif'
              ? test(rest)
              : { value: ONE, sure: true };
          group.on = isLeft && !(known.sure && known.value === ZERO);
          group.doubt = group.on && (!known.sure || group.taken === 'maybe');
          group.lacks = '';
          // Either this one or one before it: what follows is surely not compiled.
          if (group.on) group.taken = known.sure ? 'yes' : 'maybe';
          mark(n);
          continue;
        }
        if (word === 'endif') {
          groups.pop();
          continue;
        }
        if (!active()) continue;
        const isMaybe = isOpen();
        if (!isMaybe) kept.add(n);
        if (word === 'define') {
          const [, name, params, body] = /^(\w+)(?:\(([^)]*)\))?\s*(.*)$/.exec(rest) ?? [];
          if (!name) continue;
          const names = params === undefined ? null : params.split(',').map((part) => part.trim());
          const text = body.replace(/\s+/g, ' ').trim();
          const known = macros.get(name);
          if (!isMaybe) define(name, names, text, file, n);
          else if (known?.body !== text || known.params?.join() !== names?.join()) {
            macros.delete(name);
            uncertain.add(name);
            // `#ifndef NAME`, `#define NAME 1`: it is defined either way, only the value is not known.
            if (!doubt && groups.at(-1)?.lacks === name && groups.filter((entry) => entry.doubt).length === 1)
              define(name, null, UNKNOWN_VALUE, file, n);
          }
        } else if (word === 'undef') {
          const isDefined = macros.delete(rest.trim());
          if (!isMaybe) uncertain.delete(rest.trim());
          else if (isDefined) uncertain.add(rest.trim());
        } else if (word === 'pragma' && /^once\b/.test(rest)) {
          if (!isMaybe) once.add(nameOf(file));
        } else if (word === 'include' || word === 'include_next') {
          const spelled = /^["<]/.test(rest) ? rest : (macros.get(rest.trim())?.body ?? '');
          const [, open, name] = /^(["<])([^">]+)[">]/.exec(spelled) ?? [];
          if (!name) {
            missing = true;
            continue;
          }
          const beside = open === '"' ? [path.dirname(file), ...trail.map((above) => path.dirname(above))] : [];
          // oxlint-disable-next-line no-await-in-loop -- directives take effect in their order
          const found = await find(name, [...beside, ...(open === '"' ? quoted : []), ...includes]);
          // oxlint-disable-next-line no-await-in-loop -- as above
          if (found) await visit(found, [file, ...trail], isMaybe);
          else if (open === '"' && !TOOL_HEADER.test(name)) missing = true;
        }
      }
    };

    for (const name of first) {
      // oxlint-disable-next-line no-await-in-loop -- in the order they are given
      const found = await find(name, [unit.directory, ...quoted, ...includes]);
      // oxlint-disable-next-line no-await-in-loop -- as above
      if (found) await visit(found, [], false);
      else missing = true;
    }
    if (!(await linesOf(unit.file))) throw new Error('compiled.sourceMissing');
    await visit(unit.file, [], false);
    for (const [name, { body }] of macros) if (body === UNKNOWN_VALUE && macros.delete(name)) uncertain.add(name);
    return result;
  };
}
