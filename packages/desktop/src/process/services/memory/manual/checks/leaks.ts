/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What must not reach a reader of the manual: the code behind the product, where it is, and keys. */

import path from 'node:path';
import { MASK, maskSecrets } from '../../docLibrary/excel/secrets';
import type { Evidence, ManualRun } from '../types';

/** With a name of two letters or a folder: "a.c." is a kind of voltage. */
const CODE_FILE =
  /(?:[\w./\\-]*\w{2}|[\w.-]+[\\/][\w./\\-]*\w)\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|inc|inl|s|asm|ld|icf|sct|cmake)\b(?::\d+)?/gi;
/** Units written with a point, such as kW.h. */
const UNIT = /^[kM]?(?:W|var|VA)\.h$/i;
const CONSTANT = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;
const IDENTIFIER = /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g;
/** Joined with _, each part a word: not a symbol such as I_max. */
const JOINED = /\b[A-Za-z][A-Za-z0-9]+(?:_[A-Za-z0-9]{2,})+\b/g;
/** Written together with a capital inside, such as DispNextItem; units such as kWh are shorter. */
const CAMEL = /\b[A-Za-z][A-Za-z0-9]*[a-z0-9][A-Z][A-Za-z0-9]*\b/g;
const CAMEL_LEAST = 6;

const RANGE = String.raw`\s*\d+(?:\s*(?:[-–—~～、,，至到]|to|and)\s*\d+)*\s*`;
/** Places in the code, code itself, and sentences about it. */
const PHRASES = [
  // A display has a first and a second line, but not a hundredth one.
  /第\s*\d{2,}(?:\s*[-–—~～、至到]\s*\d+)*\s*行/g,
  new RegExp(String.raw`(?:代码|程序|文件)[的中里]?\s*第${RANGE}行`, 'g'),
  /代码行号?|行号\s*[:：为]?\s*\d+|\d+\s*行(?:源)?代码/g,
  /\blines?\s+\d{2,}\b(?!\s*(?:[VA%]|k?W|Hz)\b)(?:\s*(?:[-–—,]|to|and)\s*\d+\b)*/gi,
  /\bL(?!123\b)\d{3,}\b/g,
  /源代码|源码|源程序|源文件|头文件|固件代码|代码(?:实现|逻辑|片段)|(?:根据|依据|查看|阅读)代码|宏定义|(?<!三角)函数(?!关系|曲线)|(?:全局|静态|局部|成员)变量/g,
  /\bsource (?:code|files?)\b|\bheader files?\b|\blines? of code\b|\bcode lines?\b|\bfirmware code\b|\baccording to the code\b/gi,
  /#\s*(?:define|undef|include|ifdef|ifndef|if|elif|endif)\b/g,
  /[^\s=]*\s*(?<!=)(?:==|!=)(?!=)\s*[^\s=]+/g,
  /\b[A-Za-z_]\w*\(\s*\)/g,
  /\bu?int(?:8|16|32|64)_t\b/g,
];

const matches = (text: string, pattern: RegExp): string[] => text.match(pattern) ?? [];
/** Quoted text in the code is what the product shows, and remarks in it are no names. */
const bare = (code: string): string => code.replace(/"(?:[^"\\]|\\.)*"|\/\*.*?(?:\*\/|$)|\/\/.*$/gm, ' ');

/**
 * Pieces of a text that come from the code: files and lines, names, statements, talk about the
 * source. Words the list uses are fine, and so is all that the template has.
 */
export function codeIn(run: ManualRun, text: string, template = '', cited: readonly Evidence[] = []): string[] {
  const own = [
    template,
    ...(run.plan?.types ?? []),
    ...run.list.items.map((item) => `${item.title} ${item.requirement}`),
    ...run.list.tables.flatMap((table) => [table.columns.join(' '), ...table.rows.map((row) => row.cells.join(' '))]),
  ];
  const allowed = new Set(own.flatMap((source) => [...matches(source, IDENTIFIER), ...matches(source, CAMEL)]));
  const answers = [...Object.values(run.results), ...run.extras, ...Object.values(run.answers ?? {}).flat()];
  const names = new Set(
    [...answers.flatMap(({ evidence }) => evidence), ...cited].flatMap(({ seen, condition }) => [
      ...matches(`${seen} ${condition ?? ''}`, IDENTIFIER),
      ...matches(bare(seen), CAMEL).filter((name) => name.length >= CAMEL_LEAST),
    ])
  );
  const product = [path.basename(run.plan?.output ?? ''), ...(run.plan?.cover ?? []).map(({ to }) => to)].join('\n');
  const isOwn = (name: string) => !allowed.has(name) && !product.includes(name);
  return [
    ...new Set([
      ...matches(text, CODE_FILE).filter((name) => !UNIT.test(name)),
      ...[...matches(text, CONSTANT), ...matches(text, JOINED)].filter(isOwn),
      ...[...matches(text, IDENTIFIER), ...matches(text, CAMEL)].filter((name) => names.has(name) && isOwn(name)),
      ...PHRASES.flatMap((pattern) => matches(text, pattern))
        .map((phrase) => phrase.trim())
        .filter((phrase) => !template.includes(phrase)),
    ]),
  ];
}

/** Why a text cannot go to a customer. */
export function leaksIn(run: ManualRun, text: string, template: string): string[] {
  const found = codeIn(run, text, template);
  const problems = found.length ? [`names, places or words from the code: ${found.slice(0, 20).join(', ')}`] : [];
  const secret = text
    .split('\n')
    .map((line) => maskSecrets(line, '', [line]))
    .find((line) => line.includes(MASK));
  if (secret !== undefined) problems.push(`a key or password, masked here: "${secret.trim().slice(0, 120)}"`);
  return problems;
}

/** Why an answer cannot be taken: the manual is written from its words, so only evidence names the code. */
export function codeInAnswer(
  run: ManualRun,
  texts: readonly (string | undefined)[],
  evidence: readonly Evidence[]
): string[] {
  const found = codeIn(run, texts.filter(Boolean).join('\n'), '', evidence);
  return found.length
    ? [
        `"${found.slice(0, 8).join('", "')}": the manual is written from these words, and its readers never see the code. Files, lines and names go in evidence only; say here what the product does, in words of a user`,
      ]
    : [];
}
