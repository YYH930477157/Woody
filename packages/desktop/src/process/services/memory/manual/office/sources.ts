/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Which template chapters are written, filled in by hand or kept, as the document standards say. */

import type { ChapterLabel, ChapterSource, TemplateChapter } from '@/common/types/todo/docStandards';
import type { Chapter } from './template';

/** Chapters shown and labelled: main ones and those directly below. */
export const LABEL_LEVELS = 2;

const key = ({ title, level, nth }: Pick<ChapterLabel, 'title' | 'level' | 'nth'>): string =>
  `${level}\n${nth}\n${title}`;

/** Every chapter with its source. What is inside a chapter that is not fixed goes with it. */
export function chapterSources(chapters: readonly Chapter[], labels: readonly ChapterLabel[]): TemplateChapter[] {
  const wanted = new Map(labels.map((label) => [key(label), label.source]));
  const seen = new Map<string, number>();
  const out: TemplateChapter[] = [];
  const open: { end: number; source: ChapterSource }[] = [];
  for (const { id, level, number, title, start, end } of chapters) {
    while (open.length && open.at(-1)!.end <= start) open.pop();
    const nth = seen.get(`${level}\n${title}`) ?? 0;
    seen.set(`${level}\n${title}`, nth + 1);
    const above = open.find((entry) => entry.source !== 'fixed');
    const source = above?.source ?? wanted.get(key({ title, level, nth })) ?? 'fixed';
    open.push({ end, source });
    out.push({ id, level, number, title, nth, source, inherited: Boolean(above) });
  }
  return out;
}
