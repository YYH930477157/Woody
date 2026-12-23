/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Input, Message, Modal, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { ManualChanges, ManualView } from '@/common/types/todo/manualRun';
import { BuildRow, ListRows, Row, useChosenBuild, useChosenList } from './fields';
import { manualError, MANUAL_K } from './useManualRun';

/** What is different from the last version, and what that means for the work. */
function Changes({ changes }: { changes: ManualChanges }) {
  const { t } = useTranslation();
  const { list, code, build, recheck, places, chapters, unplaced } = changes;
  const nothing = list.added + list.changed + list.removed + (code ?? 1) + chapters.length === 0 && !build;
  const text = (key: string, values?: Record<string, string | number>) => t(`${MANUAL_K}.update.${key}`, values);
  if (nothing) return <div>{text('nothing')}</div>;
  return (
    <>
      <div>{text('listChanges', { ...list })}</div>
      <div>{code === null ? text('codeUnknown') : text('codeChanges', { count: code })}</div>
      {build && (
        <div className='text-warning break-words'>
          {build.now === null
            ? text('buildGone', { before: build.before })
            : text('buildChanged', { before: build.before, now: build.now })}
        </div>
      )}
      <div className='font-500 text-t-primary'>{text('recheck', { count: recheck })}</div>
      {places > 0 && <div>{text('places', { count: places })}</div>}
      {chapters.length > 0 && <div>{text('chapters', { list: chapters.join(', ') })}</div>}
      {unplaced.length > 0 && <div>{text('unplaced', { list: unplaced.join(', ') })}</div>}
    </>
  );
}

/** Brings a manual to a new list and the code as it is now, after showing what that takes. */
export default function UpdateModal({
  team_id,
  run,
  output,
  onClose,
  onStarted,
}: {
  team_id: string;
  run: ManualView;
  /** The proposed file. */
  output: string;
  onClose: () => void;
  onStarted: () => void;
}) {
  const { t } = useTranslation();
  const chosen = useChosenList(run.list, run.sheet ?? undefined);
  const { list, sheet, info } = chosen;
  const builds = useChosenBuild(team_id, run.build);
  const { build } = builds;
  const [file, setFile] = useState(output);
  const [cover, setCover] = useState(run.cover);
  const [starting, setStarting] = useState(false);
  const input = { team_id, list, ...(sheet ? { sheet } : {}), ...(build ? { build } : {}) };
  const changes = useSWR(
    info && !builds.isLoading ? `manual-run/changes/${JSON.stringify(input)}` : null,
    () => ipcBridge.manualRun.changes.invoke(input),
    { revalidateOnFocus: false, shouldRetryOnError: false, dedupingInterval: 0 }
  );

  const update = async () => {
    setStarting(true);
    try {
      await ipcBridge.manualRun.update.invoke({ ...input, output: file.trim(), cover });
      Message.success(t(`${MANUAL_K}.update.started`));
      onStarted();
    } catch (error) {
      console.error('[Workbench] updating the manual failed:', error);
      Message.error(manualError(t, error));
    } finally {
      setStarting(false);
    }
  };

  const ready = Boolean(info && changes.data && !changes.error && /\.docx$/i.test(file.trim()));
  return (
    <Modal
      visible
      title={t(`${MANUAL_K}.update.title`)}
      style={{ width: 600 }}
      onCancel={onClose}
      onOk={() => void update()}
      okText={t(`${MANUAL_K}.update.begin`)}
      okButtonProps={{ disabled: !ready }}
      confirmLoading={starting}
    >
      <div className='flex flex-col gap-14px' data-testid='manual-update'>
        <div className='text-12px leading-18px text-t-secondary'>{t(`${MANUAL_K}.update.hint`)}</div>
        <ListRows team_id={team_id} chosen={chosen} testId='manual-update' />
        <BuildRow {...builds} />
        {info &&
          (changes.error ? (
            <Alert
              type='error'
              content={t(`${MANUAL_K}.update.failed`, { message: manualError(t, changes.error) })}
              data-testid='manual-update-failed'
            />
          ) : (
            <div
              className='flex flex-col gap-2px px-10px py-8px rd-6px bg-fill-1 text-12px leading-20px text-t-secondary'
              data-testid='manual-update-changes'
            >
              {changes.data ? (
                <Changes changes={changes.data} />
              ) : (
                <span className='flex items-center gap-6px'>
                  <Spin size={14} /> {t(`${MANUAL_K}.update.comparing`)}
                </span>
              )}
            </div>
          ))}
        {cover.length > 0 && (
          <Row label={t(`${MANUAL_K}.update.cover`)} hint={t(`${MANUAL_K}.update.coverHint`)}>
            {cover.map((entry, index) => (
              <div key={entry.from} className='flex items-center gap-8px'>
                <span className='flex-1 min-w-0 truncate text-12px text-t-secondary' title={entry.from}>
                  {entry.from}
                </span>
                <Input
                  size='small'
                  className='flex-1 min-w-0'
                  value={entry.to}
                  aria-label={entry.from}
                  onChange={(to) =>
                    setCover((before) => before.map((other, at) => (at === index ? { ...other, to } : other)))
                  }
                />
              </div>
            ))}
          </Row>
        )}
        <Row label={t(`${MANUAL_K}.start.output`)}>
          <Input value={file} onChange={setFile} data-testid='manual-update-output' />
        </Row>
      </div>
    </Modal>
  );
}
