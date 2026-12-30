/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button, ConfigProvider } from '@arco-design/web-react';
import enUS from '@arco-design/web-react/es/locale/en-US';
import zhCN from '@arco-design/web-react/es/locale/zh-CN';
import { useTranslation } from 'react-i18next';
import useSWR, { useSWRConfig } from 'swr';
import { appCalls, modelCalls, projectCalls } from '../shared/calls';
import type { AppSettings, Project } from '../shared/types';
import styles from './App.module.css';
import Press from './components/Press';
import ProjectDialog from './dialogs/ProjectDialog';
import { useCalm } from './hooks/useAppearance';
import Home, { PROJECTS_KEY } from './pages/Home';
import Settings from './pages/Settings';
import Work from './pages/Work';
import { speak } from './texts';

type Page = 'home' | 'work' | 'settings';
type Opened = { project: Project | null; at: 'new' | 'folders' | 'writing' };

/** How the page reaches AionCore, as Woody's preload script tells it. */
type WithBackend = Window & { __backendPort?: number };

const Mark = () => (
  <svg
    viewBox='0 0 24 24'
    fill='none'
    stroke='currentColor'
    strokeWidth='1.8'
    strokeLinejoin='round'
    strokeLinecap='round'
    aria-hidden='true'
  >
    <path d='M5 3.5h11.5a2 2 0 0 1 2 2V20.5H7a2 2 0 0 1-2-2z' />
    <path d='M5 18.2a2 2 0 0 1 2-2h11.5' />
    <path className={styles.pulse} d='M12.6 6.2 9.8 9.9h4l-2.6 3.6' />
  </svg>
);

export default function App({ first }: { first: AppSettings }) {
  const { t } = useTranslation();
  const isCalm = useCalm();
  const { mutate } = useSWRConfig();
  const [settings, setSettings] = useState(first);
  const [page, setPage] = useState<Page>('home');
  const [project, setProject] = useState<Project | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);

  const { data: info } = useSWR(
    'manual-app/info',
    async () => {
      const told = await appCalls.info.invoke();
      if (told.port) (window as WithBackend).__backendPort = told.port;
      return told;
    },
    { revalidateOnFocus: false, revalidateIfStale: false }
  );
  const isReady = Boolean(info?.port);
  const { data: model, mutate: setModel } = useSWR(isReady ? 'manual-app/model' : null, () => modelCalls.get.invoke(), {
    revalidateOnFocus: false,
  });

  const go = (next: Page, chosen?: Project): void => {
    const swap = (): void => {
      setPage(next);
      if (chosen) setProject(chosen);
    };
    if (isCalm || !document.startViewTransition || (next === page && !chosen)) swap();
    else document.startViewTransition(() => flushSync(swap));
  };
  useEffect(
    () =>
      projectCalls.shown.on(({ id }) => {
        projectCalls.list
          .invoke()
          .then((cards) => {
            const card = cards.find((entry) => entry.id === id);
            if (!card) return;
            setProject(card);
            setPage('work');
          })
          .catch((error: unknown) => console.error('[ManualApp] a project could not be shown:', error));
      }),
    []
  );

  const save = async (part: Partial<AppSettings>) => {
    const saved = await appCalls.saveSettings.invoke(part);
    setSettings(saved);
    if (part.language) await speak(saved.language);
  };
  const nav = (name: Page, text: string) => (
    <Button
      type='text'
      className={styles.nav}
      aria-current={page === name ? 'page' : undefined}
      data-testid={`nav-${name}`}
      onClick={() => go(name)}
    >
      {text}
    </Button>
  );

  return (
    <ConfigProvider locale={settings.language === 'zh-CN' ? zhCN : enUS}>
      <div className={styles.app}>
        <header className={styles.top}>
          <Press className={styles.brand} aria-label={t('manualApp.nav.toHome')} onClick={() => go('home')}>
            <Mark />
            <span>{t('manualApp.name')}</span>
          </Press>
          {nav('home', t('manualApp.nav.home'))}
          {project && nav('work', project.name)}
          {nav('settings', t('manualApp.nav.settings'))}
          <div className={styles.gap} />
        </header>
        {info?.failure ? (
          <div className={styles.notice} role='alert' data-testid='notice-backend'>
            {t('manualApp.errors.backend', { message: info.failure })}
          </div>
        ) : (
          isReady &&
          model === null &&
          page !== 'settings' && (
            <div className={styles.notice} data-testid='notice-model'>
              {t('manualApp.model.missing')}
              <Button size='small' data-testid='notice-model-open' onClick={() => go('settings')}>
                {t('manualApp.project.toModel')}
              </Button>
            </div>
          )
        )}
        <main className={styles.main}>
          {page === 'home' && (
            <Home
              onNew={() => setOpened({ project: null, at: 'new' })}
              onOpen={(card) => go('work', card)}
              onFolders={(card) => setOpened({ project: card, at: 'folders' })}
              onWrite={(card) => setOpened({ project: card, at: 'writing' })}
            />
          )}
          {page === 'work' && project && (
            <Work
              key={project.id}
              project={project}
              onFolders={() => setOpened({ project, at: 'folders' })}
              onModel={() => go('settings')}
              onWrite={() => setOpened({ project, at: 'writing' })}
            />
          )}
          {page === 'settings' && (
            <Settings
              settings={settings}
              model={isReady ? model : undefined}
              version={info?.version ?? ''}
              onSettings={save}
              onModel={(saved) => void setModel(saved, { revalidate: false })}
              onFolders={(chosen) => setOpened({ project: chosen, at: 'folders' })}
            />
          )}
        </main>
        {opened && (
          <ProjectDialog
            key={`${opened.at} ${opened.project?.id ?? ''}`}
            project={opened.project}
            opensAt={opened.at}
            hasModel={Boolean(model?.model)}
            onClose={() => setOpened(null)}
            onSaved={(saved) => {
              if (project?.id === saved.id) setProject(saved);
              void mutate(PROJECTS_KEY);
            }}
            onStarted={(started) => {
              setOpened(null);
              go('work', started);
            }}
            onModel={() => {
              setOpened(null);
              go('settings');
            }}
          />
        )}
      </div>
    </ConfigProvider>
  );
}
