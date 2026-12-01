/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import JSON5 from 'json5';

/**
 * Strips JS variable assignment wrappers (e.g. `option = {...};` or `const option = {...}; export default option;`)
 */
export const stripEChartsAssignment = (raw: string): string => {
  let text = raw.trim();

  // Remove leading/trailing markdown code fence markers if passed
  text = text.replace(/^```(?:echarts?|chart)?\s*/i, '').replace(/\s*```$/, '');

  // Strip leading comments or export/variable assignment prefixes
  // e.g. // some comments \n const option = { ... }
  text = text.replace(/^(?:\s*\/\/[^\n]*\n|\s*\/\*[\s\S]*?\*\/\s*)*(?:const|let|var)?\s*\w+\s*=\s*/m, '');

  // Strip trailing export statements or semicolons
  text = text.replace(/export\s+default\s+\w+\s*;?$/, '');
  text = text.trim().replace(/;+$/, '');

  return text;
};

/**
 * Checks whether the parsed object resembles an ECharts configuration.
 */
export const isEChartsOptionObject = (obj: unknown): obj is Record<string, unknown> => {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return false;
  }

  const chartKeys = [
    'series',
    'xAxis',
    'yAxis',
    'dataset',
    'options',
    'geo',
    'radar',
    'polar',
    'angleAxis',
    'radiusAxis',
    'grid',
    'timeline',
    'title',
    'legend',
    'tooltip',
  ];

  return chartKeys.some((k) => k in (obj as Record<string, unknown>));
};

/**
 * Parses an ECharts configuration as data (JSON5), never as code.
 *
 * The text comes from model replies, which can carry prompt-injected content, so
 * it is never evaluated: an option that only parses as JavaScript (for example
 * one with formatter functions) is not rendered, and the block shows its source.
 */
export const parseEChartsOption = (code: string): Record<string, unknown> | null => {
  if (!code || typeof code !== 'string') return null;

  const cleaned = stripEChartsAssignment(code);
  const candidates = [cleaned];
  // Text around the object (a stray sentence, a trailing call) is tolerated by
  // retrying with the outermost object literal alone.
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) candidates.push(cleaned.slice(firstBrace, lastBrace + 1));

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON5.parse(candidate);
      if (isEChartsOptionObject(parsed)) return parsed;
    } catch {
      // Not data; try the next candidate.
    }
  }
  return null;
};
