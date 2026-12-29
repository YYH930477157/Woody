/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What starting and updating a manual both ask for: the requirement list and the build. */

import React, { useEffect, useState } from 'react';
import { Alert, Button, Input, Select } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { BuiltinLanguage } from '@/common/types/todo/docStandards';
import {
  isDateBlank,
  typesAlone,
  type ManualBuilds,
  type ManualCover,
  type ManualListInfo,
} from '@/common/types/todo/manualRun';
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

/** A folder with a file name that is allowed in it. */
export const isOutput = (file: string): boolean => /[\\/][^\\/]*[^\\/\s][^\\/]*\.docx$/i.test(file);

const withoutReserved = (name: string): string => name.replace(/[\\/:*?"<>|]/g, '');
/** The file with an addition to its name. */
export const namedFor = (file: string, addition: string): string =>
  file.replace(/\.docx$/i, `_${withoutReserved(addition).replace(/\s+/g, ' ').trim()}.docx`);

/** A text of the template that only keeps a place, such as 【版本】 or [Version]. */
const PLACE = /^(?:【([^【】]+)】|\[([^[\]]+)\])$/;
/** The cover with what is still to be filled in left empty, and today as its date. */
export const coverDraft = (cover: readonly ManualCover[], today: string): ManualCover[] =>
  cover.map((entry) => {
    if (!PLACE.test(entry.from) || entry.to !== entry.from) return { ...entry };
    return { ...entry, to: isDateBlank(entry.from) ? today : '' };
  });
/** What is settled; a place left empty stays as the template has it. */
export const coverFilled = (cover: readonly ManualCover[]): ManualCover[] =>
  cover.filter(({ from, to }) => !PLACE.test(from) || to.trim()).map(({ left: _left, ...entry }) => entry);
/** Places without a text, and texts that are still those of the template. */
export const coverOpen = (cover: readonly ManualCover[]): number =>
  cover.filter(({ from, to, left }) => (PLACE.test(from) ? !to.trim() : left && to === from)).length;

/** Texts of the cover that name only some of the types the manual is for. */
export const coverForSome = (cover: readonly ManualCover[], types: readonly string[]): ManualCover[] =>
  cover.filter(({ to }) => typesAlone(to, types).length > 0);

/** The texts of the cover and the page headers, each with what it becomes. */
export function CoverFields({
  cover,
  types,
  onChange,
}: {
  cover: ManualCover[];
  /** The types the manual is for. */
  types: readonly string[];
  onChange: (cover: ManualCover[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {cover.map((entry, index) => {
        const [, chinese, english] = PLACE.exec(entry.from) ?? [];
        const place = chinese ?? english;
        const alone = typesAlone(entry.to, types);
        return (
          <div key={entry.from} className='flex flex-wrap items-center gap-8px'>
            <span className='flex-1 min-w-0 truncate text-12px text-t-secondary' title={entry.from}>
              {place ?? entry.from}
            </span>
            <Input
              size='small'
              className='flex-[2] min-w-0'
              value={entry.to}
              placeholder={place ? t(`${MANUAL_K}.cover.empty`) : undefined}
              aria-label={entry.from}
              onChange={(to) => onChange(cover.map((other, at) => (at === index ? { ...other, to } : other)))}
            />
            {alone.length > 0 && (
              <span className='w-full text-12px leading-18px text-warning' data-testid='manual-cover-type'>
                {t(`${MANUAL_K}.cover.oneType`, { types: alone.join(t('team.workbench.docs.manualRun.and')) })}
              </span>
            )}
          </div>
        );
      })}
    </>
  );
}

/** How the file of a manual of some modules is told from the whole one, in the language of the manual. */
export const partName = (t: TFunction, modules: readonly string[], language?: BuiltinLanguage | null): string =>
  modules.length === 1
    ? modules[0]
    : t(`${MANUAL_K}.start.${language ? `modulesFileIn.${language}` : 'modulesFile'}`, { count: modules.length });

/** Where the manual goes: its name to type, and the folder it is in. */
export function OutputRow({
  file,
  onChange,
  testId,
}: {
  file: string;
  onChange: (file: string) => void;
  testId: string;
}) {
  const { t } = useTranslation();
  const at = Math.max(file.lastIndexOf('\\'), file.lastIndexOf('/'));
  const [folder, separator, name] = [file.slice(0, at), file[at] ?? '/', file.slice(at + 1).replace(/\.docx$/i, '')];
  const change = (dir: string, next: string) => onChange(`${dir}${separator}${withoutReserved(next)}.docx`);
  const browse = async () => {
    const picked = await ipcBridge.dialog.showOpen.invoke({ properties: ['openDirectory'], defaultPath: folder });
    if (picked?.[0]) change(picked[0].replace(/[\\/]+$/, ''), name);
  };
  return (
    <Row label={t(`${MANUAL_K}.start.output`)}>
      <Input value={name} addAfter='.docx' onChange={(next) => change(folder, next)} data-testid={`${testId}-output`} />
      <div className='flex items-center gap-8px min-w-0 text-12px text-t-tertiary'>
        <span className='min-w-0 break-all' data-testid={`${testId}-folder`}>
          {t(`${MANUAL_K}.start.folder`, { folder })}
        </span>
        <Button size='mini' type='text' className='shrink-0' onClick={() => void browse()}>
          {t(`${MANUAL_K}.start.changeFolder`)}
        </Button>
      </div>
    </Row>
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
  // With one list there is nothing to choose.
  const only = !list && lists.length === 1 ? lists[0].path : null;
  useEffect(() => {
    if (only) setList(only);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once per list found, not per render
  }, [only]);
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
