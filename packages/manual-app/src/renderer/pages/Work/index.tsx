/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState } from 'react';
import { Button, Message, Modal, Spin } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { manualFileName, type ManualPart, type ManualState } from '@/common/types/todo/manualRun';
import DecisionDrawer from '@renderer/pages/team/Workbench/DocsTab/ManualRun/DecisionDrawer';
import { shownState } from '@renderer/pages/team/Workbench/DocsTab/ManualRun/Guide';
import { OverviewReader } from '@renderer/pages/team/Workbench/DocsTab/ManualRun/OverviewRow';
import UpdateModal from '@renderer/pages/team/Workbench/DocsTab/ManualRun/UpdateModal';
import type { LogEntry, Project } from '../../../shared/types';
import Lcd, { clockText, type Mark } from '../../components/Lcd';
import Paper from '../../components/book/Paper';
import { appError } from '../../hooks/appError';
import { usePlayback } from '../../hooks/usePlayback';
import { useProgress } from '../../hooks/useProgress';
import Finish from './Finish';
import Headline from './Headline';
import Stage from './Stage';
import Chats from './Stage/Chats';
import Reading from './Stage/Reading';
import Tasks from './Tasks';
import { actionOf, answeredIn, chatInFront, glyphOf, partInFront, phaseOf, titleOf } from './view';
import styles from './Work.module.css';

/** Why the work halted: a key of the main process, or what the model service said. */
function whyHalted(t: TFunction, message: string | undefined): string {
  if (!message) return '';
  return /^[\w.]+$/.test(message) ? appError(t, new Error(message)) : message;
}

function Log({ entries }: { entries: LogEntry[] }) {
  const { t } = useTranslation();
  return (
    <div className={styles.log}>
      <h2>{t('manualApp.work.log')}</h2>
      <ol data-testid='log'>
        {entries.map(({ id, at, key, values }) => (
          <li key={id}>
            <time>{clockText(at)}</time>
            <span>{t(`manualApp.log.${key}`, values)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

const Reader = ({ part, onClose }: { part: ManualPart; onClose: () => void }) => (
  <Modal visible title={titleOf(part)} footer={null} style={{ width: 760 }} onCancel={onClose}>
    <div className='max-h-[calc(100vh-220px)] overflow-y-auto'>
      <Paper title={titleOf(part)} blocks={part.blocks} remarks={part.remarks} />
    </div>
  </Modal>
);

export type WorkProps = {
  project: Project;
  onFolders: () => void;
  /** To the settings, where the model is chosen. */
  onModel: () => void;
  /** Opens the dialog that starts a manual. */
  onWrite: () => void;
};

/** The manual of a project while it is written, and when it is done. */
export default function Work({ project, onFolders, onModel, onWrite }: WorkProps) {
  const { t } = useTranslation();
  const { id } = project;
  const { progress, detail, failed, refresh } = useProgress(id);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState<ManualPart | null>(null);
  const [showsFiles, setShowsFiles] = useState(false);
  const [updating, setUpdating] = useState<{ whole: boolean } | null>(null);
  const [looking, setLooking] = useState<'differences' | 'chapters' | null>(null);
  const state: ManualState | null = progress?.state ?? null;
  const shown = state ? shownState(state) : 'idle';
  const isRunning = shown === 'running';
  const playback = usePlayback(detail, isRunning);
  const [chosen, setChosen] = useState<number | null>(null);
  const before = useRef<number | null>(null);
  // Whether the page saw it being written: only then the book is bound before the user's eyes.
  const saw = useRef(false);
  if (isRunning) saw.current = true;

  if (!progress) {
    return (
      <div className={styles.planning}>{failed ? <p>{t('manualApp.errors.progress')}</p> : <Spin size={26} />}</div>
    );
  }
  const { run = null, drive = null, overview = null } = state ?? {};
  if (!run && !drive) {
    return (
      <div className={styles.planning} data-testid='work-none'>
        <b>{t('manualApp.work.unstarted')}</b>
        <p>{t('manualApp.work.unstartedHint', { code: project.code })}</p>
        <div className='flex gap-10px mt-8px'>
          <Button onClick={onFolders}>{t('manualApp.work.folders')}</Button>
          <Button type='primary' data-testid='work-start' onClick={onWrite}>
            {t('manualApp.project.start')}
          </Button>
        </div>
      </div>
    );
  }

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      console.error('[ManualApp] the work could not go on or stop:', error);
      Message.error(appError(t, error));
    } finally {
      setBusy(false);
      void refresh();
    }
  };
  const { scene } = playback;
  const { working, log, spent_ms, percent } = progress;
  const isDone = shown === 'done' || shown === 'draft';
  const isThrough = drive?.step?.kind === 'read' && !isDone && !scene;
  // Whatever is known of a manual then is about the one before.
  const planning = isThrough || (drive?.step?.kind === 'plan' && !scene);
  const chat = chatInFront(working, scene, { chosen, before: before.current });
  // It stays with a chapter until something happens in another one.
  if (chat) before.current = chat.id;
  const doing = chat?.doing ?? null;
  const front = planning ? null : partInFront(detail, scene, chat);
  const phase = phaseOf(scene, drive, front);
  const isBuilding = isRunning && phase === 'build';
  // What is asked once for the whole manual belongs to no chapter.
  const name = isThrough
    ? t('manualApp.work.reading.headline')
    : titleOf(front) || (chat?.title ?? drive?.step?.title ?? '');
  const parts = detail?.parts ?? [];
  const found = parts
    .flatMap((part) => answeredIn(part, playback))
    // What the code does not tell is not found.
    .filter(({ state: known }) => known !== 'unclear').length;
  const mark: Mark | null = isDone ? null : phase === 'plan' ? null : phase;
  const title = isDone
    ? t('manualApp.finish.headline')
    : isBuilding
      ? t('manualApp.work.tasks.word')
      : name || t('manualApp.work.planning.headline');
  const where =
    front && !isDone && !isBuilding
      ? t('manualApp.work.where', { position: parts.indexOf(front) + 1, total: parts.length })
      : isThrough && overview?.reading
        ? t('manualApp.work.reading.where', overview.reading)
        : '';
  const action = isDone
    ? t('manualApp.finish.next')
    : isRunning
      ? actionOf(t, { scene, doing, part: front, phase, name })
      : t(`manualApp.work.halted.${shown}`);

  return (
    <div className={`${styles.work} ${isRunning || isDone ? '' : styles.paused}`} data-testid='work' data-shown={shown}>
      <aside className={styles.side}>
        <Lcd percent={percent} spent_ms={spent_ms} mark={mark} />
        {!planning && (
          <div className={styles.found}>
            <i key={found} className={`${styles.led} ${isRunning && found > 0 ? styles.hit : ''}`} />
            <span data-testid='found'>{t('manualApp.work.found', { count: found })}</span>
          </div>
        )}
        <div className={styles.which}>
          <b>{project.name}</b>
          {/* Not known before the plan is there. */}
          {run && <span>{t(`manualApp.work.basis.${run.list ? 'list' : 'code'}`)}</span>}
        </div>
        <Tasks
          detail={planning ? null : detail}
          front={front}
          working={working}
          phase={phase}
          isRunning={isRunning}
          isBuilt={isDone}
          playback={playback}
          onRead={setReading}
          overview={overview}
          isReading={isThrough}
          onOverview={() => setShowsFiles(true)}
        />
      </aside>
      <div className={styles.desk}>
        <Headline
          title={title}
          where={where}
          action={action}
          glyph={isDone ? 'match' : glyphOf(scene, doing, phase)}
          phase={isDone ? 'build' : phase}
          hint={isRunning ? t('manualApp.work.hint') : ''}
          wasRead={isThrough || overview !== null}
        >
          <Button type='text' onClick={onFolders}>
            {t('manualApp.work.folders')}
          </Button>
          {isRunning && (
            <Button
              loading={busy}
              data-testid='work-pause'
              onClick={() => void act(() => ipcBridge.manualRun.stop.invoke({ team_id: id }))}
            >
              {t('manualApp.work.pause')}
            </Button>
          )}
          {!isRunning && !isDone && (
            <Button
              type='primary'
              loading={busy}
              data-testid='work-resume'
              onClick={() => void act(() => ipcBridge.manualRun.resume.invoke({ team_id: id }))}
            >
              {t('manualApp.work.resume')}
            </Button>
          )}
        </Headline>
        {(shown === 'failed' || shown === 'stuck') && drive?.message && (
          <div className={styles.halted} data-testid='work-why'>
            <div>{whyHalted(t, drive.message)}</div>
            <Button size='small' data-testid='work-model' onClick={onModel}>
              {t('manualApp.work.model')}
            </Button>
          </div>
        )}
        {run && (isDone || isBuilding) ? (
          <Finish
            key={isBuilding ? 'building' : 'done'}
            project={project}
            state={{ ...state!, run }}
            stamp={detail?.stamp ?? ''}
            spent_ms={spent_ms}
            isBuilding={isBuilding}
            isStill={isDone || !saw.current}
            onStarted={() => void refresh()}
            onUpdate={(whole) => setUpdating({ whole })}
            onLook={setLooking}
            onRestart={onWrite}
          />
        ) : (
          <>
            {working.length > 1 && (isThrough || !planning) && (
              <Chats working={working} detail={detail} front={chat} phase={phase} onChoose={setChosen} />
            )}
            {isThrough ? (
              <Reading id={id} overview={overview} chat={chat} />
            ) : (
              <Stage
                id={id}
                detail={planning ? null : detail}
                part={front}
                phase={phase}
                doing={doing}
                playback={playback}
              />
            )}
            <Log entries={log} />
          </>
        )}
      </div>
      {reading && <Reader part={reading} onClose={() => setReading(null)} />}
      {showsFiles && overview && (
        <OverviewReader team_id={id} overview={overview} onClose={() => setShowsFiles(false)} />
      )}
      {updating && run && (
        <UpdateModal
          team_id={id}
          run={run}
          whole={updating.whole}
          output={`${project.output}\\${manualFileName(t, project.name, run.language ?? undefined)}`}
          onClose={() => setUpdating(null)}
          onStarted={() => {
            setUpdating(null);
            void refresh();
          }}
        />
      )}
      {looking && run && (
        <DecisionDrawer
          team_id={id}
          workbook={run.confirm}
          types={run.types}
          updating={run.update !== null}
          fromCode={!run.list}
          opensAt={looking}
          onClose={() => setLooking(null)}
          onDecided={() => {
            setLooking(null);
            void refresh();
          }}
        />
      )}
    </div>
  );
}
