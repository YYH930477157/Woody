/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './Lcd.module.css';

const SEGMENTS: Record<string, string> = {
  a: '4,2 20,2 17,6 7,6',
  b: '21,3 21,20 19.5,21.5 17,19 17,7',
  c: '19.5,22.5 21,24 21,41 17,37 17,25',
  d: '7,38 17,38 20,42 4,42',
  e: '4.5,22.5 7,25 7,37 3,41 3,24',
  f: '3,3 7,7 7,19 4.5,21.5 3,20',
  g: '8,20 16,20 18.5,22 16,24 8,24 5.5,22',
};
const LIT = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];
const MARKS = ['read', 'check', 'write', 'review', 'build'] as const;
export type Mark = (typeof MARKS)[number];

/** Hours, minutes and seconds as a clock shows them. */
export function clockText(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  const two = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

/** The display of a meter: how far the manual is, how long it took, and which step is on. */
export default function Lcd({ percent, spent_ms, mark }: { percent: number; spent_ms: number; mark: Mark | null }) {
  const { t } = useTranslation();
  const shown = String(percent).padStart(3, ' ');
  return (
    <div className={styles.lcd} role='img' aria-label={t('manualApp.work.percent', { percent })} data-testid='lcd'>
      <div className={styles.row}>
        <div className={styles.digits}>
          {[0, 1, 2].map((place) => (
            <svg key={place} viewBox='0 0 24 44'>
              {Object.entries(SEGMENTS).map(([name, points]) => (
                <polygon
                  key={name}
                  points={points}
                  className={shown[place] !== ' ' && LIT[Number(shown[place])].includes(name) ? styles.on : undefined}
                />
              ))}
            </svg>
          ))}
        </div>
        <span className={styles.unit}>%</span>
        <div className={styles.side}>
          {t('manualApp.work.spent')}
          <b>{clockText(spent_ms)}</b>
        </div>
      </div>
      <ol className={styles.marks}>
        {MARKS.map((entry) => (
          <li key={entry} className={entry === mark ? styles.on : undefined}>
            {t(`manualApp.work.marks.${entry}`)}
          </li>
        ))}
      </ol>
    </div>
  );
}
