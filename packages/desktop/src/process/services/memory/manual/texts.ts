/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What the `manual_run` tool answers an agent, as plain text. */

import type { BuiltinLanguage, TemplateChapter } from '@/common/types/todo/docStandards';
import { itemsOf, rowsFor, tableOf, type CheckUnit } from './checks';
import { guideFacts, NOT_FOR_CUSTOMERS, questionsText } from './checks/guides/texts';
import { restPlacesText, whereText, type WhereToLook } from './checks/where';
import { outcomeOf, requirementText, type Difference } from './confirmation';
import { typeNames } from './checks/variants';
import { compactRefs, tickColumns } from './list';
import { coverTexts, type Chapter, type WordFile } from './office/template';
import type { FilledTable } from './office/word';
import {
  DETAILS,
  isFromCode,
  type ChapterGuide,
  type CheckResult,
  type DetailTable,
  type ManualModule,
  type ManualRun,
  type RecheckReason,
  type RequirementItem,
  type RequirementList,
} from './types';

const CELL_SHOWN = 160;
const REQUIREMENT_SHOWN = 1200;
/** Rows of a detail table shown to the one who answers the checklist. */
const KNOWN_ROWS = 60;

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

/** Names of modules are compared without case. */
export const isAmong = (names: readonly string[], name: string): boolean =>
  names.some((entry) => entry.trim().toLowerCase() === name.trim().toLowerCase());

const SOURCE_TEXT: Record<TemplateChapter['source'], string> = {
  generated: 'WRITE',
  by_hand: 'a person fills it in',
  fixed: 'stays',
};

/** Its tick columns by what they mean. */
function ticksText(table: DetailTable): string {
  const { types, facts } = tickColumns([table]);
  return [
    types.length ? `; ticked for the types of the product that have the row: ${types.join(', ')}` : '',
    facts.length ? `; ticked where it holds for the row: ${facts.join(', ')}` : '',
  ].join('');
}

/** What the cover has to replace, for a plan. */
const coverSurvey = (word: WordFile): string[] => [
  'Texts on its cover and in its page headers and footers (put those that name its product or version in cover, and every blank such as 【产品名称】 or [Product name] that you can fill in; the manual is for all types, so the product is not called by the name of one of them):',
  ...coverTexts(word).map((text) => `- ${clip(text, 120)}`),
];

const chaptersSurvey = (word: WordFile, sources: readonly TemplateChapter[]): string[] => {
  const labelled = sources.some((chapter) => chapter.source !== 'fixed');
  const sourceOf = (id: string): string => {
    const found = sources.find((chapter) => chapter.id === id);
    return !labelled || !found || found.inherited ? '' : `: ${SOURCE_TEXT[found.source]}`;
  };
  return [
    `Chapters of the template${labelled ? ', with what the document standards say about them' : ''}:`,
    ...word.chapters
      .filter((chapter) => chapter.level <= 2)
      .map(
        (chapter) => `${'  '.repeat(chapter.level - 1)}- ${chapter.id} ${chapterLabel(chapter)}${sourceOf(chapter.id)}`
      ),
  ];
};

/** A checklist to plan with: the chapter of the template whose title speaks of it. */
export type SurveyGuide = { name: string; chapter?: Chapter };

/** The survey of a manual without a requirement list: the checklists take the place of its modules. */
export function codeSurveyText(
  guides: readonly SurveyGuide[],
  word: WordFile,
  build: string | null,
  sources: readonly TemplateChapter[],
  builds: readonly string[] = [],
  only: readonly string[] = []
): string {
  const own = only.filter((name) => !guides.some((guide) => isAmong([guide.name], name)));
  const wanted = [...guides.filter(({ name }) => only.length === 0 || isAmong(only, name)), ...own.map(asGuide)];
  const marked = sources.some(({ source }) => source === 'generated');
  return [
    'There is no requirement list: the manual is written from the code alone. For every chapter, checklists say what its readers want to know, and the code answers them.',
    '',
    only.length > 0
      ? 'The user only wants these now. Every chapter you do not name is left out:'
      : 'Checklists, each with the chapter whose title speaks of it:',
    ...wanted.map(({ name, chapter }) => `- ${name}${chapter ? `: ${chapter.id} ${chapterLabel(chapter)}` : ''}`),
    '',
    ...chaptersSurvey(word, sources),
    '',
    ...coverSurvey(word),
    '',
    build
      ? `Configured build: ${build}. Evidence is checked against what it compiles.`
      : builds.length
        ? `This project has ${builds.length} Keil or IAR targets: ${builds.join('; ')}. When the task names one, give it in data as "build": "<the target, as named here>": evidence is then checked against what it compiles.`
        : 'No build is configured in Woody for this project, so nothing can tell which #if branches are compiled.',
    '',
    'One manual is written for all types (models) of the product, and says where they differ. Never ask which type it is for, and never plan one manual for each. "types" is only for names a customer knows, such as those on the nameplate, never for the names of builds, folders or macros; leave it empty when in doubt.',
    'Look into the code only as far as this plan needs it: what the product is called, and whether it has such a thing at all. Then start, without list, with data:',
    '{"types": [], "output": "<full path>.docx", "modules": [{"name": "Events and alarms", "from": ["<names above>"], "chapter": "C7"}], "cover": [{"from": "<text on the template cover or page header>", "to": "<text for this product>"}]}',
    `One module for each chapter to write${marked ? ', of those marked WRITE' : ''}; from has the names above that belong in it, one or several. A name without a chapter goes in the one that fits best${marked ? ', such as one for other functions' : ''}.`,
    ...(only.length > 0
      ? ['Leave out "not_covered" and "no_entries".']
      : [
          'What the product does not have at all, such as prepayment, goes in "not_covered": [{"from": ["<name above>"], "why": "..."}]. A chapter marked WRITE that nothing above is about, such as an appendix with data objects, goes in "no_entries": [{"chapter": "C4", "why": "..."}].',
          'When the user only wants some of it for now, add "only": ["<name above, or an area in their words>"], and name it in from too: everything else is left out then, and needs no word in "not_covered" or "no_entries".',
        ]),
  ].join('\n');
}
const asGuide = (name: string): SurveyGuide => ({ name });

export function surveyText(
  list: RequirementList & { candidates: string[] },
  word: WordFile,
  build: string | null,
  sources: readonly TemplateChapter[],
  /** Keil and IAR targets to choose from. */
  builds: readonly string[] = [],
  /** The only modules the user wants now; empty for all. */
  only: readonly string[] = []
): string {
  const modules = new Map<string, { yes: number; no: number; unclear: number }>();
  for (const item of list.items) {
    if (only.length > 0 && !isAmong(only, item.module)) continue;
    const counts = modules.get(item.module) ?? { yes: 0, no: 0, unclear: 0 };
    if (item.supported === null) counts.unclear++;
    else if (item.supported) counts.yes++;
    else counts.no++;
    modules.set(item.module, counts);
  }
  return [
    `Main sheet: ${list.sheet}, ${list.items.length} entries.${list.candidates.length > 1 ? ` Other sheets that could be the main one: ${list.candidates.filter((name) => name !== list.sheet).join(', ')} (give sheet to choose).` : ''}`,
    '',
    ...(only.length > 0
      ? ['The user only wants these modules now. The others, and every chapter you do not name, are left out.']
      : []),
    'Modules (supported / not supported / not said):',
    ...[...modules].map(([name, counts]) => `- ${name || '(empty)'}: ${counts.yes} / ${counts.no} / ${counts.unclear}`),
    '',
    'Detail tables:',
    ...list.tables.map(
      (table) =>
        `- ${table.id} ${table.sheet}${table.title === table.sheet ? '' : ` > ${clip(table.title, 60)}`}: ${table.rows.length} rows; columns ${table.columns.map((column) => clip(column, 40)).join(' | ')}${ticksText(table)}`
    ),
    '',
    ...chaptersSurvey(word, sources),
    '',
    ...coverSurvey(word),
    '',
    build
      ? `Configured build: ${build}. Evidence is checked against what it compiles.`
      : builds.length
        ? `This project has ${builds.length} Keil or IAR targets: ${builds.join('; ')}. Ask the user which one to check the code against, unless the task says so, and give it in data as "build": "<the target, as named here>". Evidence is checked against what it compiles.`
        : 'No build is configured in Woody for this project, so nothing can tell which #if branches are compiled. Ask the user to choose the variant and press Configure in the CMake panel first; go on without it only when they say so.',
    '',
    'One manual is written for all types (models) of the product, and says where they differ. Never ask which type it is for, and never plan one manual for each.',
    'Next: ask the user which build variant the code is checked against, unless the task says so. Then start with data ("types" only for types of the product that no column above stands for, by the names readers know; leave it out otherwise):',
    '{"types": [], "output": "<full path>.docx", "modules": [{"name": "Events", "from": ["<module names of the list>"], "tables": ["T1"], "chapter": "C7"}], "cover": [{"from": "<text on the template cover or page header>", "to": "<text for this product>"}, {"from": "<model name>", "to": "<model name>", "everywhere": true}]}',
    'Every module of the list with supported entries belongs in from of one of your modules. When the manual has no place for one, say so in "not_covered": [{"from": ["<module of the list>"], "tables": ["T9"], "why": "..."}]: the user sees it. The same holds for the detail tables.',
    ...(only.length > 0
      ? [
          `Give each module above the chapter${sources.some(({ source }) => source === 'generated') ? ' marked WRITE' : ''} it belongs in, with the detail tables that are about it. All other tables go together in one entry of "not_covered". Leave out "no_entries".`,
        ]
      : [
          'When the user only wants some modules for now, add "only": ["<module of the list>"]: the other modules and all other chapters are left out then, and need no word in "not_covered" or "no_entries".',
        ]),
    ...(only.length === 0 && sources.some((chapter) => chapter.source === 'generated')
      ? [
          'Write exactly the chapters marked WRITE, one module each. One the list has nothing for goes in "no_entries": [{"chapter": "C4", "why": "..."}] and stays as the template has it; it is left out when the template only has a guide for its writer there.',
        ]
      : []),
    only.length > 0
      ? 'One module per chapter to write.'
      : 'One module per chapter to write. Every other chapter stays as the template has it, with its text and values: name the chapters that describe the other product to the user, so that nobody takes them for this one. everywhere replaces a text in those chapters too; use it for a product or model name, never for a value.',
  ].join('\n');
}

const RECHECK_TEXT: Record<RecheckReason, string> = {
  new: 'new in the list',
  list: 'the list says something else now',
  code: 'the code behind it may have changed',
  open: 'not answered yet',
  types: 'the manual is for all types of the product now: see which of them have it, and where they differ',
};

const detailLines = (result: CheckResult | undefined): string[] =>
  DETAILS.flatMap((name) => (result?.details?.[name] ? [`${name}: ${result.details[name]}`] : []));

/** Why an entry is looked at again, and what was known about it. */
function earlierText(run: ManualRun, ref: string): string {
  const reason = run.update?.recheck[ref];
  if (!reason) return '';
  const { result, requirement } = run.update!.before[ref] ?? {};
  const cells = Object.entries(result?.cells ?? {}).map(([column, value]) => `${column}: ${value}`);
  const details = detailLines(result).join(' / ');
  const { file, line, seen } = result?.evidence[0] ?? {};
  return [
    ` [${RECHECK_TEXT[reason]}`,
    reason === 'list' && requirement ? `; it said: ${clip(oneLine(requirement), CELL_SHOWN * 2)}` : '',
    result
      ? `; earlier answer: ${[result.verdict, clip(oneLine([result.value, ...cells, result.note].filter(Boolean).join(' / ')), CELL_SHOWN * 2)].filter(Boolean).join(', ')}`
      : '',
    details ? `; for the reader: ${clip(oneLine(details), CELL_SHOWN * 4)}` : '',
    file ? ` (${file}:${line} ${clip(seen ?? '', 80)})` : '',
    ']',
  ].join('');
}

const REPORTED_SHOWN = 60;
const CHANGES_SHOWN = 60;
const ASKED_SHOWN = 80;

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
    isFromCode(run.plan)
      ? 'This code is new or changed since the manual was written. Look only for functions a customer would notice that are new in it: what the checklists asked before is looked at again in other units. For a macro, look at what it switches or sets. Submit {"extra": []} when there is nothing.'
      : 'This code is new or changed since the manual was written. Look only for what a user of the product would notice and the list does not have; the entries of the list are checked in other units. For a macro, look at what it switches or sets. Submit {"extra": []} when there is nothing.',
    `{"extra": [{"module": "<one of: ${run.plan.modules.map(({ name }) => name).join(', ')}>", "title": "...", "text": "<for the reader of the manual>", "evidence": [{"file": "src/a.c", "line": 12, "seen": "<text on that line>"}]}]}`,
    ...(unsupported.length ? ['When it is one of the entries the list calls not supported, also give its "ref".'] : []),
    ...(run.plan.only
      ? ['This manual is only about the modules named there: leave out what belongs to none of them.']
      : []),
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

/** Asked once for the whole manual: what the checklists of its chapters did not ask about. */
function restText(run: ManualRun, { id, rest }: CheckUnit): string[] {
  const modules = run.plan.modules.filter(({ chapter }) => rest.includes(chapter));
  return [
    'Every chapter has its answers. This is asked once for all of them: what else does this build have that a customer sees, operates or sets, that belongs in one of these chapters, and that their checklists did not ask about? What you report goes in the manual; what is told already does not come again. Submit {"extra": []} when there is nothing.',
    ...(run.plan.only ? ['This manual is only about these chapters: leave out what belongs to none of them.'] : []),
    '',
    'The chapters, with what was asked and answered:',
    ...modules.map(({ name, chapter }) => {
      const asked = (run.guides?.[chapter]?.questions ?? []).map(({ text }) => clip(oneLine(text), ASKED_SHOWN));
      return `- ${name}: ${asked.join('; ')}`;
    }),
    ...reportedText(run),
    '',
    `Submit with unit "${id}" and data:`,
    `{"extra": [{"module": "<one of: ${modules.map(({ name }) => name).join(', ')}>", "title": "...", "text": "...", "evidence": [{"file": "src/a.c", "line": 12, "seen": "<text on that line>"}]}]}`,
    '- title and text: words for the manual, without files, line numbers or names from the code. text says what it is for, when it takes effect, and how it is operated or set, with its default and range.',
    `- Leave out what customers have no use for (${NOT_FOR_CUSTOMERS}), what is about nothing but the hardware, and what this build never does.`,
    ...(run.plan.shared
      ? ['- types: ["<type>"], names the types of the product that have it when not all of them do.']
      : []),
    'seen is compared with the file, and the line must be compiled in this build.',
  ];
}

/** What the checked entries of a module say, in short, for the one who answers its checklist. */
const knownOf = (run: ManualRun, module: ManualModule): string[] => [
  ...itemsOf(run, module).flatMap(({ ref, title, requirement }) => {
    const result = run.results[ref];
    const isThere = result?.verdict === 'match' || result?.verdict === 'differs';
    return isThere
      ? [`${ref} ${title}: ${oneLine([result.value || requirement, ...detailLines(result)].join(' / '))}`]
      : [];
  }),
  ...run.extras
    .filter((extra) => extra.module === module.name)
    .map(({ id, title, text }) => `${id} ${title}: ${oneLine(text)}`),
  ...module.tables.flatMap((id) => {
    const table = tableOf(run, id);
    if (!table) return [];
    const rows = rowsFor(run, table).flatMap(({ ref, cells }) => {
      const result = run.results[ref];
      if (result?.verdict !== 'match' && result?.verdict !== 'differs') return [];
      return [
        rowLine(
          ref,
          table.columns.map((column, at) => result.cells?.[column] ?? cells[at] ?? '')
        ),
      ];
    });
    const shown = rows.slice(0, KNOWN_ROWS);
    return [
      `Table ${id} ${table.title}: ${table.columns.join(' | ')}`,
      ...shown,
      ...(rows.length > shown.length ? [`… and ${rows.length - shown.length} more rows like these`] : []),
    ];
  }),
];

const ELSEWHERE_SHOWN = 60;
const ELSEWHERE_CHARS = 60;
/** The entries of a module that are in other pieces: whoever does this one would take them for something new. */
function elsewhereText(run: ManualRun, { module, refs }: CheckUnit): string[] {
  const others = itemsOf(run, module).filter((item) => !refs.includes(item.ref) && !item.struck);
  if (others.length === 0) return [];
  const names = others.slice(0, ELSEWHERE_SHOWN).map(({ title }) => clip(oneLine(title), ELSEWHERE_CHARS));
  return [
    `Other entries of this module, checked in pieces of their own, maybe at this moment. The list has them, so they are no extra: ${names.join('; ')}${others.length > names.length ? ' …' : ''}`,
  ];
}

export function checkText(
  run: ManualRun,
  unit: CheckUnit,
  build: string | null,
  position: string,
  where: WhereToLook,
  spoken?: BuiltinLanguage
): string {
  const items = run.list.items.filter((item) => unit.refs.includes(item.ref));
  const table = unit.refs.length && !items.length ? tableOf(run, unit.refs[0].split(':')[0]) : undefined;
  const answered = unit.refs.filter((ref) => run.results[ref]);
  const open = new Set(unit.refs.filter((ref) => !run.results[ref]));
  const head = [
    `Unit ${unit.id} (${position}): ${unit.places.length ? 'look through changed code' : !unit.module.chapter ? 'what else there is' : `check module "${unit.module.name}" against the code`}. ${build ? `Build: ${build}.` : 'The compile status is unknown: no build is configured.'}`,
    // The configured build needs no name; a target of a Keil or IAR project does.
    ...(run.plan.build ? [`Give compile_status "build": "${run.plan.build}".`] : []),
    ...(run.plan.wishes ? [`What the user asked for this manual: ${oneLine(run.plan.wishes)}`] : []),
    ...(answered.length && open.size ? [`${answered.length} entries of this unit are already answered.`] : []),
  ];
  if (unit.extras.length || unit.places.length) return [...head, ...updateText(run, unit)].join('\n');
  if (unit.questions.length) {
    const questions = questionsText(run, unit, knownOf(run, unit.module), spoken);
    return [...head, ...questions, ...whereText(run, unit, where)].join('\n');
  }
  if (unit.rest.length) return [...head, ...restText(run, unit), ...restPlacesText(run, unit, where)].join('\n');
  if (unit.unsupported.length) {
    return [
      ...head,
      'The list says that these are NOT supported. Look whether the build has them after all, and report only those that it has, in extra with their ref. Submit {"extra": []} when there are none.',
      '',
      ...unit.unsupported.map((ref) => {
        const { title, text } = requirementText(run, ref);
        return `${ref} ${title}${text && text !== title ? ` | ${clip(oneLine(text), 300)}` : ''}`;
      }),
      ...whereText(run, unit, where),
    ].join('\n');
  }
  return [
    ...head,
    ...(table
      ? [
          `Rows of ${table.id} "${table.title}" (sheet ${table.sheet}). Find the table or list in the code that they come from and compare row by row.`,
          ...rowMarksText(table, run.plan.types),
          ...typeMarksText(run, table),
          '',
          `ref | ${table.columns.join(' | ')}`,
          ...table.rows
            .filter((row) => open.has(row.ref))
            .map((row) => rowLine(row.ref, row.cells) + earlierText(run, row.ref)),
        ]
      : ['', ...items.filter((item) => open.has(item.ref)).map((item) => itemLine(item) + earlierText(run, item.ref))]),
    '',
    `Submit with unit "${unit.id}" and data:`,
    table
      ? '{"results": [{"refs": ["T3:4"], "verdict": "match", "evidence": [{"file": "src/a.c", "line": 12, "seen": "<text on that line>"}]}], "extra": []}'
      : '{"results": [{"refs": ["R12"], "verdict": "match", "details": {"purpose": "...", "default": "30 s", "range": "5 to 60 s"}, "evidence": [{"file": "src/a.c", "line": 12, "seen": "<text on that line>"}]}], "extra": []}',
    'refs takes ranges ("T3:4-40") when one verdict and the same evidence hold for all of them. Verdicts:',
    '- match: the code does what the entry says. Give evidence.',
    '- differs: it does something else. Give evidence and value: what it does, in full, as the manual would say it. Remarks for the user, such as what you could not verify, go in note. For a table row cells {"<column>": "<value in the code>"} for each column that differs.',
    '- absent: the entry says that the product does NOT have something ("not supported", "none"), and the build does not have it. Give evidence of what switches it off, or searched.',
    '- not_built: the entry asks for it and the code is there, but this build leaves it out. Give evidence.',
    '- missing: not found. Give searched (at least two names or texts).',
    '- cannot_tell: give note with what is missing to tell. The manual then has the text of the list, and the user is told of it.',
    ...(table
      ? []
      : [
          'details, with match and differs: the manual is written from them, so read the code around the entry and give what a user of the product needs to know, in full words and units and without names from the code:',
          '  purpose: what it is good for; default: the value it leaves the factory with; range: what can be set, with the step or the choices; operation: how the user does or sets it, each key, menu or command in order, and what the display shows; conditions: when it starts and ends, and what it depends on or is blocked by; result: what the user sees or finds recorded afterwards.',
          ...(run.plan.shared
            ? [
                '  by_type: what is not the same for all types of the product, each named, such as "<type>: 5 s; <type>: 8 s"; left out when nothing differs.',
              ]
            : []),
          '  Give only what the code says, and add evidence for each value; leave out a name nothing is known about, and never guess. {} when the code says nothing beyond the entry.',
        ]),
    ...(unit.refs.some((ref) => run.update?.before[ref]?.result)
      ? [
          '- unchanged: you looked at the code, and the earlier answer still holds word for word for the entry as it is now. Give evidence at its place now; value, cells, details and note stay. The user is then not told of it again.',
        ]
      : []),
    ...typesText(run, table),
    `extra: what the build has, a user would notice, and the list does not mention. It goes in the manual, so leave out what a customer has no use for: ${NOT_FOR_CUSTOMERS}. Give {"title", "text" (for the reader of the manual: what it does, how it is operated, its default and range), "evidence"}. When it is a row that a detail table lacks, also "row": {"after": "<ref of the row it belongs after>", "cells": {"<column>": "<value>"}} with every column a reader needs.`,
    ...elsewhereText(run, unit),
    ...reportedText(run, unit.module.name),
    'value, cells, details, title and text are words for the manual: no file, line number, function, variable or macro in them. Those go in evidence and note only.',
    'seen is compared with the file, and the line must be compiled in this build. compile_status tells what is compiled and what a macro is worth.',
    ...whereText(run, unit, where),
  ].join('\n');
}

/** How to tell what only some types of the product have. */
function typesText({ plan }: ManualRun, table?: DetailTable): string[] {
  if (!plan.shared) return [];
  const ticked = table?.marks.filter((column) => plan.types.includes(column)) ?? [];
  return [
    `One manual is written for all types of the product${plan.types.length ? `: ${plan.types.join(', ')}` : ''}. Its readers have to be told what holds for which type, so look for differences between them: conditions in the code (#if, or a check while it runs) for the type, the wiring or the model.`,
    '- The build is the code of one type. What it leaves out by a condition that stands for another type is in the product all the same: it is a match or differs, and you may cite that line. not_built is for what no type has.',
    ticked.length
      ? '- The columns of the types say which of them have the row. When the code says otherwise, the verdict is differs, with a √ or × in cells for each of these columns that is wrong.'
      : `- types: ["<type>"${plan.types.length ? ', one or more of the names above' : ', in words a customer knows, always the same ones, never the name of a build, a folder or a macro'}], beside verdict, names those that have it when not all of them do. Leave it out when all have it. An extra takes types too.`,
  ];
}

/** What the columns of the types say about the rows of a table. */
const typeMarksText = ({ plan }: ManualRun, table: DetailTable): string[] => {
  const columns = plan.shared ? table.marks.filter((column) => plan.types.includes(column)) : [];
  return columns.length ? [`${columns.join(', ')}: a tick means that this type of the product has the row.`] : [];
};

/** What ticks about a row mean; nobody writes a cross where one is missing. */
function rowMarksText(table: DetailTable, types: readonly string[]): string[] {
  const marks = tickColumns([table]).facts.filter((column) => !types.includes(column));
  return marks.length
    ? [
        `${marks.join(', ')}: a tick means yes, an empty cell no. This is about the row, so it counts like its other cells.`,
      ]
    : [];
}

/** Where the writer can look for more: a place in each file, as the first is often only a constant. */
const codePlaces = (result: CheckResult | undefined): string => {
  const places = new Map<string, string>();
  for (const { file, line } of result?.evidence ?? []) if (!places.has(file)) places.set(file, `${file}:${line}`);
  return places.size > 0 ? `for you to look up: ${[...places.values()].slice(0, 3).join(', ')}` : '';
};

const onlyText = (types: readonly string[] | undefined): string => (types ? `ONLY FOR ${types.join(', ')}` : '');

const factLine = (run: ManualRun, ref: string, known: ReadonlyMap<string, Difference>): string => {
  const outcome = outcomeOf(run, ref, known);
  if (!outcome.write) return '';
  const { title } = requirementText(run, ref);
  const notes = run.list.items.find((item) => item.ref === ref)?.notes ?? '';
  const result = run.results[ref];
  return [
    `${ref} ${title}: ${oneLine(outcome.text)}`,
    notes ? `notes: ${oneLine(notes)}` : '',
    result?.verdict === 'match' && result.value ? `value: ${oneLine(result.value)}` : '',
    onlyText(outcome.types),
    ...detailLines(result).map(oneLine),
    codePlaces(result),
  ]
    .filter(Boolean)
    .join(' | ');
};

const TABLE_ROWS_SHOWN = 3;

/** Cells the list left empty in a column that is filled everywhere else. */
function gapsIn(table: DetailTable, refs: readonly string[]): string[] {
  const rows = table.rows.filter((row) => refs.includes(row.ref));
  const gaps = table.columns.flatMap((column, index) => {
    if (table.marks.includes(column)) return [];
    const empty = rows.filter((row) => !row.cells[index]);
    return empty.length > 0 && empty.length <= rows.length / 10
      ? [`${column}: ${empty.map(({ ref }) => ref).join(', ')}`]
      : [];
  });
  return gaps.length ? [`Empty in the list, give values for them when you show the column: ${gaps.join('; ')}`] : [];
}

/** Rows that only some types of the product have, by these types. */
function typeRowsText(
  run: ManualRun,
  table: DetailTable,
  refs: readonly string[],
  known: ReadonlyMap<string, Difference>
): string[] {
  const added = run.extras.filter((extra) => extra.row?.after.startsWith(`${table.id}:`)).map(({ id }) => id);
  const groups = new Map<string, string[]>();
  for (const ref of [...refs, ...added]) {
    const outcome = outcomeOf(run, ref, known);
    const only = outcome.write ? (outcome.types ?? null) : null;
    if (only) groups.set(only.join(', '), [...(groups.get(only.join(', ')) ?? []), ref]);
  }
  if (groups.size === 0) return typeMarksText(run, table);
  const all = table.rows.map(({ ref }) => ref);
  return [
    `Not all types of the product have every row: ${[...groups]
      .map(([types, own]) => `only ${types}: ${compactRefs(own, [...all, ...added]).join(', ')}`)
      .join('; ')}. Show it with a column {"title": "<such as Model>", "types": true}, which the program fills in.`,
  ];
}

/** Rows that are not as the list has them; the filled table shows it, except where no column does. */
function decidedRows(
  run: ManualRun,
  table: DetailTable,
  refs: readonly string[],
  known: ReadonlyMap<string, Difference>
): string[] {
  const added = run.extras.filter((extra) => extra.row?.after.startsWith(`${table.id}:`));
  const lines = [
    ...refs
      .filter((ref) => known.has(ref))
      .map((ref) => {
        const outcome = outcomeOf(run, ref, known);
        return `${ref}: ${clip(oneLine(outcome.write ? outcome.text : ''), CELL_SHOWN)}`;
      }),
    ...added
      .filter((extra) => outcomeOf(run, extra.id, known).write)
      .map((extra) => `${extra.id} (new row after ${extra.row!.after}): ${clip(oneLine(extra.text), CELL_SHOWN)}`),
  ];
  return lines.length ? ['Rows that are not as the list has them, shown by the filled table:', ...lines] : [];
}

/** The facts of a chapter: its entries one per line, and the tables that can be filled from the list. */
/** What the user keeps out of the manual although the product has it: other chapters must not tell it either. */
function unwanted(run: ManualRun, known: ReadonlyMap<string, Difference>): string[] {
  const lines = [...known.values()]
    .filter(({ ref, suggested }) => suggested !== 'omit' && run.decisions?.[ref]?.choice === 'omit')
    .map(({ title, actual }) => `- ${title}: ${clip(actual, 200)}`);
  return lines.length
    ? [
        'The user wants these nowhere in the manual, though the product has them. Do not tell them here either, even where an answer or an entry speaks of them:',
        ...lines,
        '',
      ]
    : [];
}

export function factsText(
  run: ManualRun,
  module: ManualModule,
  owed: readonly string[],
  known: ReadonlyMap<string, Difference>
): string {
  const rowsOfTable = (table: DetailTable) => owed.filter((ref) => ref.startsWith(`${table.id}:`));
  const inTables = new Set(run.extras.filter((extra) => extra.row).map((extra) => extra.id));
  const guide = run.guides?.[module.chapter];
  const alone = owed.filter((ref) => !ref.includes(':') && !inTables.has(ref));
  const lines = (guide?.questions ?? []).map((question) => {
    const decision = known.has(question.id) ? run.decisions?.[question.id] : undefined;
    return {
      ...question,
      answers: run.answers?.[question.id] ?? [],
      decided: decision?.choice === 'value' ? decision.value : '',
    };
  });
  return [
    ...unwanted(run, known),
    ...(guide ? guideFacts(guide, lines) : []),
    ...(alone.length || !isFromCode(run.plan) ? ['Entries to write (each once, by its ref in covers):'] : []),
    ...alone.map((ref) => factLine(run, ref, known)),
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
        ...rowMarksText(table, run.plan.types),
        ...typeRowsText(run, table, refs, known),
        ...gapsIn(table, refs),
        ...decidedRows(run, table, refs, known),
      ];
    }),
  ].join('\n');
}

/** Sections shown of each other chapter; the rest of a long one says little more about it. */
const SECTIONS_SHOWN = 10;

/** What the other chapters tell: their sections, or the modules of one not written yet. */
export function otherChapters(run: ManualRun, own: ManualModule, chapters: ReadonlyMap<string, Chapter>): string[] {
  const lines = run.plan.modules.flatMap(({ chapter: id, name, from }) => {
    const chapter = chapters.get(id);
    if (!chapter || id === own.chapter) return [];
    const sections = [...(run.written[id]?.markdown ?? '').matchAll(/^#+\s+(.+)$/gm)].map(([, title]) => title.trim());
    const about = sections.length ? sections.slice(0, SECTIONS_SHOWN) : [...new Set([name, ...from])];
    return [`- ${chapterLabel(chapter)}: ${about.join('; ')}`];
  });
  return lines.length ? ['Other chapters of this manual, and what they are about:', ...lines, ''] : [];
}

const TERMS_SHOWN = 80;
/** Read from the chapters that stay, to hear how the manual speaks. */
const SAMPLE_CHARS = 1500;

/** The words the manual has for things so far, and the beginning of the chapters that stay. */
export function wordsSoFar(run: ManualRun, own: ManualModule, sample: string): string[] {
  const others = run.plan.modules.filter(({ chapter }) => chapter !== own.chapter);
  const terms = [...new Set(others.flatMap(({ chapter }) => run.written[chapter]?.terms ?? []))];
  return [
    ...(terms.length
      ? [`Words the other chapters use; call the same things exactly so: ${terms.slice(0, TERMS_SHOWN).join(', ')}`, '']
      : []),
    ...(sample
      ? [
          'From the chapters that stay as they are; the product, its parts and its covers are called here as they are there:',
          clip(sample, SAMPLE_CHARS),
          '',
        ]
      : []),
  ];
}

/** For a manual of only some modules: which chapters its file has, by label. */
export const onlyChapters = (run: ManualRun, own: readonly string[]): string[] =>
  run.plan.only
    ? [
        `The file only has ${own.join(', ')}. No other chapter of the template is in it, so point to none of them, neither with {{ref:...}} nor in words such as "see the chapter on safety": what the reader has to know from there is said here in a sentence.`,
        '',
      ]
    : [];

/** What the user asks of every manual, in their words. */
const rulesText = (rules: string): string[] =>
  rules ? ['What the user asks of every manual (it wins over the advice below where they differ):', rules, ''] : [];

/** What the writer of a manual for all types has to know about them. */
export function typesFor(run: ManualRun, own: ManualModule, isFirst: boolean): string[] {
  const { shared, types } = run.plan;
  if (!shared) return [];
  const called = Object.entries(typeNames(run, own.chapter));
  return [
    `One manual for all types of the product${types.length ? `: ${types.join(', ')}` : ''}. Its reader has one of them, and must see at once what holds for theirs:`,
    '- What the facts say without naming a type holds for all of them: tell it once, without naming any.',
    '- What is ONLY FOR some, and every value under by_type, is told with the type it holds for, right where it stands: in the sentence ("On three-phase meters, ..."), in a table with a column for each type or with a column that has "types": true, or in a section for this type that says so in its first sentence. Never leave such a difference out, never tell it as if it held for all, and never write a section twice for two types.',
    ...(isFirst
      ? [
          `- This is the first chapter that is written: unless a chapter that stays says it, begin with a sentence on ${types.length ? 'which types the manual is for, and ' : ''}that differences between the types are marked, and what is not marked holds for all.`,
        ]
      : []),
    ...(called.length
      ? [`- The other chapters call the types so: ${called.map(([type, name]) => `${type} is "${name}"`).join(', ')}.`]
      : []),
    '- "type_names": {"<type as in the facts>": "<what this text calls it>"} in the data, for a type that this text calls otherwise, such as in another language. A column with "types": true uses these names, and the text has to have them exactly so.',
    '',
  ];
}

export type WriteInput = {
  unit: string;
  chapter: Chapter;
  module: ManualModule;
  /** The chapter as the template has it. */
  template: string;
  facts: string;
  /** The user's rules for manuals; empty without any. */
  rules: string;
  position: string;
  /** How an open entry is marked in the text. */
  mark: string;
  /** The checklist the facts begin with; `ordered` when it also gives the order. */
  guide?: ChapterGuide;
  /** The rest of the manual, from otherChapters and wordsSoFar. */
  others: readonly string[];
  /** Whether there are other chapters to write. */
  shared: boolean;
  /** From typesFor. */
  types: readonly string[];
  /** Whether there are entries beside the checklist. */
  entries: boolean;
};

export function writeText({
  unit,
  chapter,
  module,
  template,
  facts,
  rules,
  position,
  mark,
  guide,
  others,
  shared,
  types,
  entries,
}: WriteInput): string {
  const deeper = '#'.repeat(chapter.level + 1);
  return [
    `Unit ${unit} (${position}): write chapter ${chapterLabel(chapter)} (module "${module.name}").`,
    '',
    'What the template has there (for another product: take its structure, wording, language and level of detail, never its values):',
    template,
    '',
    facts,
    '',
    ...others,
    ...types,
    ...rulesText(rules),
    'How to write it, for somebody who has the product in front of them and does not know it:',
    '- Begin with a sentence or two on what the chapter is about, then one section for each thing the reader wants to know or do. Entries that belong together share a section; never a heading for every entry.',
    '- A section tells, as far as the facts have it: what the function is for; how it works, when it starts and ends and what it depends on; how to operate or set it, as numbered steps that name the key, menu or command and say what the product shows then; its settings with default and range, in a table when there are three or more; what the reader sees or finds recorded afterwards; what to take care of, as a note.',
    ...(guide
      ? [
          `- The checklist (Q) says what matters most to the reader: tell every line of it. ${guide.ordered ? 'Its order is the order of the chapter: the sections follow it, each entry goes to the line it belongs to, and what fits none comes after.' : "The order of the sections is that of the template's chapter; what it has no section for gets one."} Lines asked of several things, such as each load profile, are told for every one of them: a section each when there is much to say, one table with a row for each when it is values. Where an answer and an entry differ, the entry holds.`,
        ]
      : []),
    '- Every purpose, default, range, operation, condition and result among the facts belongs in the text. When a section needs more, such as the order of screens, look at the code named with the entry. Leave out what neither says: no general remarks to fill a section, no guesses.',
    '- Tell what the reader sees, does, sets or can count on. Leave out how the program does it inside: how often it checks or refreshes, its timers, counters and flags, how it orders or combines data, numbers of commands, unless the reader meets it on the display, in data read out, or when setting something. Give a value in one unit, the one a reader thinks in, and in the same one everywhere: "2.8 V", not "2800 mV" or "5 minutes (300 seconds)", also where the facts have it so.',
    '- Say everything once. What a table tells is not told again in sentences; a sentence only adds what the table cannot say.',
    ...(shared
      ? [
          `- What another chapter is about is told there. Here it gets one sentence with what matters in this chapter, and {{ref:<title of that chapter>}}: a chapter on events gives the codes of a function and when they are recorded, not how that function is set and operated when it has a chapter of its own.${guide ? ' A line of the checklist that asks for such a thing goes in told with that sentence, and also in left_out with "told in <title>", so that its values are not asked for here.' : ''}`,
        ]
      : []),
    '- What the product cannot do or lacks belongs in the text only where the reader would otherwise wait for it or do something wrong, such as "missed entries are not filled in". Do not add that something is not supported, not recorded or not shown for completeness. That a value is fixed is said once, in the table or beside the value.',
    '- Leave out codes, bits and states that are defined but never occur, and those that are reserved.',
    `- The readers bought the product. Leave out what they have no use for, also when the facts have it, and say so in left_out: ${NOT_FOR_CUSTOMERS}.`,
    '- Do not repeat the words of an entry as the text. Say what happens, in full sentences, with the same word for the same thing throughout this chapter and the manual: the product, a key, a cover, a mode, a state. Mention a table or figure in the text before it.',
    '',
    `Submit with unit "${unit}" and data:`,
    entries
      ? `{"markdown": "...", "tables": {"events": {"from": "T3", "columns": [{"title": "Code", "from": "<column of T3>"}, {"title": "Name", "values": {"T3:4": "<text>"}}], "rows": ["T3:4-40"], "like": 1}}, "covers": ["R12", "R14-R20"], "left_out": [{"ref": "R13", "why": "..."}], "terms": ["<word>", "<word>"]${guide ? ', "told": {"Q1": "<heading it is told under>", "Q2": ["<heading>", "<heading>"]}' : ''}}`
      : `{"markdown": "...", "left_out": [], "terms": ["<word>", "<word>"], "told": {"Q1": "<heading it is told under>", "Q2": ["<heading>", "<heading>"]}}`,
    `- markdown: ${deeper} and deeper headings without numbers (the chapter's own heading stays), paragraphs, ${entries ? 'small ' : ''}| tables |, **bold**. "Table: <caption>" above a table and "Figure: <caption>" below a figure, without numbers. No links, code blocks or HTML.`,
    '- Lists: "1. " for steps and "- " for points, indented by three spaces for each level below. Word counts them, so number every list from 1.',
    '- Notes: a line that starts with "> **Note:** " or "> **Warning:** " (in the language of the manual, such as "> **注意：** "). Warning is for danger to people, the product or its data.',
    '- {{ref:<caption or heading, exactly as written>}} inside a sentence or a table cell becomes "Table 3" for a caption, word and number, and "7.2" for a heading, the number only ("see {{ref:<caption>}}", "see section {{ref:Display list}}"; in Chinese "见{{ref:<表的标题>}}", "见第 {{ref:显示列表}} 节", "见第 {{ref:安全须知}} 章"). It takes captions and headings of this chapter and titles of other chapters. Never type such a number.',
    ...(entries
      ? [
          '- {{table:events}} alone on a line puts in a table filled from the list. Never copy its rows yourself. A column comes from the list (from), or from values with a text per ref, for example a translation. With both, values only replaces the cells of the refs it names. Every cell a reader reads is in the language of the manual: translate those that the list has in another one. rows limits it, like is the template table of this chapter it should look like.',
        ]
      : []),
    '- {{figure:1}} alone on a line keeps picture 1 of the template chapter, and {{keep_table:1}} its whole table 1, for example a table of icons with pictures. Keep one only when it is right for this product.',
    '- {{new_figure:<what the picture must show>}} alone on a line keeps a place for a picture a person adds later, such as the layout of the keys. Use it only where the text is hard to follow without one, with a "Figure: <caption>" line below.',
    '- "merge": true on a column joins equal cells below each other, for example the names of groups.',
    '- Readers are users of the product and never see its code. The text has no file, no line number, no name of a function, variable or macro, no statement or value as the code writes it, and no words such as "according to the source code", "the function" or "line 120". The places after "for you to look up" are for you alone. Text that has any of this is refused. Do not state what no entry and no code you read says.',
    `- What the facts above say is decided: state it as plain fact. Where a detail of an entry differs from its text, the text holds. Say nothing about the requirement list, the code, what was checked, or that something is to be confirmed. Only what a reader needs and really cannot be written yet is marked ${mark}; the manual is a draft then.`,
    ...(guide
      ? [
          '- told names for every line of the checklist (Q) the heading of this text it is told under, exactly as written; several when it is told for several things, "" for the text before the first heading.',
        ]
      : []),
    '- terms lists the words this text uses for the product, its keys, covers and parts, its modes, states, events and operations, exactly as written; the next chapters get them.',
    entries
      ? '- covers lists the entries the text presents (rows of filled tables count by themselves). left_out is for entries a user does not need, with the reason.'
      : '- left_out is for lines of the checklist a user does not need, with the reason: [{"ref": "Q4", "why": "..."}].',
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

/** Rows of a table filled by the program that the second reader sees. */
const REVIEW_ROWS = 60;

/** What the second reader gets: the chapter as written, and what it may say. */
export function reviewText(
  unit: string,
  chapter: Chapter,
  markdown: string,
  tables: readonly [name: string, table: FilledTable][],
  facts: string,
  rules: string,
  others: readonly string[]
): string {
  return [
    `Unit ${unit}: read chapter ${chapterLabel(chapter)} of a user manual that somebody else wrote. You only read; never write files or change code.`,
    '',
    'The chapter ({{table:...}}, {{figure:...}}, {{new_figure:...}} and {{ref:...}} are filled in by the program and are not your concern):',
    '<<<',
    markdown,
    '>>>',
    ...tables.flatMap(([name, { columns, rows }]) => [
      '',
      `{{table:${name}}} in the manual:`,
      ...[columns, ...rows.slice(0, REVIEW_ROWS)].map((row) => `| ${row.join(' | ')} |`),
      ...(rows.length > REVIEW_ROWS ? [`(${rows.length - REVIEW_ROWS} more rows)`] : []),
    ]),
    '',
    'What it is based on:',
    facts,
    '',
    ...others,
    ...rulesText(rules),
    'Look for four things:',
    '1. Wrong: sentences that a user of the product would be misled by: a value, unit, condition or order that the entries do not say or say otherwise; an entry told wrongly or in half; something told as if it held for all types of the product, when the facts say ONLY FOR or by_type, or for another type than there; a contradiction in the chapter; anything from the code: a file, a line number, a name of a function, variable or macro, a statement, a mention of the source; a remark that is not for the reader, about the requirement list, the code, or what was checked or is to be confirmed (an entry that is NOT DECIDED is marked on purpose); a sentence that cannot be understood; a thing that is called by another word than in the other chapters or elsewhere in this one; words of a table in another language than the manual. Look into the code when an entry and the text can both be read in more than one way. Where a detail of an entry differs from its text, the text holds.',
    '2. Missing: what the facts have and a user needs, but the chapter does not tell: what a function is for, how to operate it step by step, a default or range, what differs from one type of the product to another, when it happens, what the product shows then. A section that only repeats its entry in other words is one of these. When there is a checklist (Q), go through it line by line: every value, object and case of an answer belongs in the text, except what another chapter is about: one sentence with a reference to that chapter is enough for it.',
    `3. Too much: how the program does it inside: how often it checks or refreshes, its timers, counters and flags, how it orders or combines data, numbers of commands, when the reader neither sees nor sets it; what a customer has no use for (${NOT_FOR_CUSTOMERS}); the same thing told twice, such as values of a table again in sentences, or what another chapter is about; that something is not supported, not recorded or cannot be changed, when no reader would expect it.`,
    '4. Against the rules of the user, when there are any above.',
    'Do not report a matter of taste, nor something missing that neither the facts nor the code can tell.',
    '',
    `Submit with unit "${unit}" and data (an empty list when all is right):`,
    '{"problems": [{"quote": "<the words from the chapter, exactly>", "why": "<what is wrong, and what the entry or the code says, with its ref or file:line>"}, {"missing": "<what the chapter does not tell, and in which section it belongs>", "why": "<the ref or file:line that has it>"}]}',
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
