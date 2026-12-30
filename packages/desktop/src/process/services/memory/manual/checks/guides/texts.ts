/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What an agent reads about a chapter's checklist: the lines to answer, and the answers to write from. */

import type { BuiltinLanguage } from '@/common/types/todo/docStandards';
import { isFromCode, type ChapterGuide, type GuideAnswer, type GuideQuestion, type ManualRun } from '../../types';
import { labelOf, openQuestions } from '../answers';
import type { CheckUnit } from '../index';

const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, ' / ').trim();
const clip = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most)}…` : text);
const KNOWN_SHOWN = 240;
const OTHERS_SHOWN = 90;

/** What a customer has no use for, though the code has it: said to everyone who works on a manual. */
export const NOT_FOR_CUSTOMERS =
  'commands and modes of the factory, of calibration, production tests, certification or debugging; the layout of messages and data objects, field by field or byte by byte; limits of memory or of a single write; how a value is kept or worked out inside';

const saysOf = ({ state, text, names, types }: GuideAnswer): string =>
  state === 'none'
    ? `none${text ? `: ${oneLine(text)}` : ''}`
    : [names?.join('; '), oneLine(text), types ? `[only for ${types.join(', ')}]` : ''].filter(Boolean).join('. ');

/** Answers that are the same for several things, as one. */
function joined(answers: readonly GuideAnswer[]): GuideAnswer[] {
  const out = new Map<string, GuideAnswer>();
  for (const answer of answers) {
    const key = JSON.stringify([answer.state, answer.text, answer.names, answer.refs, answer.types]);
    const same = out.get(key);
    out.set(key, same ? { ...same, of: [same.of, answer.of].filter(Boolean).join(', ') } : answer);
  }
  return [...out.values()];
}

/** An answer in short, for one who looks at the line again. */
export const earlierAnswers = (answers: readonly GuideAnswer[]): string =>
  clip(
    joined(answers)
      .map((answer) => `${answer.of ? `${answer.of}: ` : ''}${saysOf(answer)}`)
      .join(' | '),
    600
  );

/**
 * The lines of a checklist for the one who reads the code. `known`: what the entries of the
 * module already say, by ref. `spoken`: the language of the user, who gets the questions that stay open.
 */
export function questionsText(
  run: ManualRun,
  unit: CheckUnit,
  known: readonly string[],
  spoken?: BuiltinLanguage
): string[] {
  const { names = [] } = run.guides?.[unit.module.chapter] ?? {};
  const open = openQuestions(run, unit.questions);
  const isOpen = (id: string) => open.some((entry) => entry.id === id);
  const started = unit.questions.some(({ id }) => run.answers?.[id]);
  const line = ({ id, text, names: isGroup, each }: GuideQuestion): string => {
    const about = each ? (run.answers?.[each]?.[0]?.names ?? []) : [];
    const what = isGroup
      ? '[name what there is] '
      : each
        ? `[for each of ${each}${about.length ? `: ${about.join(', ')}` : ''}] `
        : '';
    const earlier = run.update?.questions?.[id] ?? [];
    return `${id} ${what}${text}${earlier.length ? ` [the code behind it may have changed; earlier answer: ${earlierAnswers(earlier)}]` : ''}`;
  };
  const fromCode = isFromCode(run.plan);
  const inUnit = new Set(unit.questions.map(({ id }) => id));
  const before = (run.guides?.[unit.module.chapter]?.questions ?? []).flatMap(({ id, text }) => {
    const answers = inUnit.has(id) ? [] : (run.answers?.[id] ?? []).filter(({ state }) => state === 'told');
    return answers.length ? [clip(`${id} ${text}: ${earlierAnswers(answers)}`, KNOWN_SHOWN)] : [];
  });
  const others = (run.guides?.[unit.module.chapter]?.questions ?? []).filter(
    (question) => !inUnit.has(question.id) && openQuestions(run, [question]).length > 0
  );
  return [
    `The chapter is written from the answers to this checklist (${names.join(', ')}). Answer each line from the code: read all of the module${fromCode ? '' : ', not only what the entries of the list are about'}.`,
    ...(fromCode
      ? [
          'There is no requirement list: what these answers do not say is not in the manual, so look until you have all of it. Begin where the product shows, stores or receives such a thing, and follow every case from there to its default value and its limits.',
          `This is about "${unit.module.name}". A function of another area of the product is told in another chapter: do not name it here.`,
        ]
      : []),
    '',
    ...unit.questions.map(line),
    ...(started
      ? [
          '',
          `Answered already: ${
            unit.questions
              .filter(({ id }) => !isOpen(id))
              .map(({ id }) => id)
              .join(', ') || 'none in full'
          }. Still open: ${open.map(labelOf).join(', ')}.`,
        ]
      : []),
    ...(known.length
      ? ['', 'What the entries of this module say already:', ...known.map((entry) => clip(entry, KNOWN_SHOWN))]
      : []),
    ...(before.length
      ? ['', 'Answered before for this chapter; call things by the same names, and do not tell this again:', ...before]
      : []),
    ...(others.length
      ? [
          '',
          `Other lines of this checklist, answered in pieces of their own, maybe at this moment. What they ask is not told here${unit.rest.length ? ' or in extra' : ''}: ${others.map(({ id, text }) => clip(`${id} ${oneLine(text)}`, OTHERS_SHOWN)).join('; ')}`,
        ]
      : []),
    '',
    `Submit with unit "${unit.id}" and data (as many answers at a time as you like; what holds is kept):`,
    `{"answers": [{"q": "Q1", "names": ["<one>", "<another>"], "evidence": [{"file": "src/a.c", "line": 12, "seen": "<text on that line>"}]}, {"q": "Q2", "of": "<one of the names>", "text": "...", ${fromCode ? '' : '"refs": ["R3"], '}"evidence": [...]}, {"q": "Q9", "state": "none", "searched": ["<name>", "<text>"]}]${unit.rest.length ? ', "extra": []' : ''}}`,
    '- text: the whole answer for a reader of the manual: every value with its unit, every object by its name, steps in order with what the product shows; no files, line numbers or names from the code (they go in evidence), and not how the program does it inside. Where a line asks for a table, give every row on a line of its own, cells separated by " | ".',
    '- names: everything of the kind that this build has, in words a reader understands, the most important first. of: one of these names, several as a list, or left out when the answer holds for all of them. Never send the same text again for each.',
    ...(fromCode
      ? []
      : ['- refs: entries that say it, or a part of it. evidence can be left out when they say all of it.']),
    '- Leave out what is only defined in the code and never happens in this build.',
    `- The readers are customers who install, read and set the product. Leave out what they have no use for: ${NOT_FOR_CUSTOMERS}. When a line has nothing else, its state is "none".`,
    '- Doing nothing is an answer too: when the product does not fill in entries it missed, say so in text, with evidence of the code that runs instead.',
    '- state "none": the product has nothing of the kind. Give in searched at least two names or texts you searched for, or evidence of what switches it off.',
    '- state "hardware": the line is about nothing but the hardware: rated values, accuracy, consumption, temperature, protection class, housing, size, terminals and wiring, how long a battery lasts, lamps and outputs that the program does not drive. The manual is about the software, so this is neither told nor asked of the user. What the code does show, such as the message for a low battery, is told as usual.',
    `- state "unclear": ${fromCode ? 'the code cannot tell' : 'neither the code nor the list can tell'}, though it is about what the program does or what can be set. In text, ask the user one plain question, then say in one more sentence what is known${spoken ? `, both in ${spoken === 'zh' ? 'Chinese' : 'English'} whatever the language of the manual is` : ''}; no list of what you searched. Never guess, and never write "to be confirmed" into an answer that is told.`,
    ...(run.plan.shared
      ? [
          `- One manual is written for all types of the product${run.plan.types.length ? ` (${run.plan.types.join(', ')})` : ''}. When an answer is not the same for all of them, text says what holds for which, each named; when it only holds for some, also give "types": ["<type>"]. Code that this build leaves out by a condition for another type counts then.${run.plan.types.length ? '' : ' Name a type as a customer knows it, such as "three-phase meters" or the model on the nameplate; never by the name of a build, a folder or a macro.'}`,
        ]
      : []),
    ...(unit.rest.length
      ? [
          '- extra: what you came across on the way that a customer sees, operates or sets, that belongs in this chapter and that no line asks about: {"title", "text" (what it is for, when it takes effect, how it is set, default and range), "evidence"} for each, [] when there is nothing. Do not start another search for it.',
        ]
      : []),
    'seen is compared with the file, and the line must be compiled in this build.',
  ];
}

/** A line of the checklist as the writer gets it; `decided` is what the user said about it. */
export type GuideFact = GuideQuestion & { answers: GuideAnswer[]; decided: string };

const seen = ({ refs }: GuideAnswer): string => (refs.length ? ` (${refs.join(', ')})` : '');
const told = ({ answers }: GuideFact) => joined(answers.filter(({ state }) => state === 'told'));

/** The checklist with its answers, for the one who writes the chapter. */
export function guideFacts(guide: ChapterGuide, facts: readonly GuideFact[]): string[] {
  const lines = facts.flatMap((fact): string[] => {
    const { id, text, each, decided } = fact;
    const answers = told(fact);
    if (answers.length === 0 && !decided) return [];
    const indent = each ? '  ' : '';
    const [first] = answers;
    const own = decided ? [`${indent}  ${oneLine(decided)}`] : [];
    if (first && !first.of) return [`${id} ${text}: ${saysOf(first)}${seen(first)}`, ...own];
    return [
      `${indent}${id} ${text}:`,
      ...answers.map((answer) => `${indent}  ${answer.of}: ${saysOf(answer)}${seen(answer)}`),
      ...own,
    ];
  });
  const missing = facts.filter(({ answers }) => answers.some(({ state }) => state === 'none'));
  return [
    `The checklist of this chapter (${guide.names.join(', ')}) with what the product has${guide.ordered ? ', in the order it is to be told' : ''}:`,
    ...lines,
    ...(missing.length
      ? [
          `The product has nothing of these; say so only where a reader would look for it: ${missing
            .map(({ id, text, answers }) => {
              const about = answers.flatMap(({ state, of }) => (state === 'none' && of ? [of] : []));
              return `${id} ${text}${about.length ? ` (${about.join(', ')})` : ''}`;
            })
            .join('; ')}`,
        ]
      : []),
    '',
  ];
}
