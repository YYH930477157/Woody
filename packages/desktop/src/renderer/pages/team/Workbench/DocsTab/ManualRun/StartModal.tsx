/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Alert, Button, Message, Modal, Radio, Select, Switch } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import { BUILTIN_LANGUAGES, type BuiltinLanguage } from '@/common/types/todo/docStandards';
import { namedFor, partName, type ManualState } from '@/common/types/todo/manualRun';
import {
  BuildRow,
  isOutput,
  ListRows,
  OutputRow,
  Row,
  useAreas,
  useChosenBuild,
  useChosenList,
  useRequirementLists,
} from './fields';
import styles from './ManualRun.module.css';
import OverviewRow from './OverviewRow';
import { manualError, MANUAL_K } from './useManualRun';

const BASES = ['list', 'code'] as const;
type Basis = (typeof BASES)[number];

/** Chooses what the manual is written from and the file, names the types of the product, and starts it. */
export default function StartModal({
  team_id,
  state,
  output,
  onClose,
  onStarted,
}: {
  team_id: string;
  state: ManualState;
  /** The proposed file; a manual in the built-in template is named in its language. */
  output: (language?: BuiltinLanguage) => string;
  onClose: () => void;
  onStarted: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const chosen = useChosenList(state.run?.list ?? '');
  const { list, sheet, info } = chosen;
  const { lists, loading } = useRequirementLists(team_id);
  const [picked, setPicked] = useState<Basis | null>(state.run ? (state.run.list ? 'list' : 'code') : null);
  // Without a list to choose the code is all there is.
  const basis = picked ?? (list || lists.length > 0 || loading ? 'list' : 'code');
  const fromCode = basis === 'code';
  const areas = useAreas(fromCode);
  const builds = useChosenBuild(team_id, state.run?.build ?? null);
  // Names of types belong to the list they were chosen for.
  const listKey = fromCode ? '' : `${list}\n${sheet ?? ''}`;
  const [before] = useState({ of: listKey, types: state.run?.types ?? [] });
  const [ownTypes, setOwnTypes] = useState<typeof before | null>(null);
  const types =
    ownTypes?.of === listKey
      ? ownTypes.types
      : [...new Set([...((!fromCode && info?.types) || []), ...(before.of === listKey ? before.types : [])])];
  const builtin = 'builtin' in state.template ? state.template.builtin : undefined;
  const [language, setLanguage] = useState(builtin);
  // Starting over a manual of some modules must not quietly become the whole one, which takes far longer.
  const [modules, setModules] = useState<string[]>(state.run?.only ?? []);
  const [typed, setTyped] = useState<string | null>(null);
  const [review, setReview] = useState(true);
  const [starting, setStarting] = useState(false);

  // A module of the list before says nothing about this one.
  const names = fromCode ? areas.map(({ name }) => name) : info?.names;
  const listed = fromCode ? undefined : info?.names;
  useEffect(() => {
    if (listed) setModules((chosen) => chosen.filter((name) => listed.includes(name)));
  }, [listed]);
  // The name tells a manual of some modules from the whole one, until the user gives one.
  const proposed = output(language);
  // Checklists have a name in the language of the manual, whatever that of the app is.
  const called = modules.map(
    (name) => (fromCode && language && areas.find((area) => area.name === name)?.called[language]) || name
  );
  const file = typed ?? (modules.length > 0 ? namedFor(proposed, partName(t, called, language)) : proposed);

  const start = async () => {
    setStarting(true);
    try {
      await ipcBridge.manualRun.start.invoke({
        team_id,
        list: fromCode ? '' : list,
        ...(sheet && !fromCode ? { sheet } : {}),
        types,
        ...(modules.length > 0 ? { modules } : {}),
        output: file.trim(),
        review,
        ...(builds.build ? { build: builds.build } : {}),
        ...(builtin && language ? { language } : {}),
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
  const missing = [...(info || fromCode ? [] : ['list']), ...(isOutput(file) ? [] : ['output'])].map((what) =>
    t(`${MANUAL_K}.start.missing.${what}`)
  );
  const again = state.run ? 'again' : 'title';
  return (
    <Modal
      visible
      title={t(`${MANUAL_K}.start.${again}`)}
      onCancel={onClose}
      className={styles.dialog}
      style={{ width: 600 }}
      footer={
        <div className='flex items-center gap-8px'>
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
              {'name' in state.template ? state.template.name : t(`${MANUAL_K}.start.builtin`)}
            </span>
            <Button size='mini' type='text' onClick={() => void navigate('/settings/doc-standards')}>
              {t(`${MANUAL_K}.start.changeTemplate`)}
            </Button>
          </div>
        </Row>
        <Row
          label={t(`${MANUAL_K}.start.language`)}
          hint={builtin ? undefined : t(`${MANUAL_K}.start.languageOfTemplate`)}
        >
          {builtin && (
            <Radio.Group value={language} onChange={setLanguage} data-testid='manual-start-language'>
              {BUILTIN_LANGUAGES.map((entry) => (
                <Radio key={entry} value={entry}>
                  {t(`${MANUAL_K}.start.languages.${entry}`)}
                </Radio>
              ))}
            </Radio.Group>
          )}
        </Row>
        <Row label={t(`${MANUAL_K}.start.basis`)} hint={t(`${MANUAL_K}.start.basisHint.${basis}`)}>
          <Radio.Group
            value={basis}
            onChange={(next: Basis) => {
              setPicked(next);
              setModules([]);
            }}
            data-testid='manual-start-basis'
          >
            {BASES.map((entry) => (
              <Radio key={entry} value={entry}>
                {t(`${MANUAL_K}.start.${entry === 'list' ? 'basisList' : 'basisCode'}`)}
              </Radio>
            ))}
          </Radio.Group>
        </Row>
        {!fromCode && <ListRows team_id={team_id} chosen={chosen} testId='manual-start' />}
        {(info || fromCode) && (
          <Row
            label={t(`${MANUAL_K}.start.types`)}
            hint={t(`${MANUAL_K}.start.${fromCode ? 'typesHintCode' : 'typesHint'}`)}
          >
            <Select
              mode='multiple'
              allowCreate
              allowClear
              value={types}
              placeholder={t(`${MANUAL_K}.start.typesNone`)}
              options={fromCode ? [] : (info?.types ?? [])}
              onChange={(chosen: string[]) => setOwnTypes({ of: listKey, types: chosen })}
              data-testid='manual-start-types'
            />
          </Row>
        )}
        {names && names.length > 1 && (
          <Row
            label={t(`${MANUAL_K}.start.modules`)}
            hint={t(`${MANUAL_K}.start.${fromCode ? 'modulesHintCode' : 'modulesHint'}`)}
          >
            <Select
              mode='multiple'
              allowClear
              allowCreate={fromCode}
              value={modules}
              placeholder={t(`${MANUAL_K}.start.modulesAll`)}
              options={names}
              onChange={setModules}
              data-testid='manual-start-modules'
            />
          </Row>
        )}
        <OverviewRow team_id={team_id} />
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
