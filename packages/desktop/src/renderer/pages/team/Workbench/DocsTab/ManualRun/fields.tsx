/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What starting and updating a manual both ask for: the requirement list and the build. */

import React, { useState } from 'react';
import { Alert, Button, Select } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { ManualBuilds, ManualListInfo } from '@/common/types/todo/manualRun';
import { useWorkbenchDocuments } from '../../useWorkbenchData';
import { MANUAL_K } from './useManualRun';

const LIST_EXTENSIONS = ['xlsx', 'xlsm'];
const nameOf = (file: string): string => file.split(/[\\/]/).at(-1) ?? file;

export function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className='flex flex-col gap-4px'>
      <div className='text-13px font-500 text-t-primary'>{label}</div>
      {children}
      {hint && <div className='text-12px leading-18px text-t-tertiary'>{hint}</div>}
    </div>
  );
}

export type ChosenList = {
  list: string;
  sheet: string | undefined;
  info: ManualListInfo | undefined;
  failed: boolean;
  setList: (list: string) => void;
  setSheet: (sheet: string) => void;
};

/** The requirement list the user chose, and what is in it. */
export function useChosenList(first: string, firstSheet?: string): ChosenList {
  const [list, setList] = useState(first);
  const [sheet, setSheet] = useState<string | undefined>(firstSheet);
  const { data, error } = useSWR(
    list ? `manual-run/list/${list}/${sheet ?? ''}` : null,
    () => ipcBridge.manualRun.listInfo.invoke({ list, ...(sheet ? { sheet } : {}) }),
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  return {
    list,
    sheet,
    info: error ? undefined : data,
    failed: Boolean(error),
    setSheet,
    setList: (next) => {
      setSheet(undefined);
      setList(next);
    },
  };
}

export function ListRows({ team_id, chosen, testId }: { team_id: string; chosen: ChosenList; testId: string }) {
  const { t } = useTranslation();
  const { list: folder } = useWorkbenchDocuments(team_id, 'requirements', true);
  const lists = (folder?.files ?? []).filter((file) => LIST_EXTENSIONS.includes(file.ext));
  const { list, sheet, info, failed, setList, setSheet } = chosen;
  const options = [...new Set([...(list ? [list] : []), ...lists.map((entry) => entry.path)])];
  const browse = async () => {
    const picked = await ipcBridge.dialog.showOpen.invoke({
      properties: ['openFile'],
      filters: [{ name: t(`${MANUAL_K}.start.list`), extensions: LIST_EXTENSIONS }],
    });
    if (picked?.[0]) setList(picked[0]);
  };
  return (
    <>
      <Row label={t(`${MANUAL_K}.start.list`)}>
        <div className='flex gap-8px'>
          <Select
            className='flex-1 min-w-0'
            value={list || undefined}
            placeholder={t(`${MANUAL_K}.start.listPlaceholder`)}
            options={options.map((entry) => ({ value: entry, label: nameOf(entry) }))}
            onChange={setList}
            data-testid={`${testId}-list`}
          />
          <Button onClick={() => void browse()}>{t(`${MANUAL_K}.start.browse`)}</Button>
        </div>
        {failed ? (
          <div className='text-12px text-danger' data-testid={`${testId}-list-failed`}>
            {t(`${MANUAL_K}.start.listFailed`)}
          </div>
        ) : (
          info && <div className='text-12px text-t-tertiary'>{t(`${MANUAL_K}.start.listInfo`, { ...info })}</div>
        )}
      </Row>
      {info && info.sheets.length > 1 && (
        <Row label={t(`${MANUAL_K}.start.sheet`)}>
          <Select value={sheet ?? info.sheet} options={info.sheets} onChange={setSheet} />
        </Row>
      )}
    </>
  );
}

/** The build the code is judged by; an empty choice means the one that is configured. */
export function useChosenBuild(team_id: string, first: string | null) {
  const { data, isLoading } = useSWR(`manual-run/builds/${team_id}`, () =>
    ipcBridge.manualRun.builds.invoke({ team_id })
  );
  const [picked, setPicked] = useState<string | null>(first);
  const { current = null, choices = [] } = data ?? {};
  // The only target needs no choice, and one that is gone cannot stay chosen.
  const chosen = picked && choices.includes(picked) ? picked : current && choices.includes(current) ? current : null;
  return { current, choices, isLoading, build: chosen, setBuild: setPicked };
}

export function BuildRow({
  current,
  choices,
  isLoading,
  build,
  setBuild,
}: ManualBuilds & { isLoading: boolean; build: string | null; setBuild: (build: string | null) => void }) {
  const { t } = useTranslation();
  const configured = current && !choices.includes(current) ? current : null;
  if (choices.length === 0) {
    return (
      <Row label={t(`${MANUAL_K}.start.build`)} hint={current ? t(`${MANUAL_K}.start.buildHint`) : undefined}>
        {current ? (
          <div className='font-mono text-12px text-t-primary break-all' data-testid='manual-start-build'>
            {current}
          </div>
        ) : (
          !isLoading && <Alert type='warning' content={t(`${MANUAL_K}.start.noBuild`)} />
        )}
      </Row>
    );
  }
  const CONFIGURED = '';
  return (
    <Row label={t(`${MANUAL_K}.start.build`)} hint={t(`${MANUAL_K}.start.buildHintTarget`)}>
      <Select
        value={build ?? (configured ? CONFIGURED : undefined)}
        placeholder={t(`${MANUAL_K}.start.buildChoose`)}
        data-testid='manual-start-build'
        options={[
          ...(configured
            ? [{ value: CONFIGURED, label: t(`${MANUAL_K}.start.buildConfigured`, { label: configured }) }]
            : []),
          ...choices.map((label) => ({ value: label, label })),
        ]}
        onChange={(label: string) => setBuild(label || null)}
      />
      {!build && !configured && <Alert type='warning' content={t(`${MANUAL_K}.start.buildNotChosen`)} />}
    </Row>
  );
}
