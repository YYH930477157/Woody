/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Input, Message, Modal } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { ManualView } from '@/common/types/todo/manualRun';
import { Row } from './fields';
import styles from './ManualRun.module.css';
import { manualError, MANUAL_K } from './useManualRun';

/** Has some chapters of a finished manual written again, as the user says; the others stay as they are. */
export default function ReviseModal({
  team_id,
  run,
  onClose,
  onStarted,
}: {
  team_id: string;
  run: ManualView;
  onClose: () => void;
  onStarted: () => void;
}) {
  const { t } = useTranslation();
  const [wishes, setWishes] = useState<Record<string, string>>({});
  const [starting, setStarting] = useState(false);
  const given = Object.fromEntries(Object.entries(wishes).filter(([, wish]) => wish.trim()));

  const start = async () => {
    setStarting(true);
    try {
      await ipcBridge.manualRun.revise.invoke({ team_id, wishes: given });
      onStarted();
    } catch (error) {
      console.error('[Workbench] changing chapters of the manual failed:', error);
      Message.error(manualError(t, error));
    } finally {
      setStarting(false);
    }
  };

  return (
    <Modal
      visible
      title={t(`${MANUAL_K}.revise.title`)}
      className={styles.dialog}
      style={{ width: 600 }}
      onCancel={onClose}
      onOk={() => void start()}
      okText={t(`${MANUAL_K}.revise.begin`)}
      okButtonProps={{ disabled: Object.keys(given).length === 0 }}
      confirmLoading={starting}
    >
      <div className='flex flex-col gap-14px' data-testid='manual-revise'>
        <div className='text-12px leading-18px text-t-secondary'>{t(`${MANUAL_K}.revise.hint`)}</div>
        {run.edited && <Alert type='warning' content={t(`${MANUAL_K}.revise.edited`)} />}
        {run.chapters.map(({ id, title }) => (
          <Row key={id} label={title}>
            <Input.TextArea
              value={wishes[id] ?? ''}
              autoSize={{ minRows: 1, maxRows: 6 }}
              maxLength={2000}
              placeholder={t(`${MANUAL_K}.revise.placeholder`)}
              aria-label={title}
              data-testid={`manual-revise-${id}`}
              onChange={(wish) => setWishes((before) => ({ ...before, [id]: wish }))}
            />
          </Row>
        ))}
      </div>
    </Modal>
  );
}
