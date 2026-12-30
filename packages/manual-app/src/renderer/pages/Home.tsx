/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { type CSSProperties } from 'react';
import { Button, Dropdown, Menu, Message, Modal, Spin } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import { MoreOne } from '@renderer/components/icons';
import { shownState } from '@renderer/pages/team/Workbench/DocsTab/ManualRun/Guide';
import { projectCalls } from '../../shared/calls';
import type { ProjectCard } from '../../shared/types';
import { chapterName } from '../../shared/words';
import Press from '../components/Press';
import { appError } from '../hooks/appError';
import styles from './Home.module.css';

const K = 'manualApp.home';
const REFRESH_MS = 3_000;
export const PROJECTS_KEY = 'manual-app/projects';

type Shown = ReturnType<typeof shownState> | 'missing' | 'new';
const shownOf = ({ missing, state }: ProjectCard): Shown =>
  missing ? 'missing' : !state || (!state.run && !state.drive) ? 'new' : shownState(state);
const NEEDS_LOOK: Shown[] = ['missing', 'stuck', 'failed'];

function saying(t: TFunction, card: ProjectCard, shown: Shown): string {
  return t(`${K}.state.${shown}`, {
    percent: card.percent,
    title: chapterName(card.state?.drive?.step?.title ?? ''),
    date: dayjs(card.opened_at).format('YYYY-MM-DD'),
  });
}

const Mini = ({ percent, isMoving }: { percent: number; isMoving: boolean }) => (
  <span className={`${styles.mini} ${isMoving ? styles.moving : ''}`} aria-hidden='true'>
    <i style={{ '--p': `${percent}%` } as CSSProperties} />
  </span>
);

export type HomeProps = {
  onNew: () => void;
  onOpen: (project: ProjectCard) => void;
  onFolders: (project: ProjectCard) => void;
  onWrite: (project: ProjectCard) => void;
};

/** Every project with how far its manual is; the one used last stands in front. */
export default function Home({ onNew, onOpen, onFolders, onWrite }: HomeProps) {
  const { t } = useTranslation();
  const { data, error, mutate } = useSWR(PROJECTS_KEY, () => projectCalls.list.invoke(), {
    refreshInterval: REFRESH_MS,
  });

  const open = (card: ProjectCard, shown: Shown): void => {
    if (shown === 'missing') onFolders(card);
    else if (shown === 'new') onWrite(card);
    else onOpen(card);
  };
  const remove = (card: ProjectCard): void => {
    Modal.confirm({
      title: t(`${K}.removeTitle`, { name: card.name }),
      content: t(`${K}.removeContent`),
      okText: t(`${K}.remove`),
      onOk: async () => {
        try {
          await projectCalls.remove.invoke({ id: card.id });
          await mutate();
        } catch (failure) {
          Message.error(appError(t, failure));
        }
      },
    });
  };
  const word = (card: ProjectCard): void => {
    ipcBridge.shell.openFile.invoke(card.state!.run!.built!.file).catch(() => {
      Message.error(t('manualApp.errors.open'));
    });
  };
  const buttons = (card: ProjectCard, shown: Shown) => (
    <>
      {card.state?.run?.built && shown !== 'running' && (
        <Button onClick={() => word(card)}>{t('manualApp.finish.word')}</Button>
      )}
      <Dropdown
        trigger='click'
        position='br'
        droplist={
          <Menu>
            <Menu.Item key='folders' onClick={() => onFolders(card)}>
              {t(`${K}.folders`)}
            </Menu.Item>
            <Menu.Item key='remove' onClick={() => remove(card)}>
              {t(`${K}.remove`)}
            </Menu.Item>
          </Menu>
        }
      >
        <Button
          type='text'
          aria-label={t(`${K}.more`, { name: card.name })}
          icon={<MoreOne theme='outline' size='18' fill='currentColor' />}
        />
      </Dropdown>
    </>
  );

  const cards = data ?? [];
  const live = cards.find((card) => shownOf(card) === 'running') ?? cards[0];
  const liveShown = live && shownOf(live);
  return (
    <div className={styles.wrap} data-testid='home'>
      <header>
        <div>
          <h1>{t(`${K}.title`)}</h1>
          <p>{t(`${K}.hint`)}</p>
        </div>
        {cards.length > 0 && (
          <Button type='primary' size='large' data-testid='project-new' onClick={onNew}>
            {t('manualApp.project.titles.new')}
          </Button>
        )}
      </header>
      {error && <p className={styles.warn}>{appError(t, error)}</p>}
      {!data && !error && <Spin className='block mx-auto my-60px' size={26} />}
      {data && cards.length === 0 && (
        <div className={styles.empty}>
          <Mini percent={34} isMoving />
          <h2>{t(`${K}.empty`)}</h2>
          <p>{t(`${K}.emptyHint`)}</p>
          <Button type='primary' size='large' data-testid='project-new' onClick={onNew}>
            {t('manualApp.project.titles.new')}
          </Button>
        </div>
      )}
      {live && liveShown && (
        <div className={styles.live} data-testid={`project-${live.id}`}>
          <Press className={styles.liveMain} onClick={() => open(live, liveShown)}>
            <Mini percent={live.percent} isMoving={liveShown === 'running'} />
            <span className='min-w-0'>
              <h2>{live.name}</h2>
              <p className={NEEDS_LOOK.includes(liveShown) ? styles.warn : undefined}>
                {liveShown === 'running' && <span className={styles.led} />}
                {saying(t, live, liveShown)}
              </p>
              <p className={styles.path}>{live.code}</p>
            </span>
            <span className={styles.number}>{liveShown === 'new' ? '' : `${live.percent}%`}</span>
          </Press>
          {buttons(live, liveShown)}
        </div>
      )}
      <ul className={styles.shelf}>
        {cards
          .filter((card) => card !== live)
          .map((card) => {
            const shown = shownOf(card);
            return (
              <li key={card.id} className={styles.row} data-testid={`project-${card.id}`}>
                <Press className={styles.rowMain} onClick={() => open(card, shown)}>
                  <Mini percent={card.percent} isMoving={shown === 'running'} />
                  <span className='min-w-0'>
                    <h2>{card.name}</h2>
                    <p className={NEEDS_LOOK.includes(shown) ? styles.warn : undefined}>{saying(t, card, shown)}</p>
                    <p className={styles.path}>{card.code}</p>
                  </span>
                </Press>
                {buttons(card, shown)}
              </li>
            );
          })}
      </ul>
    </div>
  );
}
