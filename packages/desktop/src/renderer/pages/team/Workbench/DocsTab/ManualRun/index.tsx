/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Message, Progress, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ipcBridge } from '@/common';
import { emitter } from '@/renderer/utils/emitter';
import type { ManualState, ManualView } from '@/common/types/todo/manualRun';
import DecisionDrawer from './DecisionDrawer';
import { manualError, MANUAL_K } from './useManualRun';

type Shown = NonNullable<ManualState['drive']>['state'] | 'draft' | 'idle';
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

const isChecked = ({ placed, checked }: ManualView): boolean => placed && checked.done === checked.total;

/** What the state means to the user: a manual can also be in work without Woody handing it out. */
export function shownState({ run, drive }: ManualState): Shown {
  if (drive?.state === 'running') return 'running';
  // A new manual that could not be planned: the one before it is still there, but not what the user asked for.
  if (drive?.step?.kind === 'plan' && ['stopped', 'stuck', 'failed'].includes(drive.state)) return drive.state;
  if (run?.built) return run.built.draft ? 'draft' : 'done';
  if (run && !run.decided && isChecked(run)) return 'waiting';
  return drive && drive.state !== 'waiting' && drive.state !== 'done' ? drive.state : 'idle';
}

function Stage({ label, done, total }: { label: string; done: number; total: number }) {
  const { t } = useTranslation();
  return (
    <div className='flex-1 min-w-120px'>
      <div className='flex text-12px text-t-secondary'>
        <span>{label}</span>
        <span className='ms-auto text-t-tertiary'>{t(`${MANUAL_K}.count`, { done, total })}</span>
      </div>
      <Progress size='small' showText={false} percent={total > 0 ? Math.round((done / total) * 100) : 0} />
    </div>
  );
}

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
  // An update keeps the decisions made before while it checks.
  const decision =
    !run || !checked
      ? ''
      : !run.decided
        ? t(`${MANUAL_K}.decideWaiting`, { count: run.undecided })
        : run.differences === 0
          ? t(`${MANUAL_K}.decideNone`)
          : run.undecided > 0
            ? t(`${MANUAL_K}.decideDraft`, { count: run.undecided })
            : t(`${MANUAL_K}.decideDone`);
  const canResume = ['stopped', 'stuck', 'failed', 'idle'].includes(shown);

  return (
    <div className='flex flex-col gap-10px p-10px rd-8px bg-fill-1' data-testid='manual-run'>
      <div className='flex items-center gap-8px min-w-0 flex-wrap'>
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
          {canResume && (
            <Button
              size='mini'
              type='primary'
              loading={busy}
              data-testid='manual-run-resume'
              onClick={() => void call(() => ipcBridge.manualRun.resume.invoke({ team_id }))}
            >
              {t(`${MANUAL_K}.resume`)}
            </Button>
          )}
          {run && checked && shown !== 'running' && (
            <Button
              size='mini'
              type={shown === 'waiting' ? 'primary' : 'secondary'}
              data-testid='manual-run-decide'
              onClick={() => setDeciding(true)}
            >
              {t(`${MANUAL_K}.${run.decided ? 'reviewDecisions' : 'openDecisions'}`)}
            </Button>
          )}
          {run && shown !== 'running' && (
            <Button size='mini' data-testid='manual-run-update' onClick={onUpdate}>
              {t(`${MANUAL_K}.openUpdate`)}
            </Button>
          )}
          {run && shown !== 'running' && (
            <Button size='mini' type='text' data-testid='manual-run-restart' onClick={onRestart}>
              {t(`${MANUAL_K}.startNew`)}
            </Button>
          )}
        </div>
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
      {shown === 'stuck' && <div className='text-12px text-warning'>{t(`${MANUAL_K}.stuck`)}</div>}
      {drive?.message && (shown === 'running' || shown === 'failed' || shown === 'stuck') && (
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
          <div className='flex items-start gap-16px flex-wrap'>
            <Stage label={t(`${MANUAL_K}.checked`)} {...run.checked} />
            <div className='flex-1 min-w-120px text-12px text-t-secondary'>
              <div>{t(`${MANUAL_K}.decide`)}</div>
              <div className='text-t-tertiary' data-testid='manual-run-decision'>
                {decision}
              </div>
            </div>
            <Stage label={t(`${MANUAL_K}.written`)} {...run.written} />
          </div>
          <div className='flex gap-6px flex-wrap' data-testid='manual-run-verdicts'>
            {Object.entries(run.verdicts).map(([verdict, count]) => (
              <Tag key={verdict} size='small'>
                {t(`team.workbench.docs.manualRun.kind.${verdict}`)} {count}
              </Tag>
            ))}
          </div>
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
          <div className='flex gap-6px flex-wrap'>
            <Button size='mini' type='primary' onClick={() => openFile(run.built!.file)}>
              {t(`${MANUAL_K}.openManual`)}
            </Button>
            <Button size='mini' onClick={() => openFile(run.built!.trace)}>
              {t(`${MANUAL_K}.openTrace`)}
            </Button>
          </div>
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
