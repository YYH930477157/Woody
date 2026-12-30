/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { glyphOf, Phase } from './view';
import styles from './Work.module.css';

type Kind = ReturnType<typeof glyphOf>;

/** A drawing for each kind of work, moving as the work does. */
function Glyph({ kind }: { kind: Kind }) {
  const drawing: Record<Kind, React.ReactNode> = {
    search: (
      <g>
        <path d='M4 26h10M4 20h7' />
        <g className={styles.lens}>
          <circle cx='17' cy='13' r='7' />
          <path d='m22 18 6 6' />
        </g>
      </g>
    ),
    match: <path className={styles.drawn} d='m6 17 7 7L27 9' />,
    write: (
      <g>
        <path d='M5 27h22' />
        <path className={styles.pen} d='m9 21 1-5L21 5l4 4-11 11z' />
      </g>
    ),
    review: (
      <g>
        <path d='M7 4h18v24H7z' />
        <path className={styles.bar} d='M3 16h26' />
      </g>
    ),
    build: (
      <g>
        <path d='M6 24h20' />
        <path className={styles.sheetTwo} d='M6 18h20' />
        <path className={styles.sheetOne} d='M6 12h20' />
      </g>
    ),
    plan: (
      <g>
        <path d='M6 24h20' />
        <path className={styles.sheetTwo} d='M6 18h14' />
        <path className={styles.sheetOne} d='M6 12h20' />
      </g>
    ),
    read: null,
    check: null,
  };
  return (
    <div className={styles.glyph} data-kind={kind}>
      <svg
        key={kind}
        viewBox='0 0 32 32'
        fill='none'
        stroke='currentColor'
        strokeWidth='2.4'
        strokeLinecap='round'
        strokeLinejoin='round'
        aria-hidden='true'
      >
        {drawing[kind]}
      </svg>
    </div>
  );
}

/** One line that moves up when another takes its place. */
function ActionLine({ text }: { text: string }) {
  const [lines, setLines] = useState([{ id: 0, text }]);
  useEffect(() => {
    setLines((before) => {
      const last = before.at(-1)!;
      return last.text === text ? before : [last, { id: last.id + 1, text }];
    });
  }, [text]);
  return (
    <div className={styles.act} aria-live='polite' data-testid='action'>
      {lines.map((line, index) => (
        <span key={line.id} className={index < lines.length - 1 ? styles.off : undefined} title={line.text}>
          {line.text}
        </span>
      ))}
    </div>
  );
}

const RAIL: Phase[] = ['read', 'check', 'write', 'review'];

/** What is written at the moment, and what exactly is being done about it. */
export default function Headline({
  title,
  where,
  action,
  glyph,
  phase,
  hint,
  wasRead,
  children,
}: {
  title: string;
  where: string;
  action: string;
  glyph: Kind;
  phase: Phase;
  hint: string;
  /** Whether the code was read through: a manual from before that has no such step. */
  wasRead: boolean;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const rail = RAIL.filter((step) => step !== 'read' || wasRead);
  // The plan comes when the code has been read.
  const at = phase === 'build' ? rail.length : phase === 'plan' ? (wasRead ? 0.5 : -1) : rail.indexOf(phase);
  return (
    <>
      <div className={styles.headline}>
        <Glyph kind={glyph} />
        <div className={styles.nowText}>
          <h1>
            <span data-testid='work-title'>{title}</span>
            <small>{where}</small>
          </h1>
          <ActionLine text={action} />
        </div>
        {children}
      </div>
      <div className={styles.rail}>
        <ol>
          {rail.map((step, index) => (
            <li key={step} className={index < at ? styles.railDone : index === at ? styles.railOn : undefined}>
              {t(`manualApp.work.rail.${step}`)}
            </li>
          ))}
        </ol>
        <span className={styles.hint}>{hint}</span>
      </div>
    </>
  );
}
