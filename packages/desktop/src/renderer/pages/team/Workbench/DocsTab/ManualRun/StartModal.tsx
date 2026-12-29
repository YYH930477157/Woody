/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Message, Modal, Select, Switch } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import type { ManualState } from '@/common/types/todo/manualRun';
import { BuildRow, isOutput, ListRows, namedFor, OutputRow, Row, useChosenBuild, useChosenList } from './fields';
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
  const [modules, setModules] = useState<string[]>([]);
  const [typed, setTyped] = useState<string | null>(null);
  const [review, setReview] = useState(true);
  const [starting, setStarting] = useState(false);

  // A type or module of the list before says nothing about this one.
  const known = info?.types;
  const names = info?.names;
  useEffect(() => {
    if (known) setTypes((chosen) => chosen.filter((type) => known.includes(type)));
    if (names) setModules((chosen) => chosen.filter((name) => names.includes(name)));
  }, [known, names]);
  // The name tells a manual of some modules from the whole one, until the user gives one.
  const part = modules.length === 1 ? modules[0] : t(`${MANUAL_K}.start.modulesFile`, { count: modules.length });
  const file = typed ?? (modules.length > 0 ? namedFor(output, part) : output);

  const start = async () => {
    setStarting(true);
    try {
      await ipcBridge.manualRun.start.invoke({
        team_id,
        list,
        ...(sheet ? { sheet } : {}),
        types,
        ...(modules.length > 0 ? { modules } : {}),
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
        {names && names.length > 1 && (
          <Row label={t(`${MANUAL_K}.start.modules`)} hint={t(`${MANUAL_K}.start.modulesHint`)}>
            <Select
              mode='multiple'
              allowClear
              value={modules}
              placeholder={t(`${MANUAL_K}.start.modulesAll`)}
              options={names}
              onChange={setModules}
              data-testid='manual-start-modules'
            />
          </Row>
        )}
        <BuildRow {...builds} />
        <OutputRow file={file} onChange={setTyped} testId='manual-start' />
        <Row label={t(`${MANUAL_K}.start.review`)} hint={t(`${MANUAL_K}.start.reviewHint`)}>
          <div>
            <Switch size='small' checked={review} onChange={setReview} aria-label={t(`${MANUAL_K}.start.review`)} />
          </div>
        </Row>
      </div>
    </Modal>
  );
}
