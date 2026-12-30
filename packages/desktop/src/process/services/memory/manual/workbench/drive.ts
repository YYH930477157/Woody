/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Hands out the work on a manual piece by piece. Every module and every chapter gets a chat with a
 * fresh context; what counts as done is what `manual_run` saved, never what an agent says. It only
 * stops before the manual is finished when a piece is not done after several tries.
 */

import path from 'path';
import type { ManualDrive, ManualNotice } from '@/common/types/todo/manualRun';
import type { Translate } from '../confirmation';
import type { ManualOrder, ManualService, ManualStep } from '../index';
import { HiddenTurnError, type HiddenTurn } from '../../hiddenTurn';
import type { ManualConversations } from './conversations';
import { failureOf, type TurnFailure } from './failure';

export type ManualDriveOptions = {
  manual: Pick<ManualService, 'order' | 'setDriven' | 'step' | 'answer' | 'view' | 'skipReview'>;
  conversations: ManualConversations;
  t: Translate;
  wait: (ms: number) => Promise<void>;
  /** Hears when the work ends, unless the user stopped it. */
  ended?: (team_id: string, state: ManualNotice['state']) => void;
  /** Keeps the computer awake while a manual is written. */
  hold?: () => () => void;
};

type Job = {
  team_id: string;
  workspace: string;
  drive: ManualDrive;
  stopped: boolean;
  turn: HiddenTurn | null;
  finished: Promise<void>;
};
type Piece = Extract<ManualStep, { unit: string }>;

const KEY = 'team.workbench.docs.manualDrive';
/** Turns one piece may take before the user has to look. */
const TRIES = 3;
const RETRY_WAIT_MS = 30_000;
const MINUTE_MS = 60_000;
/** While the service is away the work waits for it, 25 minutes in all. */
const OUTAGE_WAITS_MS = [0.5, 1, 2, 4, 5, 6, 6.5].map((minutes) => minutes * MINUTE_MS);
const STOP_CHECK_MS = 1_000;

export function createManualDrive({ manual, conversations, t, wait, hold, ended }: ManualDriveOptions) {
  /** One per project: two teams can share a project, and with it the manual. */
  const jobs = new Map<string, Job>();
  const keyOf = (workspace: string): string => path.resolve(workspace).toLowerCase();
  /** Projects whose decisions are being saved: nothing may start in between. */
  const deciding = new Set<string>();
  const running = (job: Job | undefined): boolean => job?.drive.state === 'running';

  const pause = async (job: Job, ms: number): Promise<void> => {
    for (let left = ms; left > 0 && !job.stopped; left -= STOP_CHECK_MS) {
      // oxlint-disable-next-line no-await-in-loop -- waits in short steps, so a stop takes effect
      await wait(Math.min(left, STOP_CHECK_MS));
    }
  };

  const putAway = async (job: Job): Promise<void> => {
    const id = job.drive.conversation_id;
    if (!id) return;
    job.drive.conversation_id = null;
    await conversations.archive(id).catch((error: unknown) => {
      console.warn('[ManualDrive] a finished chat could not be archived:', error);
    });
  };

  /** One message and the turn it starts; answers why the turn failed, or null. */
  const send = async (job: Job, text: string): Promise<TurnFailure | null> => {
    job.turn = conversations.turn(job.drive.conversation_id ?? '', text, (count) => {
      job.drive.approval = count > 0;
    });
    try {
      await job.turn.answer;
      return null;
    } catch (error) {
      if (job.stopped) return null;
      console.warn('[ManualDrive] a turn failed:', error);
      if (error instanceof HiddenTurnError && error.reason === 'timeout') await job.turn.cancel();
      return failureOf(error, t);
    } finally {
      job.turn = null;
      job.drive.approval = false;
    }
  };

  const work = async (job: Job): Promise<void> => {
    let group: string | null = null;
    let last = '';
    let tries = 0;
    let outages = 0;
    /* oxlint-disable no-await-in-loop -- one piece after another, each depends on the one before */
    while (!job.stopped) {
      const step = await manual.step(job.workspace);
      const piece: Piece | null = 'unit' in step ? step : null;
      if (step.kind === 'build') {
        job.drive.step = { kind: 'build', title: '', position: 1, total: 1 };
        const reply = await manual.answer(job.workspace, { op: 'next' });
        await putAway(job);
        // What the check of the finished file found is in the manual's state; without a file it failed.
        const built = Boolean((await manual.view(job.workspace))?.built);
        job.drive = { ...job.drive, state: built ? 'done' : 'failed', step: null, message: built ? '' : reply.text };
        return;
      }
      const wanted = piece?.unit ?? 'plan';
      const wantedGroup = piece?.group ?? 'plan';
      if (wantedGroup !== group) {
        await putAway(job);
        group = wantedGroup;
      }
      // A large piece may take several turns, as long as each one gets further.
      const place = `${wanted} ${piece?.left ?? 0}`;
      if (place !== last) [last, tries] = [place, 0];
      if (tries >= TRIES) {
        if (piece?.kind === 'review') {
          await manual.skipReview(job.workspace, piece.unit);
          continue;
        }
        job.drive = { ...job.drive, state: 'stuck' };
        return;
      }
      job.drive.step = piece
        ? { kind: piece.kind, title: piece.title, position: piece.position, total: piece.total }
        : { kind: 'plan', title: '', position: 1, total: 1 };
      const kind = piece?.kind ?? 'plan';
      const values = { unit: wanted, title: piece?.title ?? '' };
      const text = [
        t(`${KEY}.message.${kind}`, values),
        ...(tries + outages > 0 ? [t(`${KEY}.message.again`)] : []),
      ].join('\n');
      if (!job.drive.conversation_id) {
        job.drive.conversation_id = await conversations.open(job.team_id, t(`${KEY}.chat.${kind}`, values));
      }
      if (job.stopped) return;
      const failure = await send(job, text);
      job.drive.message = failure?.message ?? '';
      if (failure?.kind === 'lasting') {
        job.drive = { ...job.drive, state: 'failed' };
        return;
      }
      if (failure?.kind === 'passing') {
        if (outages === OUTAGE_WAITS_MS.length) {
          job.drive = { ...job.drive, state: 'failed' };
          return;
        }
        await pause(job, OUTAGE_WAITS_MS[outages++]);
        continue;
      }
      outages = 0;
      tries++;
      if (failure && tries < TRIES) await pause(job, RETRY_WAIT_MS * tries);
    }
    /* oxlint-enable no-await-in-loop */
  };

  const run = (team_id: string, workspace: string, planning = false): void => {
    // The chat of a run that stopped is put away before the first new one opens.
    const conversation_id = jobs.get(keyOf(workspace))?.drive.conversation_id ?? null;
    const step = planning ? { kind: 'plan' as const, title: '', position: 1, total: 1 } : null;
    const drive: ManualDrive = { state: 'running', step, conversation_id, approval: false, message: '' };
    const job: Job = { team_id, workspace, drive, stopped: false, turn: null, finished: Promise.resolve() };
    jobs.set(keyOf(workspace), job);
    manual.setDriven(workspace, true);
    const release = hold?.();
    job.finished = work(job)
      .catch((error: unknown) => {
        console.warn('[ManualDrive] failed:', error);
        job.drive = { ...job.drive, state: 'failed', message: error instanceof Error ? error.message : String(error) };
      })
      .finally(() => {
        if (job.stopped) job.drive = { ...job.drive, state: 'stopped' };
        manual.setDriven(workspace, false);
        release?.();
        const { state } = job.drive;
        if (state !== 'running' && state !== 'stopped') ended?.(team_id, state);
      });
  };

  const stop = async (workspace: string): Promise<void> => {
    const job = jobs.get(keyOf(workspace));
    if (!job || !running(job)) return;
    job.stopped = true;
    await job.turn?.cancel();
    await job.finished;
  };

  /** Fails while the project's manual is being worked on, so nothing changes under the agents. */
  const assertIdle = (workspace: string): void => {
    if (deciding.has(keyOf(workspace)) || running(jobs.get(keyOf(workspace)))) throw new Error('manualRun.running');
  };

  return {
    /** Starts a manual, or goes on with the one in work when there is no order. */
    start(team_id: string, workspace: string, order?: ManualOrder): void {
      assertIdle(workspace);
      if (order) manual.order(workspace, order);
      run(team_id, workspace, Boolean(order));
    },
    /** Saves what the user decided, then goes on. */
    async decide(team_id: string, workspace: string, save: () => Promise<void>): Promise<void> {
      assertIdle(workspace);
      deciding.add(keyOf(workspace));
      try {
        await save();
      } finally {
        deciding.delete(keyOf(workspace));
      }
      run(team_id, workspace);
    },
    stop,
    state: (workspace: string): ManualDrive | null => jobs.get(keyOf(workspace))?.drive ?? null,
    async dispose(): Promise<void> {
      await Promise.all([...jobs.keys()].map(stop));
    },
  };
}

export type ManualDriveService = ReturnType<typeof createManualDrive>;
