/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { Attention, Check } from '@renderer/components/icons';
import type { ManualPart, ManualPlace, ManualPoint } from '@/common/types/todo/manualRun';
import { projectCalls } from '../../../../shared/calls';
import type { CodeView, Doing } from '../../../../shared/types';
import type { Playback, Scene } from '../../../hooks/usePlayback';
import { questionOf } from '../view';
import styles from '../Work.module.css';

/** As far as the light goes in a long piece of code. */
const SCAN_LINES = 15;

const pointIn = (part: ManualPart | null, scene: Scene | null): ManualPoint | undefined =>
  scene?.kind === 'answer' && scene.part === part?.id ? part.points.find(({ id }) => id === scene.point) : undefined;
export const placeOf = (point: ManualPoint | undefined): ManualPlace | undefined =>
  point?.answers.flatMap(({ places }) => places)[0];

/** The lines around a place in the code, kept once they were read. */
function useCode(id: string, place: ManualPlace | undefined): CodeView | null {
  const { data } = useSWR(
    place ? `manual-app/code/${id}/${place.file}:${place.line}` : null,
    () => projectCalls.code.invoke({ id, file: place!.file, line: place!.line }),
    { revalidateOnFocus: false, revalidateIfStale: false }
  );
  return data ?? null;
}

export function Lines({ view, isRead }: { view: CodeView; isRead: boolean }) {
  const { first, lines, hit } = view;
  const scan = hit === null ? { '--lines': Math.min(SCAN_LINES, lines.length) } : { '--to': hit };
  return (
    <div className={styles.source} data-testid='code-lines'>
      {lines.map((line, index) => (
        <div
          // oxlint-disable-next-line react/no-array-index-key -- a line is known by its number
          key={index}
          className={`${styles.line} ${index === hit ? styles.lineHit : ''}`}
          style={{ '--i': Math.min(index, SCAN_LINES) } as CSSProperties}
          data-hit={index === hit ? '' : undefined}
        >
          <i>{first === null ? '' : first + index}</i>
          {line || ' '}
        </div>
      ))}
      {(isRead || hit !== null) && (
        <span
          className={`${styles.scan} ${hit === null ? styles.scanning : styles.finding}`}
          style={scan as CSSProperties}
        />
      )}
    </div>
  );
}

/** The code being read, or the line that proves the answer just found. */
export default function CodePane({
  id,
  part,
  doing,
  playback: { scene, next },
}: {
  id: string;
  part: ManualPart | null;
  doing: Doing | null;
  playback: Playback;
}) {
  const { t } = useTranslation();
  const point = pointIn(part, scene);
  const place = placeOf(point);
  const proof = useCode(id, place);
  useCode(id, placeOf(pointIn(part, next)));
  // Between two files the last one stays in sight: nothing else is being looked at.
  const last = useRef<CodeView | null>(null);
  if (doing?.code) last.current = doing.code;
  useEffect(() => {
    last.current = null;
  }, [part?.id]);
  const reading = point ? null : last.current;
  const view = point ? proof : reading;
  const open = part?.points.filter(({ state }) => state === 'open').length ?? 0;
  const isOpen = point?.state === 'unclear';
  return (
    <div className={styles.pane} data-testid='code-pane'>
      <div className={styles.paneTitle}>
        <span>{t(`manualApp.work.code.${point && !isOpen ? 'proof' : 'title'}`)}</span>
        <em title={view?.title}>{view && <bdi>{view.title}</bdi>}</em>
      </div>
      <div className={styles.paneBody}>
        <p key={`asked ${point?.id}`} className={styles.askedText}>
          {point ? questionOf(point) : open > 0 ? t('manualApp.work.code.open', { count: open }) : ''}
        </p>
        {view ? (
          <Lines
            key={`${view.title}:${view.first}:${view.hit}:${view.lines.length}`}
            view={view}
            isRead={Boolean(doing?.code)}
          />
        ) : (
          !point && <p className={styles.empty}>{t('manualApp.work.code.none')}</p>
        )}
        {point && place && !isOpen && (
          <p key={`proof ${point.id}`} className={styles.proof}>
            <Check theme='outline' size='17' fill='currentColor' />
            {t('manualApp.work.code.matches', { line: place.line })}
          </p>
        )}
        {point && (!place || isOpen) && (
          <p key={`proof ${point.id}`} className={`${styles.proof} ${isOpen ? styles.proofNone : ''}`}>
            {isOpen ? (
              <Attention theme='outline' size='17' fill='currentColor' />
            ) : (
              <Check theme='outline' size='17' fill='currentColor' />
            )}
            {t(`manualApp.work.code.${isOpen ? 'unclear' : 'nowhere'}`)}
          </p>
        )}
      </div>
    </div>
  );
}
