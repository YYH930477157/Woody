/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import type { ManualDetail } from '@/common/types/todo/manualRun';
import type { Working } from '../../../../shared/types';
import Press from '../../../components/Press';
import { actionOf, questionOf, titleOf, type Phase } from '../view';
import styles from '../Work.module.css';

/** The chats that work at the same time, side by side; pressing one brings it to the front. */
export default function Chats({
  working,
  detail,
  front,
  phase,
  onChoose,
}: {
  working: readonly Working[];
  detail: ManualDetail | null;
  front: Working | null;
  phase: Phase;
  onChoose: (id: number) => void;
}) {
  const { t } = useTranslation();
  const K = 'manualApp.work.chats';
  return (
    <div className={styles.chats} role='group' aria-label={t(`${K}.label`)} data-testid='chats'>
      {working.map((chat) => {
        const { id, part: about, title, points, doing } = chat;
        const part = detail?.parts.find((one) => one.id === about) ?? null;
        const open = part?.points.filter((point) => points.includes(point.id) && point.state === 'open') ?? [];
        // Two at one chapter are told apart by what they look for.
        const isShared = working.some((other) => other !== chat && other.part === about);
        const name =
          phase === 'read'
            ? title || points[0] || t(`${K}.sum`)
            : isShared && open.length > 0
              ? questionOf(open[0])
              : titleOf(part) || title;
        const isReading = phase === 'read';
        const isDone = part !== null && points.length > 0 && open.length === 0;
        const action = isDone ? t(`${K}.done`) : actionOf(t, { scene: null, doing, part, phase, name: title });
        return (
          <Press
            key={id}
            className={`${styles.chat} ${chat === front ? styles.chatFront : ''}`}
            aria-pressed={chat === front}
            data-testid='chat'
            onClick={() => onChoose(id)}
          >
            <b>
              <i aria-hidden='true' />
              <span title={name}>{name}</span>
              {isReading && points.length > 0 && <small>{t(`${K}.files`, { count: points.length })}</small>}
              {open.length > 0 && <small>{t(`${K}.open`, { count: open.length })}</small>}
            </b>
            <span title={action}>{action}</span>
          </Press>
        );
      })}
    </div>
  );
}
