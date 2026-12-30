/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Message, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { CodeGuide } from '@renderer/pages/team/Workbench/DocStandards';
import CheckChats from '@renderer/pages/team/Workbench/DocStandards/CheckChats';
import StandardPanel, { standardsError } from '@renderer/pages/team/Workbench/DocStandards/StandardPanel';
import StandardsExchange from '@renderer/pages/team/Workbench/DocStandards/StandardsExchange';
import { useStandards } from '@renderer/pages/team/Workbench/DocStandards/useStandards';
import { projectCalls } from '../../../shared/calls';
import {
  APP_LANGUAGES,
  APP_THEMES,
  type AppLanguage,
  type AppSettings,
  type AppTheme,
  type ModelSettings,
  type Project,
} from '../../../shared/types';
import Chips from '../../components/Chips';
import { appError } from '../../hooks/appError';
import home from '../Home.module.css';
import { PROJECTS_KEY } from '../Home';
import ModelForm from './ModelForm';
import styles from './Settings.module.css';

const K = 'manualApp.settings';

function Section({ name, testId, children }: { name: string; testId?: string; children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <section data-testid={testId}>
      <div>
        <h2>{t(`${K}.${name}.title`)}</h2>
        <p className={styles.tip}>{t(`${K}.${name}.hint`)}</p>
      </div>
      <div className='min-w-0'>{children}</div>
    </section>
  );
}

function Folders({ onChange }: { onChange: (project: Project) => void }) {
  const { t } = useTranslation();
  const { data = [] } = useSWR(PROJECTS_KEY, () => projectCalls.list.invoke());
  if (data.length === 0) return <p className={styles.tip}>{t(`${K}.folders.none`)}</p>;
  return (
    <ul className={styles.dirs}>
      {data.map((project) => (
        <li key={project.id}>
          <div>
            <b>{project.name}</b>
            <dl>
              <dt>{t('manualApp.project.code.title')}</dt>
              <dd>{project.code}</dd>
              <dt>{t('manualApp.project.requirements.title')}</dt>
              <dd>{project.requirements || t(`${K}.folders.without`)}</dd>
              <dt>{t(`${K}.folders.output`)}</dt>
              <dd>{project.output}</dd>
            </dl>
          </div>
          <Button data-testid={`settings-folders-${project.id}`} onClick={() => onChange(project)}>
            {t(`${K}.folders.change`)}
          </Button>
        </li>
      ))}
    </ul>
  );
}

export type SettingsProps = {
  settings: AppSettings;
  model: ModelSettings | null | undefined;
  version: string;
  onSettings: (part: Partial<AppSettings>) => Promise<void>;
  onModel: (model: ModelSettings) => void;
  onFolders: (project: Project) => void;
};

/** The model, the folders, and how a manual looks and what it tells: the last two are Woody's own panels. */
export default function Settings({ settings, model, version, onSettings, onModel, onFolders }: SettingsProps) {
  const { t } = useTranslation();
  const { standards, error, update, taken, takeOver } = useStandards();
  const save = (part: Partial<AppSettings>): void => {
    onSettings(part).catch((failure: unknown) => Message.error(appError(t, failure)));
  };
  return (
    <div className={home.wrap} data-testid='settings'>
      <header>
        <div>
          <h1>{t(`${K}.title`)}</h1>
          <p>{t(`${K}.hint`)}</p>
        </div>
        <StandardsExchange onChange={takeOver} />
      </header>
      <div className={styles.settings}>
        <Section name='model' testId='settings-model'>
          {model === undefined ? <Spin /> : <ModelForm saved={model} onSaved={onModel} />}
        </Section>
        <Section name='folders'>
          <Folders onChange={onFolders} />
        </Section>
        <Section name='standards' testId='settings-standards'>
          {error ? (
            <p className={styles.tip}>{standardsError(t, error)}</p>
          ) : standards ? (
            <StandardPanel key={taken} standards={standards} onChange={update} />
          ) : (
            <Spin />
          )}
        </Section>
        <Section name='codeGuide'>
          {standards && <CodeGuide key={taken} standards={standards} onChange={update} />}
        </Section>
        <Section name='checkChats' testId='settings-check-chats'>
          {standards && <CheckChats standards={standards} onChange={update} />}
        </Section>
        <Section name='look'>
          <div className='grid gap-12px'>
            <Chips
              label={t(`${K}.language`)}
              chips={APP_LANGUAGES.map((value) => ({
                value,
                label: t(`${K}.languages.${value}`),
                isOn: value === settings.language,
              }))}
              onPress={(value) => save({ language: value as AppLanguage })}
            />
            <Chips
              label={t(`${K}.theme`)}
              chips={APP_THEMES.map((value) => ({
                value,
                label: t(`${K}.themes.${value}`),
                isOn: value === settings.theme,
              }))}
              onPress={(value) => save({ theme: value as AppTheme })}
            />
            <p className={styles.tip}>{t(`${K}.version`, { version })}</p>
          </div>
        </Section>
      </div>
    </div>
  );
}
