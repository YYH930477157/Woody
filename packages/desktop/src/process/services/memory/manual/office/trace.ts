/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The internal workbook beside a manual: where every entry went and why, never for customers. */

import {
  choiceFor,
  conditionSheet,
  differenceMap,
  evidenceText,
  guideQuestions,
  outcomeOf,
  refsOf,
  requirementText,
  writtenModules,
  type Translate,
} from '../confirmation';
import { chapterLabel } from '../texts';
import { DETAILS, type ManualRun } from '../types';
import type { WordFile } from './template';
import { workbookEntries, type OutputSheet } from './workbook';
import { writeZip } from './zip';

const KEY = 'team.workbench.docs.manualRun';

const sheetOf = (t: Translate, name: string, columns: [column: string, width: number][], rows: string[][]) => ({
  name: t(`${KEY}.sheet.${name}`),
  columns: columns.map(([column, width]) => ({ title: t(`${KEY}.column.${column}`), width })),
  rows,
});

/** What the latest update looked at again, and what came of it. */
function updateSheet(run: ManualRun, t: Translate): OutputSheet[] {
  const { update } = run;
  if (!update) return [];
  const known = differenceMap(run);
  const kindOf = (ref: string) => {
    const kind = known.get(ref)?.kind ?? run.results[ref]?.verdict;
    return kind ? t(`${KEY}.kind.${kind}`) : '';
  };
  const extras = update.extras.map(({ id, module, title }) => {
    const still = run.extras.some((extra) => extra.id === id);
    return [id, module, title, t(`${KEY}.reason.either`), '', still ? kindOf(id) : t(`${KEY}.reason.removed`)];
  });
  const found = run.extras
    .filter(({ id }) => Number(id.slice(1)) > update.lastExtra)
    .map(({ id, module, title }) => [id, module, title, t(`${KEY}.reason.found`), '', kindOf(id)]);
  const rows = [
    ...run.plan.modules.flatMap((module) =>
      refsOf(run, module)
        .filter((ref) => update.recheck[ref])
        .map((ref) => {
          const { title, text } = requirementText(run, ref);
          const before = update.before[ref]?.result?.verdict;
          return [
            ref,
            module.name,
            [title, text].filter(Boolean).join('\n'),
            t(`${KEY}.reason.${update.recheck[ref]}`),
            before ? t(`${KEY}.kind.${before}`) : '',
            kindOf(ref),
          ];
        })
    ),
    ...extras,
    ...found,
    // Their numbers are those of the list before.
    ...update.removed.map(({ title, module }) => ['', module, title, t(`${KEY}.reason.removed`), '', '']),
  ];
  const widths: [string, number][] = [
    ['ref', 10],
    ['module', 14],
    ['requirement', 60],
    ['reason', 20],
    ['before', 16],
    ['verdict', 16],
  ];
  return [sheetOf(t, 'update', widths, rows)];
}

export function writeTrace(run: ManualRun, file: string, word: WordFile, t: Translate): Promise<void> {
  const known = differenceMap(run);
  const written = new Set(writtenModules(run));
  const extra = run.extras.map((entry) => ({ module: entry.module, ref: entry.id }));
  const refs = run.plan.modules.flatMap((module) => refsOf(run, module).map((ref) => ({ module: module.name, ref })));
  const rows = [...refs, ...extra].map(({ module: name, ref }) => {
    const module = run.plan.modules.find((entry) => entry.name === name);
    const { title, text } = requirementText(run, ref);
    const result = run.results[ref];
    const found = run.extras.find((entry) => entry.id === ref);
    const difference = known.get(ref);
    const left = module && run.written[module.chapter]?.left_out.find((entry) => entry.ref.toUpperCase() === ref);
    const chapter = module && word.chapters.find((entry) => entry.id === module.chapter);
    const outcome = outcomeOf(run, ref, known);
    const place =
      !outcome.write || !module || !written.has(module)
        ? t(`${KEY}.notWritten`)
        : left
          ? `${t(`${KEY}.notWritten`)}: ${left.why}`
          : chapter
            ? chapterLabel(chapter)
            : '';
    return [
      ref,
      name,
      title,
      text,
      found ? found.text : [result?.value, result?.note].filter(Boolean).join('\n'),
      [
        ...(outcome.write && outcome.types ? [`${t(`${KEY}.detail.types`)}: ${outcome.types.join(', ')}`] : []),
        ...DETAILS.flatMap((name) => {
          const text = result?.details?.[name];
          return text ? [`${t(`${KEY}.detail.${name}`)}: ${text}`] : [];
        }),
      ].join('\n'),
      t(`${KEY}.kind.${difference?.kind ?? (result?.verdict === 'absent' ? 'absent' : 'match')}`),
      evidenceText((result ?? found)?.evidence ?? []),
      difference ? t(`${KEY}.choice.${choiceFor(run, ref, known)}`) : '',
      place,
    ];
  });
  for (const module of run.plan.modules) {
    const chapter = word.chapters.find((entry) => entry.id === module.chapter);
    const text = run.written[module.chapter];
    for (const { id, text: title } of guideQuestions(run, module)) {
      const answers = run.answers?.[id] ?? [];
      if (answers.length === 0) continue;
      const decision = known.has(id) ? run.decisions?.[id] : undefined;
      const left = text?.left_out.find((entry) => entry.ref.toUpperCase() === id);
      const isTold = decision?.choice === 'value' || answers.some(({ state }) => state === 'told');
      const states = [...new Set(answers.map(({ state }) => (state === 'unclear' ? 'cannot_tell' : state)))];
      rows.push([
        id,
        module.name,
        title,
        '',
        answers
          .map(({ of, names, text: says }) => [of, names?.join('; '), says].filter(Boolean).join(': '))
          .filter(Boolean)
          .join('\n'),
        answers.flatMap(({ refs: pointed }) => pointed).join(', '),
        states.map((state) => t(`${KEY}.kind.${state}`)).join('\n'),
        evidenceText(answers.flatMap(({ evidence }) => evidence)),
        decision ? t(`${KEY}.choice.${decision.choice}`) : '',
        !isTold || left || !written.has(module)
          ? [t(`${KEY}.notWritten`), left?.why].filter(Boolean).join(': ')
          : chapter
            ? chapterLabel(chapter)
            : '',
      ]);
    }
  }
  const columns: [string, number][] = [
    ['ref', 10],
    ['module', 14],
    ['title', 26],
    ['requirement', 46],
    ['actual', 46],
    ['details', 46],
    ['verdict', 16],
    ['evidence', 44],
    ['choice', 16],
    ['chapter', 24],
  ];
  const sheets = [sheetOf(t, 'trace', columns, rows), ...updateSheet(run, t), conditionSheet(run, t)];
  return writeZip(file, workbookEntries(sheets));
}
