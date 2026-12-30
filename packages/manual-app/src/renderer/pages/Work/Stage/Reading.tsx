/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { ManualOverview, ManualOverviewText } from '@/common/types/todo/manualRun';
import type { Working } from '../../../../shared/types';
import { Lines } from './CodePane';
import styles from '../Work.module.css';

type Entry = ManualOverviewText['entries'][number];
const keyOf = ({ files }: Entry): string => files.join('\n');

/** The code being read through: the files a chat has before it, and what each turned out to be for. */
export default function Reading({
  id,
  overview,
  chat,
}: {
  id: string;
  overview: ManualOverview | null;
  chat: Working | null;
}) {
  const { t } = useTranslation();
  const K = 'manualApp.work.reading';
  const { done = 0, total = 0 } = overview?.reading ?? {};
  const { data } = useSWR(
    overview && overview.described > 0 ? ['manual-run.overview-text', id, done, overview.updated_at] : null,
    () => ipcBridge.manualRun.overviewText.invoke({ team_id: id }),
    { keepPreviousData: true, revalidateOnFocus: false }
  );
  // What came last is on top; what was there when the page opened is no news.
  const came = useRef({ batch: 0, at: new Map<string, number>() });
  const entries = data?.entries ?? [];
  if (entries.some((entry) => !came.current.at.has(keyOf(entry)))) {
    came.current.batch++;
    for (const entry of entries)
      if (!came.current.at.has(keyOf(entry))) came.current.at.set(keyOf(entry), came.current.batch);
  }
  const batchOf = (entry: Entry): number => came.current.at.get(keyOf(entry)) ?? 0;
  const shown = entries.toSorted((a, b) => batchOf(b) - batchOf(a));
  const view = chat?.doing.code ?? null;
  return (
    <div className={`${styles.stage} ${styles.through}`} data-testid='stage-reading'>
      <div className={styles.pane}>
        <div className={styles.paneTitle}>
          <span>{t(`${K}.code`)}</span>
          <em title={view?.title}>{view && <bdi>{view.title}</bdi>}</em>
        </div>
        <div className={styles.paneBody}>
          {view ? (
            <Lines key={`${view.title}:${view.first}:${view.lines.length}`} view={view} isRead />
          ) : (
            <ul className={styles.files}>
              {(chat?.points ?? []).map((file, index) => (
                <li key={file} style={{ '--i': index } as React.CSSProperties}>
                  <bdi>{file}</bdi>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className={styles.pane} data-testid='purposes'>
        <div className={styles.paneTitle}>
          <span>{t(`${K}.list`)}</span>
          {total > 0 && (
            <span>
              {done} / {total}
            </span>
          )}
        </div>
        <div className={styles.paneBody}>
          {shown.length === 0 && <p className={styles.empty}>{t(`${K}.empty`)}</p>}
          {shown.map((entry) => (
            <div
              key={keyOf(entry)}
              className={`${styles.answer} ${batchOf(entry) > 1 && batchOf(entry) === came.current.batch ? styles.lands : ''}`}
              data-testid='purpose'
            >
              <p>
                <bdi>{entry.files.join('、')}</bdi>
              </p>
              {entry.text}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
