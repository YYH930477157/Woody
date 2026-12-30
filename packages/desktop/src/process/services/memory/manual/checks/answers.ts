/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The lines of a chapter's checklist, asked of the code: what comes back is kept when its evidence
 * holds, like an answer about an entry of the list.
 */

import { z } from 'zod';
import { acceptCheck, itemsOf, rowsFor, tableOf, typesSchema, type Accepted, type CheckUnit } from './index';
import { conditionOf, createEvidenceCheck, evidenceSchema, isOff, issueText, type CompiledLines } from './evidence';
import { codeInAnswer } from './leaks';
import { readTypes } from './variants';
import { expandRefs } from '../list';
import { ANSWER_STATES, type GuideAnswer, type GuideQuestion, type ManualModule, type ManualRun } from '../types';

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Remarks that something is not known: they belong to an answer for the user, not to one for the manual. */
const DOUBT =
  /[需待](?:要)?(?:用户)?(?:确认|核实)|\bTB[CD]\b|\b(?:to be|must be|needs? to be) (?:confirmed|verified)\b/i;

/** A line somebody still has to answer; `of` when it is asked of several. */
export type OpenQuestion = { id: string; of?: string };
export const labelOf = ({ id, of }: OpenQuestion): string => (of ? `${id} of ${of}` : id);

/** What of these lines has no answer yet. Before the names are known, a line below them counts once. */
export const openQuestions = (run: ManualRun, questions: readonly GuideQuestion[]): OpenQuestion[] =>
  questions.flatMap(({ id, each }): OpenQuestion[] => {
    const given = run.answers?.[id] ?? [];
    if (!each) return given.length > 0 ? [] : [{ id }];
    const [group] = run.answers?.[each] ?? [];
    if (!group) return [{ id }];
    return (group.names ?? []).filter((name) => !given.some(({ of = '' }) => same(of, name))).map((of) => ({ id, of }));
  });

const texts = z.union([z.string(), z.array(z.string())]).nullish();
const listOf = (value: z.infer<typeof texts>): string[] =>
  [value ?? []]
    .flat()
    .map((entry) => entry.trim())
    .filter(Boolean);
const answerSchema = z.object({
  q: z.string().trim().min(2).max(10),
  of: texts,
  names: z.array(z.string().trim().min(1).max(100)).max(40).default([]),
  // Some models write the line breaks of a table as two characters.
  text: z
    .string()
    .transform((value) => (value.includes('\n') ? value : value.replaceAll('\\n', '\n')).trim())
    .pipe(z.string().max(6000))
    .default(''),
  state: z.enum(ANSWER_STATES).default('told'),
  refs: texts,
  types: typesSchema,
  evidence: z.array(evidenceSchema).max(20).default([]),
  searched: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
});

/** Entries of a module, its rows and what the code has beyond the list: what an answer may point to. */
const refsIn = (run: ManualRun, module: ManualModule): string[] => [
  ...itemsOf(run, module).map(({ ref }) => ref),
  ...module.tables.flatMap((id) => {
    const table = tableOf(run, id);
    return table ? rowsFor(run, table).map(({ ref }) => ref) : [];
  }),
  ...run.extras.filter((extra) => extra.module === module.name).map(({ id }) => id),
];

/** Keeps the answers that hold, and says what does not. Answering a line again replaces its answer. */
export async function acceptAnswers(
  run: ManualRun,
  unit: CheckUnit,
  data: unknown,
  workspace: string,
  compiled: CompiledLines
): Promise<Accepted> {
  // What else a chapter has comes along with its last lines, or by itself.
  const { answers: all, extra } = (data ?? {}) as { answers?: unknown; extra?: unknown };
  const isMore = unit.rest.length > 0 && Array.isArray(extra) && extra.length > 0;
  const openNow = () => openQuestions(run, unit.questions).map(labelOf);
  const given = isMore ? (all ?? []) : all;
  if (!Array.isArray(given)) return { saved: [], extras: [], problems: ['Send {"answers": [...]}.'], open: openNow() };

  const more = isMore ? await acceptCheck(run, unit, { extra }, workspace, compiled) : null;
  const problems: string[] = [...(more?.problems ?? [])];
  const read = given.flatMap((entry, index) => {
    const parsed = answerSchema.safeParse(entry);
    if (parsed.success) return [parsed.data];
    problems.push(`answers[${index}]: ${issueText(parsed.error)}`);
    return [];
  });
  const questionOf = (id: string) => unit.questions.find((question) => question.id === id.toUpperCase());
  // The names come first: the lines below them are asked of each.
  const ordered = read.toSorted((a, b) => Number(!questionOf(a.q)?.names) - Number(!questionOf(b.q)?.names));
  const evidenceFor = createEvidenceCheck(workspace, compiled);
  const known = refsIn(run, unit.module);
  const answers = (run.answers ??= {});
  const saved: string[] = [];
  for (const { q, of, names, refs: pointed, types: givenTypes, evidence, ...answer } of ordered) {
    const question = questionOf(q);
    if (!question) {
      problems.push(`${q}: not in this unit`);
      continue;
    }
    const { id, each } = question;
    const { refs, unknown } = expandRefs(listOf(pointed), known);
    const group = each ? answers[each]?.[0] : undefined;
    const groupNames = group?.names ?? [];
    // Left out: the answer holds for all of them.
    const about = each ? (listOf(of).length > 0 ? listOf(of) : groupNames) : [];
    const strange = about.filter((name) => !groupNames.some((entry) => same(entry, name)));
    // oxlint-disable-next-line no-await-in-loop -- the sources read for one answer serve the next
    const { found, wrong } = await evidenceFor(evidence);
    const off = found.find(isOff);
    const isTold = answer.state === 'told';
    const { shared, types: allTypes } = run.plan;
    const named = readTypes(run, shared ? givenTypes : []);
    // One text for several types cites the code of each, and the build only has that of one.
    const isElsewhere =
      named.types.length > 0 ||
      Boolean(shared && allTypes.some((type) => answer.text.includes(type)) && found.some((entry) => !isOff(entry)));
    const doubt = isTold ? DOUBT.exec(answer.text)?.[0] : undefined;
    const reasons = [
      ...wrong,
      ...(unknown.length ? [`refs ${unknown.join(', ')}: no such entries in this module`] : []),
      ...(each && !group ? [`answer ${each} first: it names what this is asked of`] : []),
      ...(group && strange.length
        ? [
            groupNames.length
              ? `${strange.join(', ')}: ${each} names ${groupNames.join(', ')}`
              : `${each} says that there is none, so there is nothing to answer`,
          ]
        : []),
      ...(isTold && question.names && names.length === 0 ? ['give names: what there is, one by one'] : []),
      ...(isTold && !question.names && !answer.text ? ['say in text what the reader has to know'] : []),
      ...(doubt
        ? [
            `"${doubt}": tell only what is known. Take it from the entries when they say it and name them in refs; where neither they nor the code can tell, the state is "unclear"`,
          ]
        : []),
      ...(isTold && found.length === 0 && refs.length === 0 && !wrong.length
        ? ['give evidence: file, line and the text seen there, or the refs of the entries that say it']
        : []),
      ...(named.strange.length
        ? [`types ${named.strange.join(', ')}: the types of this product are ${allTypes.join(', ')}`]
        : []),
      ...(isTold && off && !isElsewhere
        ? [
            `${conditionOf(off)}: cite only code that is compiled${shared ? '; when it is the code of another type of the product, name the types it holds for in types' : ''}`,
          ]
        : []),
      ...(answer.state === 'none' && found.length === 0 && !wrong.length && answer.searched.length < 2
        ? ['give evidence of what switches it off, or in searched at least two names or texts you searched for']
        : []),
      ...(answer.state === 'unclear' && !answer.text ? ['say in text what the user has to tell'] : []),
      ...codeInAnswer(run, [answer.text, ...names], found),
    ];
    if (reasons.length) {
      problems.push(`${labelOf({ id, of: listOf(of).join(', ') })}: ${reasons.join('; ')}`);
      continue;
    }
    const kept: GuideAnswer = {
      ...(answer as Pick<GuideAnswer, 'state' | 'text' | 'searched'>),
      ...(named.types.length > 0 && !named.all ? { types: named.types } : {}),
      refs,
      evidence: found,
    };
    if (each) {
      const exact = groupNames.filter((name) => about.some((entry) => same(entry, name)));
      const others = (answers[id] ?? []).filter(({ of: name = '' }) => !exact.includes(name));
      const all = [...others, ...exact.map((name) => ({ ...kept, of: name }))];
      answers[id] = all.toSorted((a, b) => groupNames.indexOf(a.of ?? '') - groupNames.indexOf(b.of ?? ''));
    } else {
      const listed = question.names && isTold ? [...new Set(names)] : undefined;
      answers[id] = [{ ...kept, ...(listed ? { names: listed } : {}) }];
      // What was said about something that is no longer named goes with it.
      for (const below of question.names ? (run.guides?.[unit.module.chapter]?.questions ?? []) : []) {
        if (below.each !== id || !answers[below.id]) continue;
        answers[below.id] = answers[below.id].filter(({ of: name = '' }) => listed?.includes(name));
      }
    }
    saved.push(id);
  }
  const open = openNow();
  if (open.length === 0 && problems.length === 0 && !run.units_done.includes(unit.id)) run.units_done.push(unit.id);
  return { saved: [...new Set(saved)], extras: more?.extras ?? [], problems, open };
}
