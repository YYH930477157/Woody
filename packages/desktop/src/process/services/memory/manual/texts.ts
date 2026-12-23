/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What the `manual_run` tool answers an agent, as plain text. */

import type { TemplateChapter } from '@/common/types/todo/docStandards';
import { tableOf, type CheckUnit } from './checking';
import { outcomeOf, requirementText, type Difference } from './confirmation';
import { coverTexts, type Chapter, type WordFile } from './office/template';
import type { DetailTable, ManualModule, ManualRun, RecheckReason, RequirementItem, RequirementList } from './types';

const CELL_SHOWN = 160;
const REQUIREMENT_SHOWN = 1200;

const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, ' / ').trim();
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

const itemLine = (item: RequirementItem): string =>
  [
    `${item.ref} ${[item.id, item.title].filter(Boolean).join(' ')}`,
    item.requirement ? `requirement: ${clip(oneLine(item.requirement), REQUIREMENT_SHOWN)}` : '',
    item.notes ? `notes: ${clip(oneLine(item.notes), REQUIREMENT_SHOWN)}` : '',
    item.supported === null ? '(the list does not say whether it is supported)' : '',
  ]
    .filter(Boolean)
    .join(' | ');

const rowLine = (ref: string, cells: string[]): string =>
  `${ref} | ${cells.map((cell) => clip(oneLine(cell), CELL_SHOWN)).join(' | ')}`;

export const chapterLabel = (chapter: Chapter): string => [chapter.number, chapter.title].filter(Boolean).join(' ');

const SOURCE_TEXT: Record<TemplateChapter['source'], string> = {
  generated: 'WRITE',
  by_hand: 'a person fills it in',
  fixed: 'stays',
};

export function surveyText(
  list: RequirementList & { candidates: string[] },
  word: WordFile,
  build: string | null,
  sources: readonly TemplateChapter[],
  /** Keil and IAR targets to choose from. */
  builds: readonly string[] = []
): string {
  const labelled = sources.some((chapter) => chapter.source !== 'fixed');
  const sourceOf = (id: string): string => {
    const found = sources.find((chapter) => chapter.id === id);
    return !labelled || !found || found.inherited ? '' : `: ${SOURCE_TEXT[found.source]}`;
  };
  const modules = new Map<string, { yes: number; no: number; unclear: number }>();
  for (const item of list.items) {
    const counts = modules.get(item.module) ?? { yes: 0, no: 0, unclear: 0 };
    if (item.supported === null) counts.unclear++;
    else if (item.supported) counts.yes++;
    else counts.no++;
    modules.set(item.module, counts);
  }
  return [
    `Main sheet: ${list.sheet}, ${list.items.length} entries.${list.candidates.length > 1 ? ` Other sheets that could be the main one: ${list.candidates.filter((name) => name !== list.sheet).join(', ')} (give sheet to choose).` : ''}`,
    '',
    'Modules (supported / not supported / not said):',
    ...[...modules].map(([name, counts]) => `- ${name || '(empty)'}: ${counts.yes} / ${counts.no} / ${counts.unclear}`),
    '',
    'Detail tables:',
    ...list.tables.map(
      (table) =>
        `- ${table.id} ${table.sheet}${table.title === table.sheet ? '' : ` > ${clip(table.title, 60)}`}: ${table.rows.length} rows; columns ${table.columns.map((column) => clip(column, 40)).join(' | ')}${table.marks.length ? `; tick columns: ${table.marks.join(', ')}` : ''}`
    ),
    '',
    `Chapters of the company template${labelled ? ', with what the document standards say about them' : ''}:`,
    ...word.chapters
      .filter((chapter) => chapter.level <= 2)
      .map(
        (chapter) => `${'  '.repeat(chapter.level - 1)}- ${chapter.id} ${chapterLabel(chapter)}${sourceOf(chapter.id)}`
      ),
    '',
    'Texts on its cover and in its page headers and footers (put those that name its product or version in cover):',
    ...coverTexts(word).map((text) => `- ${clip(text, 120)}`),
    '',
    build
      ? `Configured build: ${build}. Evidence is checked against what it compiles.`
      : builds.length
        ? `This project has ${builds.length} Keil or IAR targets: ${builds.join('; ')}. Ask the user which one the manual is for, unless the task says so, and give it in data as "build": "<the target, as named here>". Evidence is checked against what it compiles.`
        : 'No build is configured in Woody for this project, so nothing can tell which #if branches are compiled. Ask the user to choose the variant and press Configure in the CMake panel first; go on without it only when they say so.',
    '',
    'Next: ask the user which types (tick columns such as the wiring types) and which build variant this manual is for, unless the task says so. Then start with data:',
    '{"types": ["<tick column>"], "output": "<full path>.docx", "modules": [{"name": "Events", "from": ["<module names of the list>"], "tables": ["T1"], "chapter": "C7"}], "cover": [{"from": "<text on the template cover or page header>", "to": "<text for this product>"}, {"from": "<model name>", "to": "<model name>", "everywhere": true}]}',
    'Every module of the list with supported entries belongs in from of one of your modules. When the manual has no place for one, say so in "not_covered": [{"from": ["<module of the list>"], "tables": ["T9"], "why": "..."}]: the user sees it. The same holds for the detail tables.',
    ...(sources.some((chapter) => chapter.source === 'generated')
      ? [
          'Write exactly the chapters marked WRITE, one module each. One the list has nothing for goes in "no_entries": [{"chapter": "C4", "why": "..."}] and stays as the template has it.',
        ]
      : []),
    'One module per chapter to write. Every other chapter stays as the template has it, with its text and values: name the chapters that describe the other product to the user, so that nobody takes them for this one. everywhere replaces a text in those chapters too; use it for a product or model name, never for a value.',
  ].join('\n');
}

const RECHECK_TEXT: Record<RecheckReason, string> = {
  new: 'new in the list',
  list: 'the list says something else now',
  code: 'the code behind it may have changed',
  open: 'not answered yet',
};

/** Why an entry is looked at again, and what was known about it. */
function earlierText(run: ManualRun, ref: string): string {
  const reason = run.update?.recheck[ref];
  if (!reason) return '';
  const { result, requirement } = run.update!.before[ref] ?? {};
  const cells = Object.entries(result?.cells ?? {}).map(([column, value]) => `${column}: ${value}`);
  const { file, line, seen } = result?.evidence[0] ?? {};
  return [
    ` [${RECHECK_TEXT[reason]}`,
    reason === 'list' && requirement ? `; it said: ${clip(oneLine(requirement), CELL_SHOWN * 2)}` : '',
    result
      ? `; earlier answer: ${[result.verdict, clip(oneLine([result.value, ...cells, result.note].filter(Boolean).join(' / ')), CELL_SHOWN * 2)].filter(Boolean).join(', ')}`
      : '',
    file ? ` (${file}:${line} ${clip(seen ?? '', 80)})` : '',
    ']',
  ].join('');
}

const REPORTED_SHOWN = 60;
const CHANGES_SHOWN = 60;

/** Features beyond the list that are known already, so that no unit reports one a second time. */
function reportedText(run: ManualRun, module?: string): string[] {
  const known = [...run.extras, ...(run.update?.extras ?? [])].filter(
    (extra, at, all) =>
      (module === undefined || extra.module === module) && all.findIndex(({ id }) => id === extra.id) === at
  );
  return known.length
    ? [
        `Already reported beyond the list, leave these out of extra: ${known
          .slice(0, REPORTED_SHOWN)
          .map(({ id, title }) => `${id} ${clip(oneLine(title), 80)}`)
          .join('; ')}`,
      ]
    : [];
}

/** What the list says now and did not say when the features beyond it were reported. */
function listChangesText(run: ManualRun): string[] {
  const refs = Object.entries(run.update?.recheck ?? {}).flatMap(([ref, reason]) =>
    reason === 'new' || reason === 'list' ? [ref] : []
  );
  if (refs.length === 0) return ['No entry of the list is new or changed, so it still lacks them.'];
  return [
    'New or changed in the list since; nothing else in it can have them now:',
    ...refs.slice(0, CHANGES_SHOWN).map((ref) => {
      const { title, text } = requirementText(run, ref);
      return `${ref} ${clip(oneLine([title, text].filter(Boolean).join(': ')), CELL_SHOWN)}`;
    }),
    ...(refs.length > CHANGES_SHOWN ? [`and ${refs.length - CHANGES_SHOWN} more: look in ${run.plan.list}`] : []),
  ];
}

/** Units that only an update has: features beyond the list from before, and changed code. */
function updateText(run: ManualRun, unit: CheckUnit): string[] {
  if (unit.extras.length) {
    return [
      'These features were reported beyond the list before, and the list or the code changed since. Report in extra those that the build still has and the list still lacks; leave out one that is gone or that the list has now. Submit {"extra": []} when none is left.',
      '{"extra": [{"id": "E3", "evidence": [{"file": "src/a.c", "line": 12, "seen": "<text on that line>"}]}]} keeps title and text; give "title" and "text" (and "row") too when they no longer hold.',
      '',
      ...unit.extras.map(({ id, title, text, ref, row, evidence: [first] }) =>
        [
          `${id} ${title}: ${clip(oneLine(text), 400)}`,
          ref ? `the list says about ${ref} that it is not supported` : '',
          row ? `a row after ${row.after}: ${JSON.stringify(row.cells)}` : '',
          first ? `it was at ${first.file}:${first.line} ${clip(first.seen, 80)}` : '',
        ]
          .filter(Boolean)
          .join(' | ')
      ),
      '',
      ...listChangesText(run),
    ];
  }
  const unsupported = run.list.items.filter((item) => item.supported === false && !item.struck);
  return [
    'This code is new or changed since the manual was written. Look only for what a user of the product would notice and the list does not have; the entries of the list are checked in other units. For a macro, look at what it switches or sets. Submit {"extra": []} when there is nothing.',
    `{"extra": [{"module": "<one of: ${run.plan.modules.map(({ name }) => name).join(', ')}>", "title": "...", "text": "<for the reader of the manual>", "evidence": [{"file": "src/a.c", "line": 12, "seen": "<text on that line>"}]}]}`,
    'When it is one of the entries the list calls not supported, also give its "ref".',
    ...reportedText(run),
    '',
    ...unit.places.map(
      ({ file, start, end, name, kind, isNew }) => `${file}:${start}-${end} ${kind} ${name}${isNew ? ' (new)' : ''}`
    ),
    ...(unsupported.length
      ? [
          '',
          'Not supported, as the list says:',
          ...unsupported.map(({ ref, id, title, requirement }) =>
            clip(oneLine([ref, id, title || requirement].filter(Boolean).join(' ')), 100)
          ),
        ]
      : []),
  ];
}

export function checkText(run: ManualRun, unit: CheckUnit, build: string | null, position: string): string {
  const items = run.list.items.filter((item) => unit.refs.includes(item.ref));
  const table = unit.refs.length && !items.length ? tableOf(run, unit.refs[0].split(':')[0]) : undefined;
  const answered = unit.refs.filter((ref) => run.results[ref]);
  const open = new Set(unit.refs.filter((ref) => !run.results[ref]));
  const head = [
    `Unit ${unit.id} (${position}): ${unit.places.length ? 'look through changed code' : `check module "${unit.module.name}" against the code`}. ${build ? `Build: ${build}.` : 'The compile status is unknown: no build is configured.'}`,
    // The configured build needs no name; a target of a Keil or IAR project does.
    ...(run.plan.build ? [`Give compile_status "build": "${run.plan.build}".`] : []),
    ...(answered.length && open.size ? [`${answered.length} entries of this unit are already answered.`] : []),
  ];
  if (unit.extras.length || unit.places.length) return [...head, ...updateText(run, unit)].join('\n');
  if (unit.unsupported.length) {
    return [
      ...head,
      'The list says that these are NOT supported. Look whether the build has them after all, and report only those that it has, in extra with their ref. Submit {"extra": []} when there are none.',
      '',
      ...unit.unsupported.map((ref) => {
        const { title, text } = requirementText(run, ref);
        return `${ref} ${title}${text && text !== title ? ` | ${clip(oneLine(text), 300)}` : ''}`;
      }),
    ].join('\n');
  }
  return [
    ...head,
    ...(table
      ? [
          `Rows of ${table.id} "${table.title}" (sheet ${table.sheet}). Find the table or list in the code that they come from and compare row by row.`,
          '',
          `ref | ${table.columns.join(' | ')}`,
          ...table.rows
            .filter((row) => open.has(row.ref))
            .map((row) => rowLine(row.ref, row.cells) + earlierText(run, row.ref)),
        ]
      : ['', ...items.filter((item) => open.has(item.ref)).map((item) => itemLine(item) + earlierText(run, item.ref))]),
    '',
    `Submit with unit "${unit.id}" and data:`,
    '{"results": [{"refs": ["R12"], "verdict": "match", "evidence": [{"file": "src/a.c", "line": 12, "seen": "<text on that line>"}]}], "extra": []}',
    'refs takes ranges ("T3:4-40") when one verdict and the same evidence hold for all of them. Verdicts:',
    '- match: the code does what the entry says. Give evidence.',
    '- differs: it does something else. Give evidence and value: what it does, in full, as the manual would say it. Remarks for the user, such as what you could not verify, go in note. For a table row cells {"<column>": "<value in the code>"} for each column that differs.',
    '- absent: the entry says that the product does NOT have something ("not supported", "none"), and the build does not have it. Give evidence of what switches it off, or searched.',
    '- not_built: the entry asks for it and the code is there, but this build leaves it out. Give evidence.',
    '- missing: not found. Give searched (at least two names or texts).',
    '- cannot_tell: give note with what is needed to decide.',
    ...(unit.refs.some((ref) => run.update?.before[ref]?.result)
      ? [
          '- unchanged: you looked at the code, and the earlier answer still holds word for word for the entry as it is now. Give evidence at its place now; value, cells and note stay. The user is then not asked again.',
        ]
      : []),
    'extra: what the build has, a user would notice, and the list does not mention: {"title", "text" (for the reader of the manual), "evidence"}. When it is a row that a detail table lacks, also "row": {"after": "<ref of the row it belongs after>", "cells": {"<column>": "<value>"}} with every column a reader needs.',
    ...reportedText(run, unit.module.name),
    'seen is compared with the file, and the line must be compiled in this build. compile_status tells what is compiled and what a macro is worth.',
  ].join('\n');
}

const factLine = (run: ManualRun, ref: string, known: ReadonlyMap<string, Difference>, mark: string): string => {
  const outcome = outcomeOf(run, ref, known);
  if (!outcome.write) return '';
  const { title } = requirementText(run, ref);
  const notes = run.list.items.find((item) => item.ref === ref)?.notes ?? '';
  const result = run.results[ref];
  const text = outcome.conflict
    ? `NOT DECIDED, write both and mark them ${mark} | requirement: ${oneLine(outcome.conflict.requirement)} | code: ${oneLine(outcome.conflict.code)}`
    : oneLine(outcome.text);
  return [
    `${ref} ${title}: ${text}`,
    notes ? `notes: ${oneLine(notes)}` : '',
    result?.verdict === 'match' && result.value ? `value: ${oneLine(result.value)}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
};

const TABLE_ROWS_SHOWN = 3;

/** Cells the list left empty in a column that is filled everywhere else. */
function gapsIn(table: DetailTable, refs: readonly string[]): string[] {
  const rows = table.rows.filter((row) => refs.includes(row.ref));
  const gaps = table.columns.flatMap((column, index) => {
    const empty = rows.filter((row) => !row.cells[index]);
    return empty.length > 0 && empty.length <= rows.length / 10
      ? [`${column}: ${empty.map(({ ref }) => ref).join(', ')}`]
      : [];
  });
  return gaps.length ? [`Empty in the list, give values for them when you show the column: ${gaps.join('; ')}`] : [];
}

/** What was decided about rows; the filled table shows it, except where no column does. */
function decidedRows(
  run: ManualRun,
  table: DetailTable,
  refs: readonly string[],
  known: ReadonlyMap<string, Difference>
): string[] {
  const added = run.extras.filter((extra) => extra.row?.after.startsWith(`${table.id}:`));
  const lines = [
    ...refs
      .filter((ref) => known.has(ref) && run.decisions?.[ref])
      .map((ref) => {
        const outcome = outcomeOf(run, ref, known);
        return `${ref}: ${clip(oneLine(outcome.write ? outcome.text : ''), CELL_SHOWN)}`;
      }),
    ...added
      .filter((extra) => outcomeOf(run, extra.id, known).write)
      .map((extra) => `${extra.id} (new row after ${extra.row!.after}): ${clip(oneLine(extra.text), CELL_SHOWN)}`),
  ];
  return lines.length ? ['Decided rows, shown by the filled table:', ...lines] : [];
}

/** The facts of a chapter: its entries one per line, and the tables that can be filled from the list. */
export function factsText(
  run: ManualRun,
  module: ManualModule,
  owed: readonly string[],
  known: ReadonlyMap<string, Difference>,
  mark: string
): string {
  const rowsOfTable = (table: DetailTable) => owed.filter((ref) => ref.startsWith(`${table.id}:`));
  const inTables = new Set(run.extras.filter((extra) => extra.row).map((extra) => extra.id));
  return [
    'Entries to write (each once, by its ref in covers):',
    ...owed.filter((ref) => !ref.includes(':') && !inTables.has(ref)).map((ref) => factLine(run, ref, known, mark)),
    ...module.tables.flatMap((id) => {
      const table = tableOf(run, id);
      if (!table) return [];
      const refs = rowsOfTable(table);
      const shown = table.rows.filter((row) => refs.slice(0, TABLE_ROWS_SHOWN).includes(row.ref));
      return [
        '',
        `Table ${id} "${table.title}": ${refs.length} rows to show${refs.length ? ` (${refs[0]} to ${refs.at(-1)})` : ''}`,
        `ref | ${table.columns.join(' | ')}`,
        ...shown.map((row) => rowLine(row.ref, row.cells)),
        ...(refs.length > shown.length ? ['…'] : []),
        ...gapsIn(table, refs),
        ...decidedRows(run, table, refs, known),
      ];
    }),
  ].join('\n');
}

export function writeText(
  unit: string,
  chapter: Chapter,
  module: ManualModule,
  template: string,
  facts: string,
  position: string,
  mark: string
): string {
  const deeper = '#'.repeat(chapter.level + 1);
  return [
    `Unit ${unit} (${position}): write chapter ${chapterLabel(chapter)} (module "${module.name}").`,
    '',
    'What the template has there (for another product: take its structure, wording and language, never its values):',
    template,
    '',
    facts,
    '',
    `Submit with unit "${unit}" and data:`,
    '{"markdown": "...", "tables": {"events": {"from": "T3", "columns": [{"title": "Code", "from": "<column of T3>"}, {"title": "Name", "values": {"T3:4": "<text>"}}], "rows": ["T3:4-40"], "like": 1}}, "covers": ["R12", "R14-R20"], "left_out": [{"ref": "R13", "why": "..."}]}',
    `- markdown: ${deeper} and deeper headings without numbers (the chapter's own heading stays), paragraphs, "- " lists, small | tables |, **bold**. "Table: <caption>" above a table and "Figure: <caption>" below a figure, without numbers.`,
    '- {{table:events}} alone on a line puts in a table filled from the list. Never copy its rows yourself. A column comes from the list (from), or from values with a text per ref, for example a translation. With both, values only replaces the cells of the refs it names. rows limits it, like is the template table of this chapter it should look like.',
    '- {{figure:1}} alone on a line keeps picture 1 of the template chapter, and {{keep_table:1}} its whole table 1, for example a table of icons with pictures. Keep one only when it is right for this product.',
    '- "merge": true on a column joins equal cells below each other, for example the names of groups.',
    '- Readers are users of the product: no function names, file names, macros or keys. Do not state what no entry and no code you read says.',
    `- What the entries above say is decided: state it as plain fact. Say nothing about the requirement list, the code, what was checked, or that something is to be confirmed. Only an entry that is NOT DECIDED is marked ${mark}.`,
    '- covers lists the entries the text presents (rows of filled tables count by themselves). left_out is for entries a user does not need, with the reason.',
  ].join('\n');
}

/** An update: modules and tables that are new in the list, and chapters that are to be written now. */
export function placeText(run: ManualRun, word: WordFile, open: readonly string[]): string {
  const labels = new Map(word.chapters.map((chapter) => [chapter.id, chapterLabel(chapter)]));
  return [
    'Unit place: the requirement list has something new that no chapter takes yet:',
    problemsText(open),
    '',
    'The modules of this manual:',
    ...run.plan.modules.map(
      ({ name, from, tables, chapter }) =>
        `- "${name}": chapter ${chapter} ${labels.get(chapter) ?? ''}; from ${from.join(', ') || '(none)'}; tables ${tables.join(', ') || '(none)'}`
    ),
    '',
    'Chapters of the template:',
    ...word.chapters
      .filter((chapter) => chapter.level <= 2)
      .map((chapter) => `${'  '.repeat(chapter.level - 1)}- ${chapter.id} ${chapterLabel(chapter)}`),
    '',
    'Submit with unit "place" and data: a module with the name of one above only gets more from and tables; a new one also needs its chapter.',
    '{"modules": [{"name": "Events", "from": ["<module of the list>"], "tables": ["T9"]}, {"name": "<new>", "from": ["..."], "tables": [], "chapter": "C8"}], "not_covered": [{"from": ["<module of the list>"], "tables": [], "why": "..."}], "no_entries": [{"chapter": "C4", "why": "..."}]}',
  ].join('\n');
}

export const problemsText = (problems: readonly string[], shown = 30): string =>
  [
    ...problems.slice(0, shown).map((problem) => `- ${problem}`),
    ...(problems.length > shown ? [`- … ${problems.length - shown} more`] : []),
  ].join('\n');

/** What the second reader gets: the chapter as written, and what it may say. */
export function reviewText(unit: string, chapter: Chapter, markdown: string, facts: string): string {
  return [
    `Unit ${unit}: read chapter ${chapterLabel(chapter)} of a user manual that somebody else wrote. You only read; never write files or change code.`,
    '',
    'The chapter ({{table:...}} and {{figure:...}} are filled in by the program and are not your concern):',
    '<<<',
    markdown,
    '>>>',
    '',
    'What it is based on:',
    facts,
    '',
    'Look for sentences that a user of the product would be misled by: a value, unit, condition or order that the entries do not say or say otherwise; an entry told wrongly or in half; a contradiction in the chapter; a function name, file name or macro; a remark that is not for the reader, about the requirement list, the code, or what was checked or is to be confirmed (an entry that is NOT DECIDED is marked on purpose); a sentence that cannot be understood. Look into the code when an entry and the text can both be read in more than one way. Style is not your concern.',
    '',
    `Submit with unit "${unit}" and data (an empty list when all is right):`,
    '{"problems": [{"quote": "<the words from the chapter, exactly>", "why": "<what is wrong, and what the entry or the code says, with its ref or file:line>"}]}',
  ].join('\n');
}

/** What the plan leaves out of the manual on purpose: modules of the list and detail tables by name. */
export const notCovered = (run: ManualRun): { modules: string[]; why: string }[] =>
  (run.plan.not_covered ?? []).map(({ from, tables = [], why }) => ({
    modules: [...from, ...tables.map((id) => run.list.tables.find((table) => table.id === id)?.title ?? id)],
    why,
  }));

/** Entries without a module: nothing tells which chapter they belong to, so the user has to hear of them. */
export const namelessOf = (run: ManualRun): string[] =>
  run.list.items
    .filter((item) => !item.module.trim() && item.supported !== false && !item.struck)
    .map(({ ref, title }) => clip(oneLine(`${ref} ${title}`), 60));
