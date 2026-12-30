/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ManualDetail, ManualOverview, ManualPart } from '@/common/types/todo/manualRun';
import { shareOf } from '../../../shared/percent';
import type { Working } from '../../../shared/types';
import type { Playback } from '../../hooks/usePlayback';
import Press from '../../components/Press';
import { questionOf, titleOf, type Phase } from './view';
import styles from './Work.module.css';

const STEPS = ['check', 'write', 'review'] as const;
type State = 'done' | 'now' | 'wait';

const Dot = ({ share }: { share: number }) => (
  <svg className={styles.dot} viewBox='0 0 24 24' aria-hidden='true'>
    <circle cx='12' cy='12' r='10' />
    <circle className={styles.arc} cx='12' cy='12' r='10' pathLength='100' strokeDashoffset={100 - 100 * share} />
    <path d='m7.5 12.5 3 3 6-6.5' />
  </svg>
);

function Questions({ part, asked, playback }: { part: ManualPart; asked: Set<string>; playback: Playback }) {
  return (
    <ul className={styles.questions}>
      {part.points.map((point) => {
        const { id, state } = point;
        const open = state === 'open' || playback.isHidden(part.id, 'point', id);
        const kind = open ? (asked.has(id) ? 'asked' : '') : state === 'unclear' ? 'unclear' : 'told';
        const mark = open ? (asked.has(id) ? '' : '·') : state === 'unclear' ? '?' : '✓';
        return (
          <li key={id} className={kind ? styles[kind] : undefined}>
            <i>{mark}</i>
            {questionOf(point)}
          </li>
        );
      })}
    </ul>
  );
}

function Task({
  part,
  state,
  phase,
  asked,
  playback,
  isOpen,
  onToggle,
  onRead,
}: {
  part: ManualPart;
  state: State;
  phase: Phase;
  asked: Set<string>;
  playback: Playback;
  isOpen: boolean;
  onToggle: () => void;
  onRead: () => void;
}) {
  const { t } = useTranslation();
  const K = 'manualApp.work.tasks';
  const hidden = part.points.filter(({ id }) => playback.isHidden(part.id, 'point', id)).length;
  const known = part.points.filter(({ state: known }) => known !== 'open').length - hidden;
  const counts = { done: known, total: part.points.length };
  const at = state === 'done' ? STEPS.length : state === 'now' ? STEPS.indexOf(phase as 'check') : stepOf(part);
  const label =
    part.needs === 'empty'
      ? t(`${K}.empty`)
      : state === 'done'
        ? t(`${K}.done`)
        : state === 'wait'
          ? t(`${K}.wait`)
          : t(`${K}.now.${phase}`, counts);
  const notes: Record<(typeof STEPS)[number], string> = {
    check: t(`${K}.count`, counts),
    write: at > 1 ? t(`${K}.written`) : '',
    review: at > 2 ? t(`${K}.agreed`) : '',
  };
  return (
    <li className={`${styles.task} ${styles[state]} ${isOpen ? styles.open : ''}`} data-testid={`task-${part.id}`}>
      <Press className={styles.taskHead} aria-expanded={isOpen} onClick={onToggle}>
        <Dot share={state === 'done' ? 1 : shareOf(part)} />
        <b>{titleOf(part)}</b>
        <small>{label}</small>
      </Press>
      <div className={styles.fold}>
        <div>
          <div className={styles.steps}>
            {STEPS.map((step, index) => (
              <div
                key={step}
                className={`${styles.step} ${index < at ? styles.stepDone : index === at ? styles.stepNow : ''}`}
              >
                <div>
                  <span>{t(`${K}.steps.${step}`)}</span>
                  <span>{notes[step]}</span>
                </div>
                {step === 'check' && <Questions part={part} asked={asked} playback={playback} />}
              </div>
            ))}
            {part.blocks.length > 0 && (
              <Press className='!text-primary !font-600 !text-13px !py-4px' onClick={onRead}>
                {t(`${K}.read`)}
              </Press>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}
const stepOf = ({ needs, points }: ManualPart): number => {
  if (needs === 'check') return points.some(({ state }) => state !== 'open') ? 0 : -1;
  return { write: 1, review: 2, nothing: 3, empty: 3 }[needs];
};

/** Every chapter with how far it is, and the questions its text is made of. */
export default function Tasks({
  detail,
  front,
  working,
  phase,
  isRunning,
  isBuilt,
  playback,
  onRead,
  overview,
  isReading,
  onOverview,
}: {
  detail: ManualDetail | null;
  front: ManualPart | null;
  working: readonly Working[];
  phase: Phase;
  isRunning: boolean;
  isBuilt: boolean;
  playback: Playback;
  onRead: (part: ManualPart) => void;
  overview: ManualOverview | null;
  /** The code is read through at the moment. */
  isReading: boolean;
  onOverview: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const list = useRef<HTMLOListElement>(null);
  const parts = detail?.parts ?? [];
  const asked = new Set(working.length > 0 ? working.flatMap(({ points }) => points) : detail?.now?.points);
  // Several chapters are checked at the same time; the one in front is open.
  const isDone = ({ needs, id }: ManualPart) =>
    ['nothing', 'empty'].includes(needs) && (id !== front?.id || !isRunning);
  const building = phase === 'build' && isRunning;
  const hasFiles = isReading || overview !== null;
  const read = overview?.reading ?? { done: 0, total: 0 };
  const done = parts.filter(isDone).length + (isBuilt ? 1 : 0) + (hasFiles && !isReading ? 1 : 0);
  const all = parts.length + 1 + (hasFiles ? 1 : 0);
  // The chapter in work stays in sight while the user leaves the list alone.
  useEffect(() => {
    const task = list.current?.querySelector<HTMLElement>(`.${styles.now}`);
    if (!list.current || !task) return;
    // Only the list moves, never the page around it.
    const { top, bottom } = task.getBoundingClientRect();
    const frame = list.current.getBoundingClientRect();
    if (top < frame.top || bottom > frame.bottom) list.current.scrollTop += top - frame.top;
  }, [front?.id]);
  return (
    <>
      <div className={styles.listTitle}>
        <span>{t('manualApp.work.tasks.title')}</span>
        {parts.length > 0 && (
          <span data-testid='tasks-count'>
            {done} / {all}
          </span>
        )}
      </div>
      <ol ref={list} className={styles.tasks} data-testid='tasks'>
        {hasFiles && (
          <li className={`${styles.task} ${isReading ? styles.now : styles.done}`} data-testid='task-files'>
            <Press className={styles.taskHead} disabled={!overview?.described} onClick={onOverview}>
              <Dot share={isReading ? read.done / Math.max(1, read.total) : 1} />
              <b>{t('manualApp.work.tasks.files')}</b>
              <small>
                {isReading ? t('manualApp.work.tasks.count', read) : t('manualApp.work.tasks.architecture')}
              </small>
            </Press>
          </li>
        )}
        {parts.length === 0 && <li className={styles.empty}>{t('manualApp.work.tasks.none')}</li>}
        {parts.map((part) => {
          const isFront = part.id === front?.id;
          const isWorked = part.needs === 'check' && working.some((chat) => chat.part === part.id);
          const isNow = !building && !isBuilt && (isFront || isWorked);
          const state: State = isNow ? 'now' : isDone(part) ? 'done' : 'wait';
          const isOpen = open[part.id] ?? (isNow && isFront && isRunning);
          return (
            <Task
              key={part.id}
              part={part}
              state={state}
              phase={isFront ? phase : 'check'}
              asked={asked}
              playback={playback}
              isOpen={isOpen}
              onToggle={() => setOpen((before) => ({ ...before, [part.id]: !isOpen }))}
              onRead={() => onRead(part)}
            />
          );
        })}
        {parts.length > 0 && (
          <li className={`${styles.task} ${isBuilt ? styles.done : building ? styles.now : styles.wait}`}>
            <Press className={styles.taskHead} disabled>
              <Dot share={isBuilt ? 1 : building ? 0.5 : 0} />
              <b>{t('manualApp.work.tasks.word')}</b>
              <small>{t(`manualApp.work.tasks.${isBuilt ? 'done' : building ? 'building' : 'wait'}`)}</small>
            </Press>
          </li>
        )}
      </ol>
    </>
  );
}
