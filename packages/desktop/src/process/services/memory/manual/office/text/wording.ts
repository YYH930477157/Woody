/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** How a chapter is worded: one language, one unit for a value, the same word for the same thing. */

const HAN = /\p{Script=Han}/u;
const LETTER = /\p{L}/gu;
const MANY_HAN = /\p{Script=Han}/gu;

/** Whether a text is Chinese; names and units in it may be in Latin letters. */
export function isChinese(text: string): boolean {
  const letters = text.match(LETTER)?.length ?? 0;
  return letters > 0 && (text.match(MANY_HAN)?.length ?? 0) / letters > 0.2;
}

/** Two words of a language, not a name such as `Modbus RTU`. */
const PHRASE = /\b[A-Za-z]?[a-z]{2,}[\s-]+[A-Za-z]?[a-z]{2,}/;
const WORD = /\b[A-Za-z]?[a-z]{3,}\b/;

/**
 * Cells of a column that are not in the language of the manual. Single words in a Chinese one may be
 * names, so they only count where most of the column has them.
 */
export function foreignCells(cells: readonly string[], chinese: boolean): string[] {
  const filled = [...new Set(cells.map((cell) => cell.trim()).filter(Boolean))];
  if (!chinese) return filled.filter((cell) => HAN.test(cell));
  const latin = filled.filter((cell) => !HAN.test(cell));
  const words = latin.filter((cell) => WORD.test(cell));
  return words.length * 2 > filled.length ? words : latin.filter((cell) => PHRASE.test(cell));
}

/** Units of one size each, with how many of the smallest they are. */
const UNITS: Record<string, number>[] = [
  {
    毫秒: 0.001,
    ms: 0.001,
    秒: 1,
    秒钟: 1,
    s: 1,
    sec: 1,
    second: 1,
    seconds: 1,
    分: 60,
    分钟: 60,
    min: 60,
    minute: 60,
    minutes: 60,
    小时: 3600,
    h: 3600,
    hour: 3600,
    hours: 3600,
    天: 86_400,
    day: 86_400,
    days: 86_400,
  },
  { mV: 0.001, V: 1, kV: 1000 },
  { mA: 0.001, A: 1 },
  { W: 1, kW: 1000 },
  { Wh: 1, kWh: 1000 },
];
const UNIT = UNITS.flatMap((sizes) => Object.keys(sizes))
  .toSorted((a, b) => b.length - a.length)
  .join('|');
const NUMBER = '\\d[\\d,]*(?:\\.\\d+)?';
const VALUE = `(${NUMBER})\\s*(${UNIT})(?![A-Za-z])`;
/** A value, or a range with the unit at its end only. */
const MEASURED = new RegExp(
  `(?:(${NUMBER})\\s*(?:至|到|to|and|or|或|[-–~～])\\s*)?(${NUMBER})[\\s-]*(${UNIT})(?![A-Za-z])`,
  'g'
);
const DOUBLED = new RegExp(`${VALUE}\\s*(?:[（(]\\s*(?:=|即|or|i\\.e\\.)?\\s*|/\\s*|,?\\s+or\\s+)${VALUE}`, 'g');

/** The values of a text whatever unit they are in, by the number written: "9.2 kW" and "9200 W" are the same. */
export function amountsIn(text: string): { number: string; amount: string }[] {
  return [...text.matchAll(MEASURED)].flatMap(([, from, to, unit]) => {
    const kind = UNITS.findIndex((sizes) => unit in sizes);
    return [from, to].filter(Boolean).map((written) => {
      const number = written.replaceAll(',', '');
      return { number, amount: `${kind}:${Number((Number(number) * UNITS[kind][unit]).toPrecision(9))}` };
    });
  });
}

/** Values given in two units, such as "5 minutes (300 seconds)". */
export function doubledValues(text: string): string[] {
  const inSmallest = (value: string, sizes: Record<string, number>, unit: string): number =>
    Number(value.replaceAll(',', '')) * sizes[unit];
  const found = [...text.matchAll(DOUBLED)].filter(([, first, unit, second, other]) => {
    const sizes = UNITS.find((entry) => unit in entry && other in entry);
    if (!sizes || unit === other) return false;
    const [a, b] = [inSmallest(first, sizes, unit), inSmallest(second, sizes, other)];
    return Math.abs(a - b) <= 1e-6 * Math.max(a, b);
  });
  return [...new Set(found.map(([value]) => value))];
}

const HAN_BEFORE = /[\p{Script=Han}，。、：；）]\s*$/u;
const HAN_AFTER = /^\s*[\p{Script=Han}，。、：；（]/u;
/** "Table" or "表" typed before a reference that says it itself; the end of a word such as "电能表" is none. */
const LABELS = {
  table: /\btables?\s*$|(?<![\p{Script=Han}])表\s*$|(?<=[见如在由按与和及到于以下上])表\s*$/iu,
  figure: /\bfig(?:ures?|\.)?\s*$|(?<![\p{Script=Han}])图\s*$|(?<=[见如在由按与和及到于以下上])图\s*$/iu,
};

/**
 * Runs of a sentence as they belong together: the label before a reference to a caption goes, which
 * brings its own, and so do spaces around bold words and references in Chinese.
 */
export function closeRuns<T extends { text: string; ref?: string }>(
  runs: readonly T[],
  captionOf: (run: T) => 'table' | 'figure' | null
): T[] {
  return runs.map((run, at) => {
    if (run.ref !== undefined) return run;
    const [before, after] = [runs[at - 1], runs[at + 1]];
    let { text } = run;
    const kind = after && captionOf(after);
    if (kind) {
      text = text.replace(LABELS[kind], '');
      if (HAN_BEFORE.test(text)) text = text.trimEnd();
    } else if (after && after.ref === undefined && HAN_BEFORE.test(text) && HAN_AFTER.test(after.text)) {
      text = text.trimEnd();
    }
    if (before && before.ref === undefined && HAN_BEFORE.test(before.text) && HAN_AFTER.test(text)) {
      text = text.trimStart();
    }
    return { ...run, text };
  });
}
