/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Checking the list against the code: the list is cut into pieces an agent can finish in one go,
 * and what it hands in is only kept when the evidence holds: the file has that text on that line,
 * and the line is compiled when the answer says that the feature is there.
 */

import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import type { LineStatus } from '@process/services/cmake/workspace/compiled';
import { expandRefs, rowApplies } from './list';
import {
  VERDICTS,
  type CheckResult,
  type DetailTable,
  type Evidence,
  type ExtraFeature,
  type ManualModule,
  type ManualRun,
} from './types';
import type { ChangedPlace } from './update/codeChanges';

export type CheckUnit = {
  id: string;
  module: ManualModule;
  /** Entries to answer, each once. */
  refs: string[];
  /** Entries the list says are not supported: only those the build has after all are reported. */
  unsupported: string[];
  /** Update: features reported beyond the list before, to be reported again when they are still there. */
  extras: ExtraFeature[];
  /** Update: new and changed code to look through; such a unit belongs to no module. */
  places: ChangedPlace[];
};

const UNIT_ITEMS = 20;
const UNIT_ROWS = 40;
const UNIT_UNSUPPORTED = 60;
const UNIT_PLACES = 60;
const UNIT_CHARS = 9000;
/** Lines above and below the given one where the quoted text is still accepted. */
const NEAR_LINES = 3;
const SEEN_MIN = 3;
const SOURCE_MAX_BYTES = 8 * 1024 * 1024;
const C_SOURCE = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|inc|inl)$/i;

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

export const itemsOf = (run: ManualRun, module: ManualModule) =>
  run.list.items.filter((item) => module.from.some((name) => same(name, item.module)));

export const tableOf = (run: ManualRun, id: string): DetailTable | undefined =>
  run.list.tables.find((table) => table.id === id);

/** The rows of a table for this manual's types, struck-out ones left out unless asked for. */
export const rowsFor = (run: ManualRun, table: DetailTable, struck = false) =>
  table.rows.filter((row) => (struck || !row.struck) && rowApplies(table, row.cells, run.plan.types));

function chunks<T>(entries: readonly T[], most: number, size: (entry: T) => number): T[][] {
  const out: T[][] = [];
  let used = 0;
  for (const entry of entries) {
    const last = out.at(-1);
    const chars = size(entry);
    if (last && last.length < most && used + chars <= UNIT_CHARS) {
      last.push(entry);
      used += chars;
    } else {
      out.push([entry]);
      used = chars;
    }
  }
  return out;
}

const NOTHING = {
  refs: [] as string[],
  unsupported: [] as string[],
  extras: [] as ExtraFeature[],
  places: [] as ChangedPlace[],
};

/** The work of checking; during an update only what it looks at again. */
export function checkUnits(run: ManualRun): CheckUnit[] {
  const { update } = run;
  const isDue = ({ ref }: { ref: string }): boolean => !update || update.recheck[ref] !== undefined;
  const units = run.plan.modules.flatMap((module, index) => {
    const items = itemsOf(run, module).filter(isDue);
    const pieces: Omit<CheckUnit, 'id'>[] = [
      ...chunks(
        items.filter((item) => item.supported !== false && !item.struck),
        UNIT_ITEMS,
        (item) => item.title.length + item.requirement.length + item.notes.length
      ).map((part) => ({ ...NOTHING, module, refs: part.map((item) => item.ref) })),
      ...module.tables.flatMap((id) => {
        const table = tableOf(run, id);
        return table
          ? chunks(rowsFor(run, table).filter(isDue), UNIT_ROWS, (row) => row.cells.join('').length).map((part) => ({
              ...NOTHING,
              module,
              refs: part.map((row) => row.ref),
            }))
          : [];
      }),
      ...chunks(
        items.filter((item) => item.supported === false),
        UNIT_UNSUPPORTED,
        (item) => item.title.length + item.requirement.length
      ).map((part) => ({ ...NOTHING, module, unsupported: part.map((item) => item.ref) })),
      ...chunks(
        (update?.extras ?? []).filter((extra) => extra.module === module.name),
        UNIT_ITEMS,
        (extra) => extra.title.length + extra.text.length
      ).map((part) => ({ ...NOTHING, module, extras: part })),
    ];
    return pieces.map((piece, at) => ({ id: `check-${index + 1}-${at + 1}`, ...piece }));
  });
  const module = { name: '', from: [], tables: run.list.tables.map(({ id }) => id), chapter: '' } as ManualModule;
  const changed = chunks(update?.places ?? [], UNIT_PLACES, ({ file, name }) => file.length + name.length);
  return [...units, ...changed.map((places, at) => ({ id: `check-0-${at + 1}`, ...NOTHING, module, places }))];
}

const evidenceSchema = z.object({
  file: z.string().trim().min(1).max(1024),
  line: z.coerce.number().int().positive(),
  seen: z.string().trim().min(1).max(2000),
});
const resultSchema = z.object({
  refs: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  /** `unchanged`, in an update: the answer from before still holds. */
  verdict: z.enum([...VERDICTS, 'unchanged']),
  value: z.string().trim().max(4000).default(''),
  cells: z.record(z.string(), z.string().max(2000)).optional(),
  evidence: z.array(evidenceSchema).max(20).default([]),
  searched: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  note: z.string().trim().max(2000).default(''),
});
/** Models give what a table row says as {column: text}, in value as well as in cells. */
const withCells = (entry: unknown): unknown => {
  const { value, cells, ...rest } = (entry ?? {}) as Record<string, unknown>;
  return value && typeof value === 'object' && !Array.isArray(value) && cells === undefined
    ? { ...rest, cells: value }
    : entry;
};
const extraSchema = z.object({
  /** An earlier extra feature that is still there; what is left out stays as it was. */
  id: z.string().trim().max(20).optional(),
  module: z.string().trim().max(100).optional(),
  title: z.string().trim().max(300).default(''),
  text: z.string().trim().max(4000).default(''),
  ref: z.string().trim().max(40).optional(),
  row: z.object({ after: z.string().trim().min(1), cells: z.record(z.string(), z.string().max(2000)) }).optional(),
  evidence: z.array(evidenceSchema).min(1).max(20),
});
const checkSchema = z.object({
  results: z.array(z.unknown()).default([]),
  extra: z.array(z.unknown()).default([]),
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

const isOff = (entry: Evidence): boolean =>
  entry.compiled === 'skipped' || entry.compiled === 'unused' || Boolean(entry.leftOut);
const conditionOf = (entry: Evidence): string =>
  entry.leftOut
    ? `${entry.file}:${entry.line} is compiled, but the linker left ${entry.leftOut} out of the program: nothing uses it`
    : `${entry.file}:${entry.line} is not compiled in this build${entry.condition ? ` (#if ${entry.condition})` : ''}`;

/** `saved`: the entries and extra features that were kept. */
export type Accepted = { saved: string[]; extras: string[]; problems: string[]; open: string[] };

/** Keeps what holds, and says what does not. Answering an entry again replaces its answer. */
export async function acceptCheck(
  run: ManualRun,
  unit: CheckUnit,
  data: unknown,
  workspace: string,
  compiled: CompiledLines
): Promise<Accepted> {
  const problems: string[] = [];
  const parsed = checkSchema.safeParse(data);
  if (!parsed.success)
    return { saved: [], extras: [], problems: ['Send {"results": [...], "extra": [...]}.'], open: unit.refs };
  // Without it a feature known from before would be gone, though nobody said so.
  if (unit.refs.length === 0 && !Array.isArray((data as { extra?: unknown }).extra)) {
    const text = 'This unit takes "extra": a list, empty when there is nothing to report.';
    return { saved: [], extras: [], problems: [text], open: [] };
  }
  const read = createEvidenceReader(workspace);
  // Changed code can bring any feature that the list says is not supported.
  const unsupported = unit.places.length
    ? run.list.items.filter((item) => item.supported === false).map(({ ref }) => ref)
    : unit.unsupported;
  const known = [...unit.refs, ...unsupported];

  const evidenceFor = async (entries: z.infer<typeof evidenceSchema>[]) => {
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
  const issueText = (error: z.ZodError): string =>
    error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join('.') || 'entry'}: ${issue.message}`)
      .join('; ');

  const saved: string[] = [];
  for (const [index, entry] of parsed.data.results.entries()) {
    const result = resultSchema.safeParse(withCells(entry));
    if (!result.success) {
      problems.push(`results[${index}]: ${issueText(result.error)}`);
      continue;
    }
    const { refs: given, evidence, ...data } = result.data;
    const { refs, unknown } = expandRefs([given].flat(), unit.refs);
    const label = [given].flat().join(', ');
    if (unknown.length) problems.push(`${unknown.join(', ')}: not in this unit`);
    if (refs.length === 0) continue;
    // oxlint-disable-next-line no-await-in-loop -- the sources read for one entry serve the next
    const { found, wrong } = await evidenceFor(evidence);
    const table = tableOf(run, refs[0].split(':')[0]);
    if (data.verdict === 'unchanged') {
      const without = refs.filter((ref) => !run.update?.before[ref]?.result);
      if (without.length) {
        problems.push(`${without.join(', ')}: has no earlier answer; give another verdict`);
        continue;
      }
    }
    const answers = refs.map((ref): Omit<CheckResult, 'evidence'> => {
      const { verdict, searched, ...rest } = data;
      if (verdict !== 'unchanged') return { ...rest, verdict, searched } as Omit<CheckResult, 'evidence'>;
      const { evidence: _evidence, ...before } = run.update!.before[ref].result!;
      return { ...before, searched: searched.length ? searched : before.searched };
    });
    const reasonsFor = ({ cells, ...answer }: Omit<CheckResult, 'evidence'>): string[] => {
      const odd = Object.keys(cells ?? {}).filter((column) => !table?.columns.includes(column));
      const present = answer.verdict === 'match' || answer.verdict === 'differs';
      const off = found.find(isOff);
      return [
        ...wrong,
        ...(odd.length ? [`cells: no column ${odd.join(', ')}`] : []),
        ...((present || answer.verdict === 'not_built') && found.length === 0 && !wrong.length
          ? ['give evidence: file, line and the text seen there']
          : []),
        // A declaration in a header is compiled even where the code behind it is left out.
        ...(off && (answer.verdict === 'match' || (answer.verdict === 'differs' && found.every(isOff)))
          ? [`${conditionOf(off)}: cite only code that is compiled, or answer not_built`]
          : []),
        ...(answer.verdict === 'differs' && !answer.value && !cells ? ['say in value what the code does'] : []),
        ...(answer.verdict === 'differs' && table && !cells
          ? [
              'give cells with the column that differs and what the code has there, or {} and value when no column shows it',
            ]
          : []),
        ...(answer.verdict === 'not_built' && !answer.note && found.length > 0 && !found.some(isOff)
          ? ['the cited lines are not left out by the build: say in note what switches the feature off']
          : []),
        ...(answer.verdict === 'missing' && answer.searched.length < 2
          ? ['list in searched at least two names or texts you searched for']
          : []),
        ...(answer.verdict === 'absent' && found.length === 0 && !wrong.length && answer.searched.length < 2
          ? ['give evidence of what switches it off, or in searched at least two names or texts you searched for']
          : []),
        ...(answer.verdict === 'cannot_tell' && !answer.note ? ['say in note what is needed to decide'] : []),
      ];
    };
    const reasons = [...new Set(answers.flatMap(reasonsFor))];
    if (reasons.length) {
      problems.push(`${label}: ${reasons.join('; ')}`);
      continue;
    }
    refs.forEach((ref, at) => {
      const { cells, ...answer } = answers[at];
      run.results[ref] = { ...answer, ...(cells ? { cells } : {}), evidence: found };
    });
    saved.push(...refs);
  }

  const extras: ExtraFeature[] = [];
  for (const [index, entry] of parsed.data.extra.entries()) {
    const extra = extraSchema.safeParse(entry);
    if (!extra.success) {
      problems.push(`extra[${index}]: ${issueText(extra.error)}`);
      continue;
    }
    const id = extra.data.id?.toUpperCase();
    const named = extra.data.title;
    // Reported again in another unit: the feature keeps its id, and the user's decision with it.
    const earlier =
      id === undefined
        ? run.update?.extras.find(
            (entry) => same(entry.title, named) && same(entry.module, extra.data.module ?? unit.module.name)
          )
        : unit.extras.find((entry) => entry.id === id);
    const title = named || (earlier?.title ?? '');
    const text = extra.data.text || (earlier?.text ?? '');
    const ref = extra.data.ref?.toUpperCase() ?? earlier?.ref;
    const row = extra.data.row ? { ...extra.data.row, after: extra.data.row.after.toUpperCase() } : earlier?.row;
    const module = unit.places.length
      ? run.plan.modules.find(({ name }) => same(name, extra.data.module ?? ''))
      : unit.module;
    const rowTable =
      row && module?.tables.includes(row.after.split(':')[0]) ? tableOf(run, row.after.split(':')[0]) : undefined;
    const oddCells = Object.keys(row?.cells ?? {}).filter((column) => rowTable && !rowTable.columns.includes(column));
    // oxlint-disable-next-line no-await-in-loop -- as above
    const { found, wrong } = await evidenceFor(extra.data.evidence);
    const off = found.find(isOff);
    const reasons = [
      ...wrong,
      ...(id !== undefined && !earlier ? [`${id} is not in this unit`] : []),
      ...(title && text ? [] : ['give title and text']),
      ...(module ? [] : [`give module: one of ${run.plan.modules.map(({ name }) => name).join(', ')}`]),
      ...(ref && !earlier && !known.includes(ref) ? [`${ref} is not in this unit`] : []),
      ...(row && !rowTable?.rows.some((entry) => entry.ref === row.after)
        ? [`row.after: ${row.after} is no row of this module's detail tables`]
        : []),
      ...(oddCells.length ? [`row.cells: no column ${oddCells.join(', ')}`] : []),
      ...(off ? [`${conditionOf(off)}: when the product has it, cite only code that is compiled`] : []),
    ];
    if (reasons.length) {
      problems.push(`extra "${title || (id ?? index)}": ${reasons.join('; ')}`);
      continue;
    }
    extras.push({
      id: earlier?.id ?? '',
      module: module!.name,
      title,
      text,
      ...(ref ? { ref } : {}),
      ...(row ? { row: { after: row.after, cells: row.cells } as ExtraFeature['row'] } : {}),
      evidence: found,
    });
  }
  for (const extra of extras) {
    const before = run.extras.find((entry) =>
      extra.id ? entry.id === extra.id : entry.module === extra.module && same(entry.title, extra.title)
    );
    if (before) Object.assign(before, extra, { id: before.id });
    else {
      // An id is never given twice: chapters and decisions of an earlier version may still name it.
      const taken = [...run.extras, ...(run.update?.extras ?? [])].map((entry) => Number(entry.id.slice(1)));
      extra.id ||= `E${Math.max(run.update?.lastExtra ?? 0, ...taken, 0) + 1}`;
      run.extras.push(extra);
    }
    extra.id ||= before?.id ?? '';
  }
  const open = unit.refs.filter((ref) => !run.results[ref]);
  if (open.length === 0 && problems.length === 0 && !run.units_done.includes(unit.id)) run.units_done.push(unit.id);
  return { saved, extras: extras.map(({ id }) => id), problems, open };
}
