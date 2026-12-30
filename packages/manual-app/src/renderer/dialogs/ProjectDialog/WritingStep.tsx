/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Alert, Button, Select } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { BUILTIN_LANGUAGES, type BuiltinLanguage } from '@/common/types/todo/docStandards';
import {
  manualFileName,
  namedFor,
  partName,
  type ManualStartInput,
  type ManualState,
} from '@/common/types/todo/manualRun';
import {
  BuildRow,
  isOutput,
  OutputRow,
  Row,
  useAreas,
  useChosenBuild,
  useChosenList,
} from '@renderer/pages/team/Workbench/DocsTab/ManualRun/fields';
import OverviewRow from '@renderer/pages/team/Workbench/DocsTab/ManualRun/OverviewRow';
import type { FolderLook, Project } from '../../../shared/types';
import Chips from '../../components/Chips';
import styles from './ProjectDialog.module.css';

const K = 'manualApp.project';
const ALL = '';
/** Names a requirement list mostly has; the user can choose any other. */
const LIST_NAME = /需求|功能|requirement|feature|function/i;

/** What the dialog starts the work with; null while something is missing. */
export type Order = Omit<ManualStartInput, 'team_id'> | null;

/** What is written, in which language and where to. */
export default function WritingStep({
  project,
  state,
  requirements,
  onOrder,
}: {
  project: Project;
  state: ManualState;
  requirements: FolderLook | null;
  onOrder: (order: Order) => void;
}) {
  const { t } = useTranslation();
  const { run } = state;
  const lists = requirements?.lists ?? [];
  const chosen = useChosenList(run?.list ?? '', run?.sheet ?? undefined);
  const { list, sheet, info, failed, setList, setSheet } = chosen;
  // The first list found is proposed once; the user may well want none.
  const [isProposed, setProposed] = useState(Boolean(run));
  const likely = lists.find(({ name }) => LIST_NAME.test(name))?.path;
  useEffect(() => {
    if (isProposed || !requirements) return;
    setProposed(true);
    if (likely) setList(likely);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, when the folder has been looked at
  }, [requirements, isProposed, likely]);

  const areas = useAreas(!list);
  const builds = useChosenBuild(project.id, run?.build ?? null);
  const builtin = 'builtin' in state.template ? state.template.builtin : undefined;
  const [language, setLanguage] = useState<BuiltinLanguage | undefined>(builtin);
  const [modules, setModules] = useState<string[]>(run?.only ?? []);
  const [types, setTypes] = useState<{ of: string; names: string[] } | null>(
    run ? { of: run.list, names: run.types } : null
  );
  const [typed, setTyped] = useState<string | null>(null);

  const names = list ? (info?.names ?? []) : areas.map(({ name }) => name);
  // A module of another list says nothing about this one.
  const picked = modules.filter((name) => names.includes(name));
  const products = types?.of === list ? types.names : (list && info?.types) || [];
  const called = picked.map(
    (name) => (!list && language && areas.find((area) => area.name === name)?.called[language]) || name
  );
  const file = `${project.output}\\${manualFileName(t, project.name, language)}`;
  const proposed = picked.length > 0 ? namedFor(file, partName(t, called, language)) : file;
  const output = typed ?? proposed;
  const isReady = isOutput(output) && (!list || Boolean(info));

  const order: Order = isReady
    ? {
        list,
        ...(sheet && list ? { sheet } : {}),
        types: products,
        ...(picked.length > 0 ? { modules: picked } : {}),
        output: output.trim(),
        review: true,
        ...(builds.build ? { build: builds.build } : {}),
        ...(builtin && language ? { language } : {}),
        ...(run ? { restart: true } : {}),
      }
    : null;
  const key = JSON.stringify(order);
  useEffect(() => {
    onOrder(JSON.parse(key) as Order);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only a change of the order counts
  }, [key]);

  const browse = async () => {
    const [found] =
      (await ipcBridge.dialog.showOpen.invoke({
        properties: ['openFile'],
        ...(project.requirements ? { defaultPath: project.requirements } : {}),
        filters: [{ name: 'Excel', extensions: ['xlsx', 'xlsm'] }],
      })) ?? [];
    if (found) setList(found);
  };
  const press = (name: string): void => {
    if (name === ALL) setModules([]);
    else setModules(picked.includes(name) ? picked.filter((entry) => entry !== name) : [...picked, name]);
  };
  const options = [
    ...new Map(
      [...(list ? [{ name: list.split(/[\\/]/).at(-1) ?? list, path: list }] : []), ...lists].map((entry) => [
        entry.path,
        entry,
      ])
    ).values(),
  ];

  return (
    <>
      {run && (
        <Alert type='warning' content={t(`${K}.${run.built ? 'again' : 'giveUp'}`)} data-testid='writing-again' />
      )}
      <div>
        <h2>{t(`${K}.list`)}</h2>
        <div className='flex gap-8px'>
          <Select
            className='flex-1 min-w-0'
            value={list}
            aria-label={t(`${K}.list`)}
            data-testid='writing-list'
            options={[
              { value: '', label: t(`${K}.listNone`) },
              ...options.map(({ name, path }) => ({ value: path, label: name })),
            ]}
            onChange={setList}
          />
          <Button onClick={() => void browse()}>{t('manualApp.choose')}</Button>
        </div>
        {failed ? (
          <p className={`${styles.tip} ${styles.wrong}`}>{t(`${K}.listFailed`)}</p>
        ) : (
          <p className={styles.tip}>
            {list && info
              ? t(`${K}.listInfo`, { entries: info.entries, modules: info.modules })
              : t(`${K}.${list ? 'listReading' : 'listHint'}`)}
          </p>
        )}
        {list && info && info.sheets.length > 1 && (
          <div className='mt-8px'>
            <Row label={t(`${K}.sheet`)}>
              <Select value={sheet ?? info.sheet} options={info.sheets} onChange={setSheet} />
            </Row>
          </div>
        )}
      </div>
      {names.length > 1 && (
        <div data-testid='writing-modules'>
          <h2>{t(`${K}.modules`)}</h2>
          <Chips
            label={t(`${K}.modules`)}
            chips={[
              { value: ALL, label: t(`${K}.whole`), isOn: picked.length === 0 },
              ...names.map((name) => ({ value: name, label: name, isOn: picked.includes(name) })),
            ]}
            onPress={press}
          />
          <p className={styles.tip}>{t(`${K}.${picked.length > 0 ? 'some' : 'all'}`, { count: picked.length })}</p>
        </div>
      )}
      <div>
        <h2>{t(`${K}.language`)}</h2>
        {builtin ? (
          <Chips
            label={t(`${K}.language`)}
            chips={BUILTIN_LANGUAGES.map((entry) => ({
              value: entry,
              label: t(`team.workbench.docs.manualDrive.start.languages.${entry}`),
              isOn: entry === language,
            }))}
            onPress={(entry) => setLanguage(entry as BuiltinLanguage)}
          />
        ) : (
          <p className={styles.tip}>
            {t(`${K}.ownTemplate`, { name: 'name' in state.template ? state.template.name : '' })}
          </p>
        )}
      </div>
      <div>
        <h2>
          {t(`${K}.types`)}
          <small>{t(`${K}.optional`)}</small>
        </h2>
        <Select
          mode='multiple'
          allowCreate
          allowClear
          value={products}
          placeholder={t(`${K}.typesPlaceholder`)}
          aria-label={t(`${K}.types`)}
          options={list ? (info?.types ?? []) : []}
          data-testid='writing-types'
          onChange={(next: string[]) => setTypes({ of: list, names: next })}
        />
        <p className={styles.tip}>{t(`${K}.typesHint`)}</p>
      </div>
      <div className={styles.shared}>
        <OverviewRow team_id={project.id} />
        {builds.choices.length > 0 && <BuildRow {...builds} />}
        <OutputRow file={output} onChange={setTyped} testId='writing' />
      </div>
    </>
  );
}
