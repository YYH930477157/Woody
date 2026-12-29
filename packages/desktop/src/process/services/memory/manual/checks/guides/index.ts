/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Checklists for chapters: what a chapter about display, load profile and so on has to tell. Woody
 * brings some along; the user changes them or adds others. The requirement list only names what
 * somebody thought of, so these lines are asked of the code too, and give the chapter its order.
 */

import { createHash } from 'crypto';
import type { BuiltinLanguage, ModuleGuide, ModuleGuideView } from '@/common/types/todo/docStandards';
import type { Chapter } from '../../office/template';
import type { ChapterGuide, GuideQuestion, ManualModule } from '../../types';
import { EN } from './en';
import { ZH } from './zh';

/** Chapters are found by the words of both languages: a Chinese app often has an English template. */
const withWords = (guides: readonly ModuleGuide[], others: readonly ModuleGuide[]): readonly ModuleGuide[] =>
  guides.map((guide) => ({
    ...guide,
    words: [...guide.words, ...(others.find(({ id }) => id === guide.id)?.words ?? [])],
  }));
const BUILTIN: Record<BuiltinLanguage, readonly ModuleGuide[]> = { zh: withWords(ZH, EN), en: withWords(EN, ZH) };

export const builtinGuides = (language: BuiltinLanguage): readonly ModuleGuide[] => BUILTIN[language];

const isEqual = (a: ModuleGuide, b: ModuleGuide): boolean =>
  a.name === b.name && a.text.trim() === b.text.trim() && a.words.join('\n') === b.words.join('\n');

/** Every checklist: those Woody brings along, as the user changed them, then the user's own. */
export function guidesFor(language: BuiltinLanguage, own: readonly ModuleGuide[] = []): ModuleGuideView[] {
  const builtin = builtinGuides(language);
  const isBuiltin = new Set(builtin.map(({ id }) => id));
  return [
    ...builtin.map((guide): ModuleGuideView => {
      const changed = own.find(({ id }) => id === guide.id);
      return changed && !isEqual(changed, guide)
        ? { ...changed, origin: 'changed' }
        : { ...guide, words: [...guide.words], origin: 'builtin' };
    }),
    ...own.filter(({ id }) => !isBuiltin.has(id)).map((guide): ModuleGuideView => ({ ...guide, origin: 'own' })),
  ];
}

/** Latin words match from the start of a word, so that "event" finds "Events" and not "prevent". */
const hasWord = (text: string, word: string): boolean => {
  const at = text.toLowerCase().indexOf(word.trim().toLowerCase());
  if (!word.trim() || at < 0) return false;
  if (!/^[\x20-\x7e]+$/.test(word)) return true;
  return new RegExp(`(?:^|[^a-z0-9])${word.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(text);
};

/**
 * The checklists a chapter goes by: those whose words are in its title, or else in the names of
 * its module. A title such as "Events and alarms" takes two.
 */
export function matchGuides<T extends ModuleGuide>(guides: readonly T[], title: string, names: readonly string[]): T[] {
  const inUse = guides.filter(({ text }) => text.trim());
  const found = (text: string) => inUse.filter(({ words }) => words.some((word) => hasWord(text, word)));
  const byTitle = found(title);
  return byTitle.length > 0 ? byTitle : found(names.join('\n'));
}

const EACH = /^(?:每|(?:for )?(?:each|every)\b)/i;
const POINT = /^\s*[-*•·]\s*/;
const GROUP = /[：:]\s*$/;

type Line = Omit<GuideQuestion, 'id' | 'each'> & { under?: Line };

/** The lines of a checklist as questions. Points below "For each ...:" are asked of everything it names. */
export function readGuide(text: string): Line[] {
  const lines = text.split(/\r?\n/).filter((line) => line.replace(POINT, '').trim());
  const out: Line[] = [];
  let group: { line: Line } | { title: string } | null = null;
  lines.forEach((raw, at) => {
    const words = raw.replace(POINT, '').trim();
    const isPoint = POINT.test(raw);
    if (!isPoint && GROUP.test(words) && POINT.test(lines[at + 1] ?? '')) {
      const title = words.replace(GROUP, '');
      group = EACH.test(title) ? { line: { text: title, names: true } } : { title };
      if ('line' in group) out.push(group.line);
      return;
    }
    if (!isPoint) group = null;
    if (group === null) out.push({ text: words.replace(GROUP, '') });
    else if ('line' in group) out.push({ text: words, under: group.line });
    else out.push({ text: `${group.title}：${words}` });
  });
  return out;
}

/** Lines of one text under one group are the same question, whatever its number. */
const keyOf = (text: string, group?: string): string => `${group ?? ''}\n${text}`.toLowerCase();
export const questionKeys = (questions: readonly GuideQuestion[]): Map<string, string> => {
  const texts = new Map(questions.map(({ id, text }) => [id, text]));
  return new Map(questions.map(({ id, text, each }) => [keyOf(text, each && texts.get(each)), id]));
};

const numberOf = (id: string): number => Number(id.slice(1));

/**
 * The checklist of one module's chapter with its questions numbered; null when none fits. Questions
 * that were there `before` keep their numbers, others get new ones: answers and texts name them.
 */
function chapterGuide(
  guides: readonly ModuleGuideView[],
  module: ManualModule,
  chapter: Chapter,
  hasSections: boolean,
  before: ChapterGuide | undefined,
  nextId: () => string
): ChapterGuide | null {
  const found = matchGuides(guides, chapter.title, [module.name, ...module.from]);
  if (found.length === 0) return null;
  const known = questionKeys(before?.questions ?? []);
  const lines = found.flatMap(({ text }) => readGuide(text));
  const ids = new Map<Line, string>();
  const taken = new Set<string>();
  for (const line of lines) {
    const id = known.get(keyOf(line.text, line.under?.text));
    ids.set(line, id && !taken.has(id) ? id : nextId());
    taken.add(ids.get(line)!);
  }
  const isUsers = found.some(({ origin }) => origin !== 'builtin');
  return {
    from: found.map(({ id, origin, text }) =>
      origin === 'builtin' ? id : `${id}:${createHash('sha1').update(text).digest('base64').slice(0, 12)}`
    ),
    names: found.map(({ name }) => name),
    // What Woody brings along does not overrule the order a company's own chapter has.
    ordered: isUsers || !hasSections,
    questions: lines.map((line) => ({
      id: ids.get(line)!,
      text: line.text,
      ...(line.names ? { names: true } : {}),
      ...(line.under ? { each: ids.get(line.under)! } : {}),
    })),
  };
}

/** The checklists for the chapters of a plan, by chapter. Those that are the same as `before` stay as they are. */
export function planGuides(
  guides: readonly ModuleGuideView[],
  modules: readonly ManualModule[],
  chapters: readonly Chapter[],
  before: Record<string, ChapterGuide> = {}
): Record<string, ChapterGuide> {
  let last = Math.max(0, ...Object.values(before).flatMap(({ questions }) => questions.map(({ id }) => numberOf(id))));
  const nextId = () => `Q${++last}`;
  return Object.fromEntries(
    modules.flatMap((module) => {
      const chapter = chapters.find(({ id }) => id === module.chapter);
      if (!chapter) return [];
      const hasSections = chapters.some(
        (other) => other !== chapter && other.start > chapter.start && other.end <= chapter.end
      );
      const now = chapterGuide(guides, module, chapter, hasSections, before[module.chapter], nextId);
      const old = before[module.chapter];
      const kept = old && now && old.from.join() === now.from.join() ? old : now;
      return kept ? [[module.chapter, kept]] : [];
    })
  );
}

/** The checklists as a text, for an agent that writes without the program. */
export const guidesText = (guides: readonly ModuleGuideView[]): string =>
  guides
    .filter(({ text }) => text.trim())
    .map(({ name, words, text }) => `## ${name} (${words.join(', ')})\n\n${text.trim()}`)
    .join('\n\n');
