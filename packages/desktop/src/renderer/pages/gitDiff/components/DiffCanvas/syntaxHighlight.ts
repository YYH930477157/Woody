/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type SyntaxTokenKind = 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'type' | 'function' | 'operator';

export type SyntaxToken = {
  text: string;
  kind: SyntaxTokenKind;
};

export type SupportedSyntaxLang =
  | 'ts'
  | 'rust'
  | 'python'
  | 'c'
  | 'jvm'
  | 'go'
  | 'swift'
  | 'json'
  | 'yaml'
  | 'markdown'
  | 'markup'
  | 'css'
  | 'shell'
  | 'plain';

const EXT_TO_LANG: Record<string, SupportedSyntaxLang> = {
  ts: 'ts',
  tsx: 'ts',
  js: 'ts',
  jsx: 'ts',
  mjs: 'ts',
  cjs: 'ts',
  rs: 'rust',
  py: 'python',
  pyi: 'python',
  c: 'c',
  h: 'c',
  cc: 'c',
  cpp: 'c',
  cxx: 'c',
  hpp: 'c',
  cs: 'c',
  java: 'jvm',
  kt: 'jvm',
  kts: 'jvm',
  groovy: 'jvm',
  dart: 'jvm',
  go: 'go',
  swift: 'swift',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'yaml',
  md: 'markdown',
  mdx: 'markdown',
  html: 'markup',
  htm: 'markup',
  xml: 'markup',
  svg: 'markup',
  vue: 'markup',
  css: 'css',
  scss: 'css',
  less: 'css',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  ps1: 'shell',
  bat: 'shell',
  cmd: 'shell',
};

const KEYWORDS: Record<
  Exclude<SupportedSyntaxLang, 'plain' | 'json' | 'yaml' | 'markdown' | 'markup' | 'css'>,
  ReadonlySet<string>
> = {
  ts: new Set([
    'as',
    'async',
    'await',
    'break',
    'case',
    'catch',
    'class',
    'const',
    'continue',
    'debugger',
    'default',
    'delete',
    'do',
    'else',
    'enum',
    'export',
    'extends',
    'false',
    'finally',
    'for',
    'from',
    'function',
    'get',
    'if',
    'implements',
    'import',
    'in',
    'instanceof',
    'interface',
    'keyof',
    'let',
    'new',
    'null',
    'of',
    'private',
    'protected',
    'public',
    'readonly',
    'return',
    'satisfies',
    'set',
    'static',
    'super',
    'switch',
    'this',
    'throw',
    'true',
    'try',
    'type',
    'typeof',
    'undefined',
    'var',
    'void',
    'while',
    'yield',
  ]),
  rust: new Set([
    'as',
    'async',
    'await',
    'break',
    'const',
    'continue',
    'crate',
    'dyn',
    'else',
    'enum',
    'extern',
    'false',
    'fn',
    'for',
    'if',
    'impl',
    'in',
    'let',
    'loop',
    'match',
    'mod',
    'move',
    'mut',
    'pub',
    'ref',
    'return',
    'self',
    'Self',
    'static',
    'struct',
    'super',
    'trait',
    'true',
    'type',
    'unsafe',
    'use',
    'where',
    'while',
  ]),
  python: new Set([
    'and',
    'as',
    'assert',
    'async',
    'await',
    'break',
    'class',
    'continue',
    'def',
    'del',
    'elif',
    'else',
    'except',
    'False',
    'finally',
    'for',
    'from',
    'global',
    'if',
    'import',
    'in',
    'is',
    'lambda',
    'None',
    'nonlocal',
    'not',
    'or',
    'pass',
    'raise',
    'return',
    'self',
    'True',
    'try',
    'while',
    'with',
    'yield',
  ]),
  c: new Set([
    'auto',
    'bool',
    'break',
    'case',
    'catch',
    'char',
    'class',
    'const',
    'constexpr',
    'continue',
    'default',
    'delete',
    'do',
    'double',
    'else',
    'enum',
    'explicit',
    'extern',
    'false',
    'float',
    'for',
    'goto',
    'if',
    'inline',
    'int',
    'long',
    'namespace',
    'new',
    'noexcept',
    'nullptr',
    'NULL',
    'operator',
    'override',
    'private',
    'protected',
    'public',
    'register',
    'return',
    'short',
    'signed',
    'sizeof',
    'static',
    'struct',
    'switch',
    'template',
    'this',
    'throw',
    'true',
    'try',
    'typedef',
    'typename',
    'union',
    'unsigned',
    'using',
    'virtual',
    'void',
    'volatile',
    'while',
  ]),
  jvm: new Set([
    'abstract',
    'as',
    'boolean',
    'break',
    'by',
    'byte',
    'case',
    'catch',
    'char',
    'class',
    'companion',
    'const',
    'continue',
    'data',
    'default',
    'do',
    'double',
    'else',
    'enum',
    'extends',
    'false',
    'final',
    'finally',
    'float',
    'for',
    'fun',
    'if',
    'implements',
    'import',
    'in',
    'init',
    'instanceof',
    'int',
    'interface',
    'internal',
    'is',
    'lateinit',
    'long',
    'new',
    'null',
    'object',
    'open',
    'override',
    'package',
    'private',
    'protected',
    'public',
    'return',
    'sealed',
    'short',
    'static',
    'super',
    'suspend',
    'switch',
    'this',
    'throw',
    'throws',
    'true',
    'try',
    'val',
    'var',
    'void',
    'when',
    'while',
  ]),
  go: new Set([
    'break',
    'case',
    'chan',
    'const',
    'continue',
    'default',
    'defer',
    'else',
    'fallthrough',
    'false',
    'for',
    'func',
    'go',
    'goto',
    'if',
    'import',
    'interface',
    'map',
    'nil',
    'package',
    'range',
    'return',
    'select',
    'struct',
    'switch',
    'true',
    'type',
    'var',
  ]),
  swift: new Set([
    'actor',
    'as',
    'async',
    'await',
    'break',
    'case',
    'catch',
    'class',
    'continue',
    'default',
    'defer',
    'do',
    'else',
    'enum',
    'extension',
    'fallthrough',
    'false',
    'fileprivate',
    'for',
    'func',
    'guard',
    'if',
    'import',
    'in',
    'init',
    'inout',
    'internal',
    'is',
    'let',
    'nil',
    'open',
    'operator',
    'override',
    'private',
    'protocol',
    'public',
    'repeat',
    'return',
    'self',
    'Self',
    'some',
    'static',
    'struct',
    'super',
    'switch',
    'throw',
    'throws',
    'true',
    'try',
    'typealias',
    'var',
    'where',
    'while',
  ]),
  shell: new Set([
    'case',
    'do',
    'done',
    'elif',
    'else',
    'esac',
    'export',
    'fi',
    'for',
    'function',
    'if',
    'in',
    'local',
    'return',
    'set',
    'then',
    'unset',
    'while',
    'param',
    'foreach',
  ]),
};

export function detectSyntaxLanguage(filePath?: string): SupportedSyntaxLang {
  if (!filePath) return 'plain';
  const normalized = filePath.replaceAll('\\', '/');
  const base = normalized.split('/').pop() ?? '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx < 0) {
    if (base === 'Dockerfile' || base === 'Makefile' || base === 'justfile') return 'shell';
    return 'plain';
  }
  const ext = base.slice(dotIdx + 1).toLowerCase();
  return EXT_TO_LANG[ext] ?? 'plain';
}

const CACHE_LIMIT = 4000;
const tokenCache = new Map<string, SyntaxToken[]>();

function pushToken(out: SyntaxToken[], text: string, kind: SyntaxTokenKind): void {
  if (!text) return;
  const prev = out.at(-1);
  if (prev && prev.kind === kind) {
    prev.text += text;
  } else {
    out.push({ text, kind });
  }
}

/**
 * Lightweight deterministic single-line lexical tokenizer for diff rows.
 * Fast enough (<0.2 ms per viewport) to run synchronously without WebWorker flicker.
 */
export function tokenizeSyntaxLine(line: string, lang: SupportedSyntaxLang): SyntaxToken[] {
  if (!line || lang === 'plain' || line.length > 1000) {
    return line ? [{ text: line, kind: 'plain' }] : [];
  }

  const cacheKey = `${lang}:${line}`;
  const cached = tokenCache.get(cacheKey);
  if (cached) return cached;

  const out: SyntaxToken[] = [];

  if (lang === 'markdown') {
    if (/^\s*#{1,6}\s/.test(line)) {
      out.push({ text: line, kind: 'keyword' });
    } else if (/^\s*```/.test(line)) {
      out.push({ text: line, kind: 'comment' });
    } else {
      out.push({ text: line, kind: 'plain' });
    }
  } else if (lang === 'json' || lang === 'yaml') {
    const hashComment = lang === 'yaml' ? line.indexOf('#') : -1;
    const activePart = hashComment >= 0 ? line.slice(0, hashComment) : line;
    const tokenRe = /("(?:\\.|[^"\\])*")(\s*:)?|('(?:\\.|[^'\\])*')|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?\b)/g;
    let cursor = 0;
    let m: RegExpExecArray | null = null;
    while ((m = tokenRe.exec(activePart)) !== null) {
      if (m.index > cursor) pushToken(out, activePart.slice(cursor, m.index), 'plain');
      if (m[1]) {
        pushToken(out, m[1], m[2] ? 'type' : 'string');
        if (m[2]) pushToken(out, m[2], 'operator');
      } else if (m[3]) {
        pushToken(out, m[3], 'string');
      } else if (m[4]) {
        pushToken(out, m[4], 'keyword');
      } else if (m[5]) {
        pushToken(out, m[5], 'number');
      }
      cursor = tokenRe.lastIndex;
    }
    if (cursor < activePart.length) pushToken(out, activePart.slice(cursor), 'plain');
    if (hashComment >= 0) pushToken(out, line.slice(hashComment), 'comment');
  } else if (lang === 'markup' || lang === 'css') {
    const re = /(<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(<\/?[A-Za-z0-9_:-]+|\/?>)/g;
    let cursor = 0;
    let m: RegExpExecArray | null = null;
    while ((m = re.exec(line)) !== null) {
      if (m.index > cursor) pushToken(out, line.slice(cursor, m.index), 'plain');
      if (m[1]) pushToken(out, m[1], 'comment');
      else if (m[2]) pushToken(out, m[2], 'string');
      else if (m[3]) pushToken(out, m[3], 'keyword');
      cursor = re.lastIndex;
    }
    if (cursor < line.length) pushToken(out, line.slice(cursor), 'plain');
  } else {
    const kwSet = KEYWORDS[lang];
    const usesHashComment = lang === 'python' || lang === 'shell';
    if (lang === 'c' && /^\s*#\s*\w+/.test(line)) {
      out.push({ text: line, kind: 'keyword' });
    } else {
      let i = 0;
      const n = line.length;
      while (i < n) {
        const ch = line[i];
        const next = line[i + 1];

        // Line comments
        if ((!usesHashComment && ch === '/' && next === '/') || (usesHashComment && ch === '#')) {
          pushToken(out, line.slice(i), 'comment');
          break;
        }
        if (!usesHashComment && ch === '/' && next === '*') {
          const end = line.indexOf('*/', i + 2);
          if (end < 0) {
            pushToken(out, line.slice(i), 'comment');
            break;
          }
          pushToken(out, line.slice(i, end + 2), 'comment');
          i = end + 2;
          continue;
        }

        // Strings
        if (ch === '"' || ch === "'" || (lang === 'ts' && ch === '`')) {
          let j = i + 1;
          while (j < n) {
            if (line[j] === '\\') {
              j += 2;
              continue;
            }
            if (line[j] === ch) {
              j++;
              break;
            }
            j++;
          }
          pushToken(out, line.slice(i, j), 'string');
          i = j;
          continue;
        }

        // Numbers
        if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
          let j = i + 1;
          while (j < n && /[0-9a-fA-FxXoObB_.]/.test(line[j])) j++;
          pushToken(out, line.slice(i, j), 'number');
          i = j;
          continue;
        }

        // Identifiers / keywords / types / function calls
        if (/[A-Za-z_$@]/.test(ch)) {
          let j = i + 1;
          while (j < n && /[A-Za-z0-9_$]/.test(line[j])) j++;
          const word = line.slice(i, j);
          if (ch === '@' || kwSet.has(word)) {
            pushToken(out, word, 'keyword');
          } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) {
            pushToken(out, word, 'type');
          } else if (line[j] === '(') {
            pushToken(out, word, 'function');
          } else {
            pushToken(out, word, 'plain');
          }
          i = j;
          continue;
        }

        pushToken(out, ch, 'plain');
        i++;
      }
    }
  }

  if (tokenCache.size >= CACHE_LIMIT) {
    tokenCache.clear();
  }
  tokenCache.set(cacheKey, out);
  return out;
}
