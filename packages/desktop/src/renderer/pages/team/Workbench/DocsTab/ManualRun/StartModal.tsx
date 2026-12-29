/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Message, Modal, Switch } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import type { ManualState } from '@/common/types/todo/manualRun';
import { BuildRow, isOutput, ListRows, OutputRow, Row, useChosenBuild, useChosenList } from './fields';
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

  // Why the button is grey, in the order of the dialog.
  const missing = [
    ...(info ? [] : ['list']),
    ...(known?.length && types.length === 0 ? ['types'] : []),
    ...(isOutput(file) ? [] : ['output']),
  ].map((what) => t(`${MANUAL_K}.start.missing.${what}`));
  const again = state.run ? 'again' : 'title';
  return (
    <Modal
      visible
      title={t(`${MANUAL_K}.start.${again}`)}
      onCancel={onClose}
      style={{ width: 600 }}
      footer={
        <div className='flex items-center gap-8px'>
          <Button type='text' size='small' data-testid='manual-start-without' onClick={onWithout}>
            {t(`${MANUAL_K}.start.without`)}
          </Button>
          <span className='ms-auto text-12px text-t-tertiary' data-testid='manual-start-missing'>
            {missing.length > 0 &&
              t(`${MANUAL_K}.start.missingFirst`, { list: missing.join(t(`${MANUAL_K}.start.missingAnd`)) })}
          </span>
          <Button
            type='primary'
            disabled={missing.length > 0}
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
        {state.run && (
          <Alert
            type={state.run.built ? 'info' : 'warning'}
            content={t(`${MANUAL_K}.start.${state.run.built ? 'replace' : 'restart'}`)}
            data-testid='manual-start-restart'
          />
        )}
        <Row label={t(`${MANUAL_K}.start.template`)}>
          <div className='flex items-center gap-8px min-w-0'>
            <span className='min-w-0 truncate text-13px' data-testid='manual-start-template'>
              {'name' in state.template
                ? state.template.name
                : t(`${MANUAL_K}.start.builtin.${state.template.builtin}`)}
            </span>
            <Button size='mini' type='text' onClick={() => void navigate('/settings/doc-standards')}>
              {t(`${MANUAL_K}.start.changeTemplate`)}
            </Button>
          </div>
        </Row>
        <ListRows team_id={team_id} chosen={chosen} testId='manual-start' />
        {known && known.length > 0 && (
          <Row label={t(`${MANUAL_K}.start.types`)} hint={t(`${MANUAL_K}.start.typesHint`)}>
            <Checkbox.Group options={known} value={types} onChange={setTypes} />
          </Row>
        )}
        <BuildRow {...builds} />
        <OutputRow file={file} onChange={setFile} testId='manual-start' />
        <Row label={t(`${MANUAL_K}.start.review`)} hint={t(`${MANUAL_K}.start.reviewHint`)}>
          <div>
            <Switch size='small' checked={review} onChange={setReview} aria-label={t(`${MANUAL_K}.start.review`)} />
          </div>
        </Row>
      </div>
    </Modal>
  );
}
