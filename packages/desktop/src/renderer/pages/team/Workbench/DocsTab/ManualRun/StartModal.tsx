/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Input, Message, Modal, Switch } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import type { ManualState } from '@/common/types/todo/manualRun';
import { BuildRow, ListRows, Row, useChosenBuild, useChosenList } from './fields';
import { manualError, MANUAL_K } from './useManualRun';

/** Chooses the requirement list, the types and the file, shows the build, and starts the manual. */
export default function StartModal({
  team_id,
  state,
  output,
  onClose,
  onStarted,
  onWithout,
}: {
  team_id: string;
  state: ManualState;
  /** The proposed file. */
  output: string;
  onClose: () => void;
  onStarted: () => void;
  /** Hands the job to the expert's chat, for projects without a standard list. */
  onWithout: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const chosen = useChosenList(state.run?.list ?? '');
  const { list, sheet, info } = chosen;
  const builds = useChosenBuild(team_id, state.run?.build ?? null);
  const [types, setTypes] = useState<string[]>(state.run?.types ?? []);
  const [file, setFile] = useState(output);
  const [review, setReview] = useState(true);
  const [starting, setStarting] = useState(false);

  // A type of the list before says nothing about this one.
  const known = info?.types;
  useEffect(() => {
    if (known) setTypes((chosen) => chosen.filter((type) => known.includes(type)));
  }, [known]);

  const start = async () => {
    setStarting(true);
    try {
      await ipcBridge.manualRun.start.invoke({
        team_id,
        list,
        ...(sheet ? { sheet } : {}),
        types,
        output: file.trim(),
        review,
        ...(builds.build ? { build: builds.build } : {}),
        ...(state.run ? { restart: true } : {}),
      });
      Message.success(t(`${MANUAL_K}.start.started`));
      onStarted();
    } catch (error) {
      console.error('[Workbench] starting the manual failed:', error);
      Message.error(manualError(t, error));
    } finally {
      setStarting(false);
    }
  };

  const ready = state.template && info && /\.docx$/i.test(file.trim()) && (types.length > 0 || !known?.length);
  return (
    <Modal
      visible
      title={t(`${MANUAL_K}.start.title`)}
      onCancel={onClose}
      style={{ width: 600 }}
      footer={
        <div className='flex items-center gap-8px'>
          <Button type='text' size='small' data-testid='manual-start-without' onClick={onWithout}>
            {t(`${MANUAL_K}.start.without`)}
          </Button>
          <Button
            type='primary'
            className='!ms-auto'
            disabled={!ready}
            loading={starting}
            data-testid='manual-start-begin'
            onClick={() => void start()}
          >
            {t(`${MANUAL_K}.start.begin`)}
          </Button>
        </div>
      }
    >
      <div className='flex flex-col gap-14px' data-testid='manual-start'>
        {!state.template && (
          <Alert
            type='warning'
            content={t(`${MANUAL_K}.start.noTemplate`)}
            action={
              <Button size='mini' onClick={() => void navigate('/settings/doc-standards')}>
                {t(`${MANUAL_K}.start.openStandards`)}
              </Button>
            }
          />
        )}
        {state.run && (
          <Alert
            type={state.run.built ? 'info' : 'warning'}
            content={t(`${MANUAL_K}.start.${state.run.built ? 'replace' : 'restart'}`)}
            data-testid='manual-start-restart'
          />
        )}
        <ListRows team_id={team_id} chosen={chosen} testId='manual-start' />
        {known && known.length > 0 && (
          <Row label={t(`${MANUAL_K}.start.types`)} hint={t(`${MANUAL_K}.start.typesHint`)}>
            <Checkbox.Group options={known} value={types} onChange={setTypes} />
          </Row>
        )}
        <BuildRow {...builds} />
        <Row label={t(`${MANUAL_K}.start.output`)}>
          <Input value={file} onChange={setFile} data-testid='manual-start-output' />
        </Row>
        <Row label={t(`${MANUAL_K}.start.review`)} hint={t(`${MANUAL_K}.start.reviewHint`)}>
          <div>
            <Switch size='small' checked={review} onChange={setReview} aria-label={t(`${MANUAL_K}.start.review`)} />
          </div>
        </Row>
      </div>
    </Modal>
  );
}
