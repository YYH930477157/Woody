/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ManualDetail, ManualPart, ManualPoint } from '@/common/types/todo/manualRun';
import type { Doing } from '../../../../shared/types';
import Paper from '../../../components/book/Paper';
import Rows from '../../../components/Rows';
import { useCalm } from '../../../hooks/useAppearance';
import type { Playback } from '../../../hooks/usePlayback';
import CodePane, { placeOf } from './CodePane';
import { answeredIn, questionOf, titleOf, type Phase } from '../view';
import styles from '../Work.module.css';

/** The line is marked by then, and the answer lands when the bead is there. */
const FLY_AFTER_MS = 1_150;
const FLY_MS = 620;

const textOf = ({ answers }: ManualPoint): string =>
  answers
    .map(({ of, text }) => [of, text].filter(Boolean).join('：'))
    .filter(Boolean)
    .join('\n');

function Answer({ point, isNew }: { point: ManualPoint; isNew: boolean }) {
  const { t } = useTranslation();
  const place = placeOf(point);
  const { state } = point;
  const says =
    state === 'told' || state === 'differs'
      ? textOf(point) || t('manualApp.work.answers.told')
      : t(`manualApp.work.answers.${state}`);
  const look =
    state === 'unclear' ? styles.answerOpen : state === 'none' || state === 'hardware' ? styles.answerNone : '';
  return (
    <div
      className={`${styles.answer} ${look} ${isNew ? `${styles.lands} ${place ? styles.landsLater : ''}` : ''}`}
      data-new={isNew ? '' : undefined}
      data-testid='answer'
    >
      <p>{questionOf(point)}</p>
      <Rows text={says} />
      {state === 'differs' && <p>{t('manualApp.work.answers.differs')}</p>}
      {place && (
        <small>
          {place.file}:{place.line}
        </small>
      )}
    </div>
  );
}

function AnswersPane({ part, playback }: { part: ManualPart | null; playback: Playback }) {
  const { t } = useTranslation();
  const body = useRef<HTMLDivElement>(null);
  const answered = part ? answeredIn(part, playback) : [];
  const { scene } = playback;
  const newest = scene?.kind === 'answer' ? scene.point : null;
  useEffect(() => {
    if (newest) body.current?.scrollTo({ top: body.current.scrollHeight });
  }, [newest]);
  // The newest goes last, wherever it stands in the checklist.
  const shown = [...answered.filter(({ id }) => id !== newest), ...answered.filter(({ id }) => id === newest)];
  return (
    <div className={styles.pane} data-testid='answers-pane'>
      <div className={styles.paneTitle}>
        <span>{t('manualApp.work.answers.title')}</span>
        {part && (
          <span>
            {answered.length} / {part.points.length}
          </span>
        )}
      </div>
      <div ref={body} className={styles.paneBody}>
        {shown.length === 0 && <p className={styles.empty}>{t('manualApp.work.answers.empty')}</p>}
        {shown.map((point) => (
          <Answer key={point.id} point={point} isNew={point.id === newest} />
        ))}
      </div>
    </div>
  );
}

function PaperPane({ part, phase, playback }: { part: ManualPart | null; phase: Phase; playback: Playback }) {
  const { t } = useTranslation();
  const { scene, isHidden, ticked } = playback;
  const isWaiting = phase === 'write' && scene?.kind !== 'block';
  const isRead = phase === 'review' && scene?.kind !== 'tick';
  const blocks = part ? part.blocks.filter((_, index) => !isHidden(part.id, 'block', index)) : [];
  const note = isRead ? 'reading' : isWaiting && blocks.length === 0 ? 'writing' : null;
  return (
    <div className={`${styles.pane} ${styles.sheet}`} data-testid='paper-pane'>
      <div className={styles.paneTitle}>
        <span>{t('manualApp.work.paper.title')}</span>
        <span>{note && t(`manualApp.work.paper.${note}`)}</span>
      </div>
      <div className={styles.paneBody}>
        {part && (
          <div className={styles.paperBox}>
            <Paper
              title={titleOf(part)}
              blocks={blocks}
              ticked={ticked(part)}
              newest={scene?.kind === 'block' ? blocks.length - 1 : null}
              waiting={phase === 'write'}
              remarks={part.remarks}
            />
            {isRead && <span className={styles.reading} />}
          </div>
        )}
      </div>
    </div>
  );
}

type Flight = { path: string; key: string };

/** Three panes side by side: the code, what it answered, and the text made of that. */
export default function Stage({
  id,
  detail,
  part,
  phase,
  doing,
  playback,
}: {
  id: string;
  detail: ManualDetail | null;
  part: ManualPart | null;
  phase: Phase;
  doing: Doing | null;
  playback: Playback;
}) {
  const { t } = useTranslation();
  const stage = useRef<HTMLDivElement>(null);
  const isCalm = useCalm();
  const [flight, setFlight] = useState<Flight | null>(null);
  const { scene } = playback;
  const flies = scene?.kind === 'answer' && !isCalm ? `${scene.part} ${scene.point}` : null;

  // An answer travels from the line that proves it to its place among the answers.
  useEffect(() => {
    setFlight(null);
    if (!flies) return undefined;
    const timer = setTimeout(() => {
      const [from, to] = ['[data-hit]', '[data-new]'].map((mark) => stage.current?.querySelector(mark));
      const frame = stage.current?.getBoundingClientRect();
      if (!from || !to || !frame) return;
      const [a, b] = [from.getBoundingClientRect(), to.getBoundingClientRect()];
      const within = (y: number) => Math.max(26, Math.min(frame.height - 20, y - frame.top));
      const [x1, y1] = [Math.min(a.right, b.left - 30) - frame.left, within(a.top + a.height / 2)];
      const [x2, y2] = [b.left - frame.left + 8, within(b.top + Math.min(b.height / 2, 30))];
      const bend = Math.max(60, Math.abs(x2 - x1) / 2);
      setFlight({ key: flies, path: `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}` });
    }, FLY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [flies]);
  useEffect(() => {
    if (!flight) return undefined;
    const timer = setTimeout(() => setFlight(null), FLY_MS);
    return () => clearTimeout(timer);
  }, [flight]);

  if (!detail || phase === 'plan') {
    return (
      <div className={styles.stage} data-testid='stage-planning'>
        <div className={styles.planning}>
          <div className={styles.shelfing} aria-hidden='true'>
            {[58, 74, 50, 86, 66, 78, 54].map((height, index) => (
              <i key={height} style={{ height, '--i': index } as React.CSSProperties} />
            ))}
          </div>
          <b>{t('manualApp.work.planning.title')}</b>
          <p>{t('manualApp.work.planning.hint')}</p>
        </div>
      </div>
    );
  }
  return (
    <div ref={stage} className={styles.stage} data-at={phase === 'check' ? 'code' : 'paper'} data-testid='stage'>
      <div className={styles.track}>
        <CodePane id={id} part={part} doing={doing} playback={playback} />
        <AnswersPane part={part} playback={playback} />
        <PaperPane part={part} phase={phase} playback={playback} />
      </div>
      {flight && (
        <svg key={flight.key} className={styles.fly} aria-hidden='true'>
          <path d={flight.path} pathLength='100' strokeDasharray='12 100'>
            <animate attributeName='stroke-dashoffset' from='12' to='-100' dur={`${FLY_MS}ms`} fill='freeze' />
          </path>
          <circle r='7'>
            <animateMotion
              path={flight.path}
              dur={`${FLY_MS}ms`}
              fill='freeze'
              calcMode='spline'
              keyTimes='0;1'
              keySplines='.3 .7 .2 1'
            />
          </circle>
        </svg>
      )}
    </div>
  );
}
