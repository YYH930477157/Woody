/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './Book.module.css';

/** More leaves than these say nothing more. */
const LEAVES = 6;

/** The chapters gather and the cover closes over them. `isStill`: it is there already. */
export default function Book({
  name,
  chapters,
  date,
  isStill,
}: {
  name: string;
  chapters: number;
  date: string;
  isStill: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className={`${styles.bind} ${isStill ? styles.still : ''}`} aria-hidden='true'>
      {Array.from({ length: Math.min(LEAVES, Math.max(1, chapters)) }, (_, index) => (
        <span key={index} className={styles.leaf} style={{ '--i': index } as CSSProperties} />
      ))}
      <div className={styles.cover}>
        <b>{name}</b>
        <span>{t('manualApp.work.book')}</span>
        <small>{date}</small>
      </div>
    </div>
  );
}
