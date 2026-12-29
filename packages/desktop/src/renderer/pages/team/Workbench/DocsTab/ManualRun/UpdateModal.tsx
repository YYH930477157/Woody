/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Message, Modal, Select, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { ManualChanges, ManualView } from '@/common/types/todo/manualRun';
import {
  BuildRow,
  CoverFields,
  coverDraft,
  coverFilled,
  isOutput,
  ListRows,
  namedFor,
  OutputRow,
  partName,
  Row,
  useChosenBuild,
  useChosenList,
} from './fields';
import styles from './ManualRun.module.css';
import { manualError, MANUAL_K } from './useManualRun';

/** What is different from the last version, and what that means for the work. */
function Changes({ changes }: { changes: ManualChanges }) {
  const { t } = useTranslation();
  const { list, code, build, recheck, places, chapters, unplaced, types } = changes;
  const nothing =
    list.added + list.changed + list.removed + (code ?? 1) + chapters.length + unplaced.length === 0 &&
    !build &&
    !types;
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
      {types && <div data-testid='manual-update-types'>{text('types')}</div>}
      <div className='font-500 text-t-primary'>{text('recheck', { count: recheck })}</div>
      {places > 0 && <div>{text('places', { count: places })}</div>}
      {chapters.length > 0 && (
        <div>{text('chapters', { list: chapters.join(t('team.workbench.docs.manualRun.and')) })}</div>
      )}
      {unplaced.length > 0 && (
        <div>{text('unplaced', { list: unplaced.join(t('team.workbench.docs.manualRun.and')) })}</div>
      )}
    </>
  );
}

/** Stands for all modules that are not written yet. */
const REST = '\n';

/** Brings a manual to a new list and the code as it is now, after showing what that takes. */
export default function UpdateModal({
  team_id,
  run,
  output,
  whole = false,
  onClose,
  onStarted,
}: {
  team_id: string;
  run: ManualView;
  /** Opened to write the modules a manual of some modules lacks. */
  whole?: boolean;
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
  const [typed, setTyped] = useState<string | null>(null);
  const [cover, setCover] = useState(() => coverDraft(run.cover, dayjs().format('YYYY-MM-DD')));
  const [starting, setStarting] = useState(false);
  const [more, setMore] = useState<string[]>(whole ? [REST] : []);
  const others = run.only.length ? (info?.names ?? []).filter((name) => !run.only.includes(name)) : [];
  const isWhole = more.includes(REST);
  const add = isWhole ? ('all' as const) : more;
  const only = isWhole ? [] : [...run.only, ...more];
  const file = typed ?? (only.length > 0 ? namedFor(output, partName(t, only, run.language)) : output);
  const input = {
    team_id,
    list,
    ...(sheet ? { sheet } : {}),
    ...(build ? { build } : {}),
    ...(add.length ? { add } : {}),
  };
  const changes = useSWR(
    info && !builds.isLoading ? `manual-run/changes/${JSON.stringify(input)}` : null,
    () => ipcBridge.manualRun.changes.invoke(input),
    { revalidateOnFocus: false, shouldRetryOnError: false, dedupingInterval: 0 }
  );

  const update = async () => {
    setStarting(true);
    try {
      await ipcBridge.manualRun.update.invoke({ ...input, output: file.trim(), cover: coverFilled(cover) });
      Message.success(t(`${MANUAL_K}.update.started`));
      onStarted();
    } catch (error) {
      console.error('[Workbench] updating the manual failed:', error);
      Message.error(manualError(t, error));
    } finally {
      setStarting(false);
    }
  };

  const ready = Boolean(info && changes.data && !changes.error && isOutput(file));
  return (
    <Modal
      visible
      title={t(`${MANUAL_K}.update.title`)}
      className={styles.dialog}
      style={{ width: 600 }}
      onCancel={onClose}
      onOk={() => void update()}
      okText={t(`${MANUAL_K}.update.begin`)}
      okButtonProps={{ disabled: !ready }}
      confirmLoading={starting}
    >
      <div className='flex flex-col gap-14px' data-testid='manual-update'>
        <div className='text-12px leading-18px text-t-secondary'>{t(`${MANUAL_K}.update.hint`)}</div>
        {run.edited && <Alert type='warning' content={t(`${MANUAL_K}.edited`)} data-testid='manual-update-edited' />}
        <ListRows team_id={team_id} chosen={chosen} testId='manual-update' />
        {others.length > 0 && (
          <Row
            label={t(`${MANUAL_K}.update.add`)}
            hint={t(`${MANUAL_K}.update.addHint`, { modules: run.only.join(t('team.workbench.docs.manualRun.and')) })}
          >
            <Select
              mode='multiple'
              allowClear
              value={more}
              placeholder={t(`${MANUAL_K}.update.addNone`)}
              options={[{ value: REST, label: t(`${MANUAL_K}.update.addAll`) }, ...others]}
              onChange={(chosen: string[]) =>
                setMore(chosen.at(-1) === REST ? [REST] : chosen.filter((name) => name !== REST))
              }
              data-testid='manual-update-add'
            />
          </Row>
        )}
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
            <CoverFields
              cover={cover}
              types={[...new Set([...run.types, ...(info?.types ?? [])])]}
              onChange={setCover}
            />
          </Row>
        )}
        <OutputRow file={file} onChange={setTyped} testId='manual-update' />
      </div>
    </Modal>
  );
}
