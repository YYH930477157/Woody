/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Message, Tag, Tooltip } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import { useManualOnScreen } from '@/renderer/hooks/system/notification/useManualNotice';
import { emitter } from '@/renderer/utils/emitter';
import type { ManualState } from '@/common/types/todo/manualRun';
import DecisionDrawer from './DecisionDrawer';
import { guidance, isChecked, ManualLanes, ManualNumbers, ManualSteps, shownState, type Shown } from './Guide';
import { OverviewReader } from './OverviewRow';
import ReviseModal from './ReviseModal';
import { manualError, MANUAL_K } from './useManualRun';

const COLOR: Record<Shown, string> = {
  running: 'arcoblue',
  stopped: 'gray',
  stuck: 'orange',
  failed: 'red',
  done: 'green',
  draft: 'gold',
  idle: 'gray',
};

/** The user manual in work: how far it is, what waits for the user, and the finished files. */
export default function ManualRun({
  team_id,
  state,
  onChanged,
  onRestart,
  onUpdate,
}: {
  team_id: string;
  state: ManualState;
  onChanged: () => void;
  onRestart: () => void;
  /** Brings the manual to a new list or new code, or adds the modules it was started without. */
  onUpdate: (whole?: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [looking, setLooking] = useState<'differences' | 'chapters' | null>(null);
  const [revising, setRevising] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const { run, drive, overview } = state;
  const chats = drive ? [drive, ...drive.others].map(({ conversation_id }) => conversation_id).join() : '';
  // Chats are opened and archived by the main process; the sidebar does not hear of that.
  useEffect(() => {
    emitter.emit('chat.history.refresh');
  }, [chats]);
  useManualOnScreen(team_id);
  if (!run && !drive) return null;
  const shown = shownState(state);

  const call = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      console.error('[Workbench] the manual could not go on or stop:', error);
      Message.error(manualError(t, error));
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  // What stands on the card may be seconds old: the file can have been changed in Word since.
  const look = (at: 'differences' | 'chapters'): void => {
    onChanged();
    setLooking(at);
  };
  const openFile = (file: string): void => {
    ipcBridge.shell.openFile.invoke(file).catch((): void => {
      Message.error(t('team.workbench.docs.openFailed'));
    });
  };

  const showFile = (file: string): void => {
    ipcBridge.shell.showItemInFolder.invoke(file).catch((): void => {
      Message.error(t('team.workbench.docs.openFailed'));
    });
  };

  const checked = Boolean(run && isChecked(run));
  const canResume = ['stopped', 'stuck', 'failed', 'idle'].includes(shown);
  const hasDifferences = Boolean(run && run.differences + run.questions > 0);
  const main = canResume ? (
    <Button
      size='small'
      type='primary'
      loading={busy}
      data-testid='manual-run-resume'
      onClick={() => void call(() => ipcBridge.manualRun.resume.invoke({ team_id }))}
    >
      {t(`${MANUAL_K}.resume`)}
    </Button>
  ) : run?.built ? (
    <div className='flex items-center gap-8px flex-wrap'>
      {hasDifferences && (
        <Button size='small' data-testid='manual-run-decide' onClick={() => look('differences')}>
          {t(`${MANUAL_K}.${run.list ? 'openDecisions' : 'openQuestions'}`)}
        </Button>
      )}
      <Button size='small' type='primary' data-testid='manual-run-open' onClick={() => openFile(run.built!.file)}>
        {t(`${MANUAL_K}.openManual`)}
      </Button>
    </div>
  ) : null;

  return (
    <div className='flex flex-col gap-12px p-12px rd-8px bg-fill-1' data-testid='manual-run'>
      <div className='flex items-center gap-8px min-w-0'>
        <span className='text-13px font-600 text-t-primary'>{t(`${MANUAL_K}.title`)}</span>
        <Tag size='small' color={COLOR[shown]} data-testid='manual-run-state'>
          {t(`${MANUAL_K}.state.${shown}`)}
        </Tag>
        <div className='ms-auto flex items-center gap-6px'>
          {overview && overview.described > 0 && (
            <Button size='mini' type='text' data-testid='manual-run-overview' onClick={() => setReading(true)}>
              {t(`${MANUAL_K}.overview.title`)}
            </Button>
          )}
          {drive?.conversation_id && drive.others.length === 0 && (
            <Button
              size='mini'
              type='text'
              data-testid='manual-run-chat'
              onClick={() => void navigate(`/conversation/${drive.conversation_id}`)}
            >
              {t(`${MANUAL_K}.openChat`)}
            </Button>
          )}
          {shown === 'running' && (
            <Button
              size='mini'
              loading={busy}
              data-testid='manual-run-stop'
              onClick={() => void call(() => ipcBridge.manualRun.stop.invoke({ team_id }))}
            >
              {t(`${MANUAL_K}.stop`)}
            </Button>
          )}
        </div>
      </div>
      <ManualSteps state={state} shown={shown} />
      <div className='flex flex-col items-start gap-8px'>
        <div
          className={`self-stretch text-13px leading-20px break-words ${shown === 'failed' ? 'text-danger' : 'text-t-primary'}`}
          data-testid='manual-run-next'
        >
          {guidance(t, state, shown)}
        </div>
        {main}
      </div>
      {shown === 'running' && drive && (
        <ManualLanes drive={drive} onOpen={(conversation_id) => void navigate(`/conversation/${conversation_id}`)} />
      )}
      {shown === 'stuck' && drive?.message && (
        <div className='text-12px text-warning break-words' data-testid='manual-run-message'>
          {drive.message.startsWith('manualRun.') ? manualError(t, new Error(drive.message)) : drive.message}
        </div>
      )}
      {run && (
        <>
          <ManualNumbers run={run} />
          {run.update && (
            <div className='text-12px text-t-tertiary' data-testid='manual-run-updated'>
              {t(`${MANUAL_K}.${run.list ? 'updateInfo' : 'updateInfoCode'}`, {
                ...run.update.list,
                recheck: run.update.recheck,
                code:
                  run.update.code === null
                    ? t(`${MANUAL_K}.updateCodeUnknown`)
                    : t(`${MANUAL_K}.updateCode`, { count: run.update.code }),
              })}
            </div>
          )}
          {/* The notes of a finished one say it. */}
          {!run.built && run.only.length > 0 && (
            <div className='text-12px text-t-secondary break-words' data-testid='manual-run-only'>
              {t(`${MANUAL_K}.only`, { modules: run.only.join(t('team.workbench.docs.manualRun.and')) })}
            </div>
          )}
          {!run.built &&
            run.not_covered.map(({ modules, why }) => (
              <div key={modules.join()} className='text-12px text-t-tertiary'>
                {t(`${MANUAL_K}.notCovered`, { modules: modules.join(t('team.workbench.docs.manualRun.and')), why })}
              </div>
            ))}
          {!run.built && run.nameless.length > 0 && (
            <div className='text-12px text-warning break-words' data-testid='manual-run-nameless'>
              {t('team.workbench.docs.manualRun.note.nameless', {
                list: run.nameless.join(t('team.workbench.docs.manualRun.andLong')),
              })}
            </div>
          )}
        </>
      )}
      {run?.built && (
        <div className='flex flex-col gap-6px text-12px' data-testid='manual-run-built'>
          {(['problems', 'notes'] as const).map(
            (part) =>
              run.built![part].length > 0 && (
                <div key={part}>
                  <div className={part === 'problems' ? 'text-danger' : 'text-t-secondary font-500'}>
                    {t(`${MANUAL_K}.${part}Title`)}
                  </div>
                  <ul className='m-0 ps-18px text-t-secondary leading-20px break-words'>
                    {run.built![part].map((entry) => (
                      <li key={entry}>{entry}</li>
                    ))}
                  </ul>
                </div>
              )
          )}
        </div>
      )}
      {shown !== 'running' && (
        <div className='flex items-center gap-4px flex-wrap pt-8px border-0 border-t border-solid border-[var(--border-base)]'>
          {run?.built && (
            <Button size='mini' type='text' data-testid='manual-run-folder' onClick={() => showFile(run.built!.file)}>
              {t(`${MANUAL_K}.openFolder`)}
            </Button>
          )}
          {run?.built && run.chapters.length > 0 && (
            <Tooltip content={t(`${MANUAL_K}.revise.open`)} mini>
              <Button
                size='mini'
                type='text'
                data-testid='manual-run-revise'
                onClick={() => {
                  onChanged();
                  setRevising(true);
                }}
              >
                {t(`${MANUAL_K}.revise.title`)}
              </Button>
            </Tooltip>
          )}
          {run && checked && (
            <Button size='mini' type='text' data-testid='manual-run-layout' onClick={() => look('chapters')}>
              {t(`${MANUAL_K}.reviewDecisions`)}
            </Button>
          )}
          {run && (
            <Tooltip content={t(`${MANUAL_K}.openUpdateHint`)} mini>
              <Button
                size='mini'
                type='text'
                data-testid='manual-run-update'
                onClick={() => {
                  onChanged();
                  onUpdate();
                }}
              >
                {t(`${MANUAL_K}.openUpdate`)}
              </Button>
            </Tooltip>
          )}
          {run?.built && run.only.length > 0 && (
            <Tooltip content={t(`${MANUAL_K}.wholeHint`)} mini>
              <Button size='mini' type='text' data-testid='manual-run-whole' onClick={() => onUpdate(true)}>
                {t(`${MANUAL_K}.whole`)}
              </Button>
            </Tooltip>
          )}
          {run?.built && (
            <Button size='mini' type='text' onClick={() => openFile(run.built!.trace)}>
              {t(`${MANUAL_K}.openTrace`)}
            </Button>
          )}
          <Tooltip content={t(`${MANUAL_K}.startNewHint`)} mini>
            <Button size='mini' type='text' data-testid='manual-run-restart' onClick={onRestart}>
              {t(`${MANUAL_K}.startNew`)}
            </Button>
          </Tooltip>
        </div>
      )}
      {revising && run && (
        <ReviseModal
          team_id={team_id}
          run={run}
          onClose={() => setRevising(false)}
          onStarted={() => {
            setRevising(false);
            onChanged();
          }}
        />
      )}
      {looking && run && (
        <DecisionDrawer
          team_id={team_id}
          workbook={run.confirm}
          types={run.types}
          updating={run.update !== null}
          fromCode={!run.list}
          opensAt={looking}
          onClose={() => setLooking(null)}
          onDecided={() => {
            setLooking(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
