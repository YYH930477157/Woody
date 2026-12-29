/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Message, Select, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import {
  CHAPTER_SOURCES,
  type ChapterLabel,
  type ChapterSource,
  type DocStandards,
  type TemplateChapter,
} from '@/common/types/todo/docStandards';

const K = 'settings.docStandards.chapters';
const G = 'settings.docStandards.guides';

/** Chapters show which checklists they are written by, so they are read again when those change. */
export const CHAPTERS_KEY = 'doc-standards/chapters/';

/** The labels to save: every chapter that decides for itself and is not kept as it is. */
const labelsOf = (chapters: readonly TemplateChapter[]): ChapterLabel[] =>
  chapters.flatMap(({ title, level, nth, source, inherited }) =>
    source === 'fixed' || inherited ? [] : [{ title, level, nth, source }]
  );

/**
 * Which chapters of the user manual's template the documentation expert writes and which a person
 * fills in. A chapter below one that is not kept goes with it.
 */
export default function ChapterSources({
  template,
  onChange,
}: {
  /** Path and time of the template: another one has other chapters. */
  template: string;
  onChange: (next: DocStandards) => void;
}) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState<string | null>(null);
  const { data, error, mutate } = useSWR(`${CHAPTERS_KEY}${template}`, () => ipcBridge.docStandards.chapters.invoke());

  const choose = async (chapter: TemplateChapter, source: ChapterSource) => {
    setSaving(chapter.id);
    try {
      const next = (data ?? []).map((entry) => (entry.id === chapter.id ? { ...entry, source } : entry));
      onChange(await ipcBridge.docStandards.saveChapters.invoke({ labels: labelsOf(next) }));
      await mutate();
    } catch (failure) {
      console.error('[DocStandards] saving the chapter sources failed:', failure);
      Message.error(t('team.workbench.saveFailed'));
    } finally {
      setSaving(null);
    }
  };

  const labels = labelsOf(data ?? []);
  const count = (source: ChapterSource) => labels.filter((label) => label.source === source).length;
  return (
    <div className='flex flex-col gap-6px' data-testid='doc-standard-chapters'>
      <div className='flex items-center gap-8px'>
        <span className='text-13px font-600 text-t-primary'>{t(`${K}.title`)}</span>
        {data && data.length > 0 && (
          <span className='text-12px text-t-tertiary' data-testid='doc-standard-chapters-summary'>
            {labels.length > 0
              ? t(`${K}.summary`, { generated: count('generated'), by_hand: count('by_hand') })
              : t(`${K}.none`)}
          </span>
        )}
      </div>
      <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.hint`)}</div>
      {error ? (
        <div className='text-12px text-danger'>{t(`${K}.failed`)}</div>
      ) : !data ? (
        <Spin className='block mx-auto my-12px' size={16} />
      ) : data.length === 0 ? (
        <div className='text-12px text-t-tertiary'>{t(`${K}.empty`)}</div>
      ) : (
        <div className='flex flex-col max-h-320px overflow-y-auto rd-8px bg-fill-1 px-10px py-6px'>
          {data.map((chapter) => (
            <div key={chapter.id} className='flex items-center gap-8px py-3px min-w-0 text-12px'>
              <span
                className={`flex-1 min-w-0 truncate ${chapter.level > 1 ? 'ps-20px text-t-secondary' : 'font-500 text-t-primary'}`}
                title={chapter.title}
              >
                {[chapter.number, chapter.title].filter(Boolean).join(' ')}
              </span>
              {chapter.guides && (
                <span
                  className='shrink-0 max-w-200px truncate text-t-tertiary'
                  data-testid={`doc-standard-chapter-guides-${chapter.id}`}
                >
                  {chapter.guides.length > 0
                    ? t(`${G}.chapter`, { names: chapter.guides.join(t('team.workbench.listSeparator')) })
                    : t(`${G}.noChapter`)}
                </span>
              )}
              {chapter.inherited ? (
                <span className='shrink-0 text-t-tertiary'>{t(`${K}.inherited`)}</span>
              ) : (
                <Select
                  size='mini'
                  className='!w-110px shrink-0'
                  value={chapter.source}
                  loading={saving === chapter.id}
                  disabled={saving !== null}
                  aria-label={chapter.title}
                  data-testid={`doc-standard-chapter-${chapter.id}`}
                  options={CHAPTER_SOURCES.map((source) => ({ value: source, label: t(`${K}.source.${source}`) }))}
                  onChange={(source: ChapterSource) => void choose(chapter, source)}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
