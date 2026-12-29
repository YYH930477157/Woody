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
import { emitter } from '@/renderer/utils/emitter';
import type { ManualState } from '@/common/types/todo/manualRun';
import DecisionDrawer from './DecisionDrawer';
import { guidance, isChecked, ManualNumbers, ManualSteps, shownState, type Shown } from './Guide';
import { manualError, MANUAL_K } from './useManualRun';

const COLOR: Record<Shown, string> = {
  running: 'arcoblue',
  waiting: 'orange',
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
  /** Brings the manual to a new list or new code. */
  onUpdate: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [deciding, setDeciding] = useState(false);
  const [busy, setBusy] = useState(false);
  const { run, drive } = state;
  const chat = drive?.conversation_id ?? null;
  // Chats are opened and archived by the main process; the sidebar does not hear of that.
  useEffect(() => {
    emitter.emit('chat.history.refresh');
  }, [chat]);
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
  const openFile = (file: string): void => {
    ipcBridge.shell.openFile.invoke(file).catch((): void => {
      Message.error(t('team.workbench.docs.openFailed'));
    });
  };

  const checked = Boolean(run && isChecked(run));
  const canResume = ['stopped', 'stuck', 'failed', 'idle'].includes(shown);
  const asks = shown === 'waiting' || (shown === 'draft' && run!.undecided > 0);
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
  ) : asks ? (
    <Button size='small' type='primary' data-testid='manual-run-decide' onClick={() => setDeciding(true)}>
      {t(`${MANUAL_K}.openDecisions`)}
    </Button>
  ) : run?.built ? (
    <Button size='small' type='primary' data-testid='manual-run-open' onClick={() => openFile(run.built!.file)}>
      {t(`${MANUAL_K}.openManual`)}
    </Button>
  ) : null;

  return (
    <div className='flex flex-col gap-12px p-12px rd-8px bg-fill-1' data-testid='manual-run'>
      <div className='flex items-center gap-8px min-w-0'>
        <span className='text-13px font-600 text-t-primary'>{t(`${MANUAL_K}.title`)}</span>
        <Tag size='small' color={COLOR[shown]} data-testid='manual-run-state'>
          {t(`${MANUAL_K}.state.${shown}`)}
        </Tag>
        <div className='ms-auto flex items-center gap-6px'>
          {drive?.conversation_id && (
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
      <div className='flex items-center gap-12px'>
        <div
          className={`flex-1 min-w-0 text-13px leading-20px break-words ${shown === 'failed' ? 'text-danger' : 'text-t-primary'}`}
          data-testid='manual-run-next'
        >
          {guidance(t, state, shown)}
        </div>
        {main}
      </div>
      {shown === 'running' && drive?.step && (
        <div className='text-12px text-t-secondary' data-testid='manual-run-step'>
          {t(`${MANUAL_K}.step.${drive.step.kind}`, { ...drive.step })}
        </div>
      )}
      {shown === 'running' && drive?.approval && (
        <div className='text-12px text-warning' data-testid='manual-run-approval'>
          {t(`${MANUAL_K}.approval`)}
        </div>
      )}
      {drive?.message && (shown === 'running' || shown === 'stuck') && (
        <div className='text-12px text-warning break-words' data-testid='manual-run-message'>
          {drive.message.startsWith('manualRun.')
            ? manualError(t, new Error(drive.message))
            : shown === 'running'
              ? t(`${MANUAL_K}.retrying`, { message: drive.message })
              : drive.message}
        </div>
      )}
      {run && (
        <>
          <ManualNumbers run={run} />
          {run.update && (
            <div className='text-12px text-t-tertiary' data-testid='manual-run-updated'>
              {t(`${MANUAL_K}.updateInfo`, {
                ...run.update.list,
                recheck: run.update.recheck,
                code:
                  run.update.code === null
                    ? t(`${MANUAL_K}.updateCodeUnknown`)
                    : t(`${MANUAL_K}.updateCode`, { count: run.update.code }),
              })}
            </div>
          )}
          {run.only.length > 0 && (
            <div className='text-12px text-t-secondary break-words' data-testid='manual-run-only'>
              {t(`${MANUAL_K}.only`, { modules: run.only.join(', ') })}
            </div>
          )}
          {!run.built &&
            run.not_covered.map(({ modules, why }) => (
              <div key={modules.join()} className='text-12px text-t-tertiary'>
                {t(`${MANUAL_K}.notCovered`, { modules: modules.join(', '), why })}
              </div>
            ))}
          {!run.built && run.nameless.length > 0 && (
            <div className='text-12px text-warning break-words' data-testid='manual-run-nameless'>
              {t('team.workbench.docs.manualRun.note.nameless', { list: run.nameless.join('; ') })}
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
          {run?.built && asks && (
            <Button size='mini' type='text' data-testid='manual-run-open' onClick={() => openFile(run.built!.file)}>
              {t(`${MANUAL_K}.openDraft`)}
            </Button>
          )}
          {run?.built && (
            <Button size='mini' type='text' onClick={() => openFile(run.built!.trace)}>
              {t(`${MANUAL_K}.openTrace`)}
            </Button>
          )}
          {run && checked && !asks && (
            <Button size='mini' type='text' data-testid='manual-run-decide' onClick={() => setDeciding(true)}>
              {t(`${MANUAL_K}.reviewDecisions`)}
            </Button>
          )}
          {run && (
            <Tooltip content={t(`${MANUAL_K}.openUpdateHint`)} mini>
              <Button size='mini' type='text' data-testid='manual-run-update' onClick={onUpdate}>
                {t(`${MANUAL_K}.openUpdate`)}
              </Button>
            </Tooltip>
          )}
          <Tooltip content={t(`${MANUAL_K}.startNewHint`)} mini>
            <Button size='mini' type='text' data-testid='manual-run-restart' onClick={onRestart}>
              {t(`${MANUAL_K}.startNew`)}
            </Button>
          </Tooltip>
        </div>
      )}
      {deciding && run && (
        <DecisionDrawer
          team_id={team_id}
          workbook={run.confirm}
          updating={run.update !== null}
          onClose={() => setDeciding(false)}
          onDecided={() => {
            setDeciding(false);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
