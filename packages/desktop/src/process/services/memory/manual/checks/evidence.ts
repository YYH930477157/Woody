/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Evidence: a place in the code with the text seen there, and whether this build compiles it. */

import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import type { LineStatus } from '@process/services/cmake/workspace/compiled';
import type { Evidence } from '../types';

/** Lines above and below the given one where the quoted text is still accepted. */
const NEAR_LINES = 3;
const SEEN_MIN = 3;
const SOURCE_MAX_BYTES = 8 * 1024 * 1024;
const C_SOURCE = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|inc|inl)$/i;

export const evidenceSchema = z.object({
  file: z.string().trim().min(1).max(1024),
  line: z.coerce.number().int().positive(),
  seen: z.string().trim().min(1).max(2000),
});

export type CompiledLines = (places: { file: string; line: number }[]) => Promise<LineStatus[] | null>;

/** Source text in the encodings embedded projects use. */
function decode(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

const squeezed = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Looks the quoted text up in the project; the line is corrected when it is a few lines off. */
function createEvidenceReader(workspace: string) {
  const sources = new Map<string, Promise<string[] | null>>();
  const linesOf = (file: string) => {
    const known = sources.get(file);
    if (known) return known;
    const reading = fs.promises
      .stat(file)
      .then(async (stat) => {
        if (!stat.isFile() || stat.size > SOURCE_MAX_BYTES) return null;
        return decode(await fs.promises.readFile(file)).split(/\r?\n/);
      })
      .catch((): null => null);
    sources.set(file, reading);
    return reading;
  };
  return async (entry: z.infer<typeof evidenceSchema>): Promise<{ found: Evidence } | { problem: string }> => {
    const full = path.resolve(workspace, entry.file);
    const relative = path.relative(workspace, full).replace(/\\/g, '/');
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || relative.startsWith('.woody/')) {
      return { problem: `${entry.file} is not a file of the project` };
    }
    const lines = await linesOf(full);
    if (!lines) return { problem: `${relative} cannot be read` };
    const seen = squeezed(entry.seen);
    if (seen.length < SEEN_MIN) return { problem: `quote more of ${relative}:${entry.line} in seen` };
    const near = Array.from({ length: NEAR_LINES * 2 + 1 }, (_, index) =>
      index % 2 ? entry.line - (index + 1) / 2 : entry.line + index / 2
    );
    const line = near.find((n) => squeezed(lines[n - 1] ?? '').includes(seen));
    if (line) return { found: { file: relative, line, seen } };
    // A text over several lines: it begins on the last line from which all of it still follows.
    const end = entry.line + NEAR_LINES;
    const from = near
      .filter((n) => n >= 1 && squeezed(lines.slice(n - 1, end).join('\n')).includes(seen))
      .toSorted((a, b) => b - a)[0];
    if (from) return { found: { file: relative, line: from, seen } };
    return {
      problem: `${relative}:${entry.line} does not have "${seen.slice(0, 80)}"; the line reads "${squeezed(lines[entry.line - 1] ?? '(past the end)').slice(0, 120)}"`,
    };
  };
}

export const isOff = (entry: Evidence): boolean =>
  entry.compiled === 'skipped' || entry.compiled === 'unused' || Boolean(entry.leftOut);
export const conditionOf = (entry: Evidence): string =>
  entry.leftOut
    ? `${entry.file}:${entry.line} is compiled, but the linker left ${entry.leftOut} out of the program: nothing uses it`
    : `${entry.file}:${entry.line} is not compiled in this build${entry.condition ? ` (#if ${entry.condition})` : ''}`;

/** Looks evidence up in the project; what is found also tells whether the build has it. */
export function createEvidenceCheck(workspace: string, compiled: CompiledLines) {
  const read = createEvidenceReader(workspace);
  return async (entries: z.infer<typeof evidenceSchema>[]): Promise<{ found: Evidence[]; wrong: string[] }> => {
    const checked = await Promise.all(entries.map(read));
    const found = checked.flatMap((entry) => ('found' in entry ? [entry.found] : []));
    const sources = found.filter((entry) => C_SOURCE.test(entry.file));
    const states = sources.length ? await compiled(sources.map(({ file, line }) => ({ file, line }))) : null;
    sources.forEach((entry, index) => {
      const status = states?.[index];
      if (!status) return;
      entry.compiled = status.state;
      if (status.condition) entry.condition = status.condition;
      if (status.leftOut) entry.leftOut = status.leftOut;
    });
    return { found, wrong: checked.flatMap((entry) => ('problem' in entry ? [entry.problem] : [])) };
  };
}

export const issueText = (error: z.ZodError): string =>
  error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join('.') || 'entry'}: ${issue.message}`)
    .join('; ');
