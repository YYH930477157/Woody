/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Input, Message, Modal, Select, Switch } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { ManualState } from '@/common/types/todo/manualRun';
import { useWorkbenchDocuments } from '../../useWorkbenchData';
import { manualError, MANUAL_K } from './useManualRun';

const LIST_EXTENSIONS = ['xlsx', 'xlsm'];
const nameOf = (file: string): string => file.split(/[\\/]/).at(-1) ?? file;

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className='flex flex-col gap-4px'>
      <div className='text-13px font-500 text-t-primary'>{label}</div>
      {children}
      {hint && <div className='text-12px leading-18px text-t-tertiary'>{hint}</div>}
    </div>
  );
}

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
  const { list: folder } = useWorkbenchDocuments(team_id, 'requirements', true);
  const lists = (folder?.files ?? []).filter((file) => LIST_EXTENSIONS.includes(file.ext));
  const [list, setList] = useState(state.run?.list ?? '');
  const [sheet, setSheet] = useState<string | undefined>();
  const [types, setTypes] = useState<string[]>(state.run?.types ?? []);
  const [file, setFile] = useState(output);
  const [review, setReview] = useState(true);
  const [starting, setStarting] = useState(false);
  const info = useSWR(
    list ? `manual-run/list/${list}/${sheet ?? ''}` : null,
    () => ipcBridge.manualRun.listInfo.invoke({ list, ...(sheet ? { sheet } : {}) }),
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  const build = useSWR(`manual-run/build/${team_id}`, () => ipcBridge.manualRun.build.invoke({ team_id }));

  // A type of the list before says nothing about this one.
  const known = info.data?.types;
  useEffect(() => {
    if (known) setTypes((chosen) => chosen.filter((type) => known.includes(type)));
  }, [known]);

  const chooseList = (next: string) => {
    setSheet(undefined);
    setList(next);
  };
  const browse = async () => {
    const picked = await ipcBridge.dialog.showOpen.invoke({
      properties: ['openFile'],
      filters: [{ name: t(`${MANUAL_K}.start.list`), extensions: LIST_EXTENSIONS }],
    });
    if (picked?.[0]) chooseList(picked[0]);
  };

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

  const ready =
    state.template && info.data && !info.error && /\.docx$/i.test(file.trim()) && (types.length > 0 || !known?.length);
  const options = [...new Set([...(list ? [list] : []), ...lists.map((entry) => entry.path)])];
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
        <Row label={t(`${MANUAL_K}.start.list`)}>
          <div className='flex gap-8px'>
            <Select
              className='flex-1 min-w-0'
              value={list || undefined}
              placeholder={t(`${MANUAL_K}.start.listPlaceholder`)}
              options={options.map((entry) => ({ value: entry, label: nameOf(entry) }))}
              onChange={chooseList}
              data-testid='manual-start-list'
            />
            <Button onClick={() => void browse()}>{t(`${MANUAL_K}.start.browse`)}</Button>
          </div>
          {info.error ? (
            <div className='text-12px text-danger' data-testid='manual-start-list-failed'>
              {t(`${MANUAL_K}.start.listFailed`)}
            </div>
          ) : (
            info.data && (
              <div className='text-12px text-t-tertiary'>{t(`${MANUAL_K}.start.listInfo`, { ...info.data })}</div>
            )
          )}
        </Row>
        {info.data && info.data.sheets.length > 1 && (
          <Row label={t(`${MANUAL_K}.start.sheet`)}>
            <Select value={sheet ?? info.data.sheet} options={info.data.sheets} onChange={setSheet} />
          </Row>
        )}
        {known && known.length > 0 && (
          <Row label={t(`${MANUAL_K}.start.types`)} hint={t(`${MANUAL_K}.start.typesHint`)}>
            <Checkbox.Group options={known} value={types} onChange={setTypes} />
          </Row>
        )}
        <Row label={t(`${MANUAL_K}.start.build`)} hint={build.data ? t(`${MANUAL_K}.start.buildHint`) : undefined}>
          {build.data ? (
            <div className='font-mono text-12px text-t-primary break-all' data-testid='manual-start-build'>
              {build.data}
            </div>
          ) : (
            !build.isLoading && <Alert type='warning' content={t(`${MANUAL_K}.start.noBuild`)} />
          )}
        </Row>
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
