/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Hands out the work on a manual piece by piece. Every module and every chapter gets a chat with a
 * fresh context, and several of them check the code at the same time; what counts as done is what
 * `manual_run` saved, never what an agent says. It only stops before the manual is finished when a
 * piece is not done after several tries.
 */

import path from 'path';
import { CHECK_CHATS_MAX } from '@/common/types/todo/docStandards';
import type { ManualDrive, ManualLane, ManualNotice } from '@/common/types/todo/manualRun';
import type { Translate } from '../confirmation';
import type { ManualOrder, ManualService, ManualStep } from '../index';
import { HiddenTurnError, type HiddenTurn } from '../../hiddenTurn';
import type { ManualConversations } from './conversations';
import { failureOf, type TurnFailure } from './failure';

export type ManualDriveOptions = {
  manual: Pick<ManualService, 'order' | 'setDriven' | 'step' | 'answer' | 'view' | 'skipReview' | 'skipReading'>;
  conversations: ManualConversations;
  t: Translate;
  wait: (ms: number) => Promise<void>;
  now?: () => number;
  /** How many chats check at the same time. */
  chats?: () => number;
  /** Hears when the work ends, unless the user stopped it. */
  ended?: (team_id: string, state: ManualNotice['state']) => void;
  /** Keeps the computer awake while a manual is written. */
  hold?: () => () => void;
};

/** A place for one chat at a time; the pieces of a group follow each other in the same one. */
type Lane = {
  view: ManualLane;
  /** The piece it has, or had last. */
  unit: string | null;
  group: string | null;
  /** The piece as far as it was, to count the tries that brought nothing. */
  place: string;
  outages: number;
  turn: HiddenTurn | null;
  /** Set as long as it is at a piece. */
  busy: Promise<void> | null;
  /** The higher, the later it was free. */
  freed: number;
};
type Job = {
  team_id: string;
  workspace: string;
  state: ManualDrive['state'];
  lanes: Lane[];
  /** The one that cannot go on, and why. Nothing is begun any more; the others finish their turn. */
  halt: { lane: Lane; state: 'stuck' | 'failed' } | null;
  /** Turns that brought nothing, by piece. */
  tries: Map<string, number>;
  /** When the service was too busy for as many chats as there were. */
  crowded: number[];
  stopped: boolean;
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
/** For this long one chat fewer works after the service was too busy. */
const CROWDED_MS = 10 * MINUTE_MS;
const STOP_CHECK_MS = 1_000;

let lanes = 0;
const newLane = (view: Partial<ManualLane> = {}): Lane => ({
  view: { id: ++lanes, step: null, conversation_id: null, approval: false, message: '', ...view },
  unit: null,
  group: null,
  place: '',
  outages: 0,
  turn: null,
  busy: null,
  freed: 0,
});
const whole = (kind: 'read' | 'plan' | 'build'): ManualLane['step'] => {
  return { kind, title: '', position: 1, total: 1, part: '', points: [] };
};
const isOver = (job: Job): boolean => job.stopped || job.halt !== null;
const busyLanes = ({ lanes }: Job): Lane[] => lanes.filter(({ busy }) => busy !== null);
/** The lanes without work, the one that was at work last first. */
const freeLanes = ({ lanes }: Job): Lane[] =>
  lanes.filter(({ busy }) => busy === null).toSorted((a, b) => b.freed - a.freed);
/** The lane the user sees first. */
const frontOf = (job: Job): Lane => job.halt?.lane ?? busyLanes(job)[0] ?? freeLanes(job)[0];

export function createManualDrive(options: ManualDriveOptions) {
  const { manual, conversations, t, wait, hold, ended, now = Date.now, chats = () => CHECK_CHATS_MAX } = options;
  /** One per project: two teams can share a project, and with it the manual. */
  const jobs = new Map<string, Job>();
  const keyOf = (workspace: string): string => path.resolve(workspace).toLowerCase();
  /** Projects whose decisions are being saved: nothing may start in between. */
  const deciding = new Set<string>();
  const running = (job: Job | undefined): boolean => job?.state === 'running';
  let freed = 0;

  const pause = async (job: Job, ms: number): Promise<void> => {
    for (let left = ms; left > 0 && !isOver(job); left -= STOP_CHECK_MS) {
      // oxlint-disable-next-line no-await-in-loop -- waits in short steps, so a stop takes effect
      await wait(Math.min(left, STOP_CHECK_MS));
    }
  };

  const putAway = async ({ view }: Lane): Promise<void> => {
    const id = view.conversation_id;
    if (!id) return;
    view.conversation_id = null;
    await conversations.archive(id).catch((error: unknown) => {
      console.warn('[ManualDrive] a finished chat could not be archived:', error);
    });
  };

  /** One message and the turn it starts; answers why the turn failed, or null. */
  const send = async (job: Job, lane: Lane, text: string): Promise<TurnFailure | null> => {
    lane.turn = conversations.turn(lane.view.conversation_id ?? '', text, (count) => {
      lane.view.approval = count > 0;
    });
    try {
      await lane.turn.answer;
      return null;
    } catch (error) {
      if (job.stopped) return null;
      console.warn('[ManualDrive] a turn failed:', error);
      if (error instanceof HiddenTurnError && error.reason === 'timeout') await lane.turn.cancel();
      return failureOf(error, t);
    } finally {
      lane.turn = null;
      lane.view.approval = false;
    }
  };

  const giveUp = (job: Job, lane: Lane, state: 'stuck' | 'failed'): void => {
    job.halt ??= { lane, state };
  };

  /** One turn on a piece, or on the plan when there is no piece yet. */
  const turn = async (job: Job, lane: Lane, piece: Piece | null): Promise<void> => {
    const unit = piece?.unit ?? 'plan';
    const group = piece?.group ?? 'plan';
    if (group !== lane.group) {
      await putAway(lane);
      lane.group = group;
    }
    // A large piece may take several turns, as long as each one gets further.
    const place = `${unit} ${piece?.left ?? 0}`;
    if (place !== lane.place) job.tries.delete(lane.place);
    lane.place = place;
    const tries = job.tries.get(place) ?? 0;
    if (tries >= TRIES) {
      if (piece?.kind === 'review') await manual.skipReview(job.workspace, piece.unit);
      else if (piece?.kind === 'read') await manual.skipReading(job.workspace, piece.unit);
      else giveUp(job, lane, 'stuck');
      return;
    }
    const kind = piece?.kind ?? 'plan';
    if (piece) {
      const { title, position, total, part, points } = piece;
      lane.view.step = { kind: piece.kind, title, position, total, part, points };
    } else lane.view.step = whole('plan');
    const values = { unit, title: piece?.title ?? '' };
    const text = [
      t(`${KEY}.message.${kind}`, values),
      ...(tries + lane.outages > 0 ? [t(`${KEY}.message.again`)] : []),
    ].join('\n');
    lane.view.conversation_id ??= await conversations.open(job.team_id, t(`${KEY}.chat.${kind}`, values));
    if (isOver(job)) return;
    const failure = await send(job, lane, text);
    lane.view.message = failure?.message ?? '';
    if (failure?.kind === 'lasting') return giveUp(job, lane, 'failed');
    if (failure?.kind === 'passing') {
      const hasOthers = busyLanes(job).some((other) => other !== lane && other.unit !== null);
      if (failure.crowded && hasOthers) {
        // The others go on, and one of them takes the piece over.
        job.crowded.push(now());
        Object.assign(lane, { unit: null, group: null, place: '' });
        lane.view.message = '';
        return putAway(lane);
      }
      if (lane.outages === OUTAGE_WAITS_MS.length) return giveUp(job, lane, 'failed');
      await pause(job, OUTAGE_WAITS_MS[lane.outages++]);
      return;
    }
    lane.outages = 0;
    job.tries.set(place, tries + 1);
    if (failure && tries + 1 < TRIES) await pause(job, RETRY_WAIT_MS * (tries + 1));
  };

  const begin = (job: Job, lane: Lane, piece: Piece | null): void => {
    if (!job.lanes.includes(lane)) job.lanes.push(lane);
    lane.unit = piece?.unit ?? null;
    lane.busy = turn(job, lane, piece)
      .catch((error: unknown) => {
        console.warn('[ManualDrive] failed:', error);
        lane.view.message = error instanceof Error ? error.message : String(error);
        giveUp(job, lane, 'failed');
      })
      .finally(() => {
        lane.busy = null;
        lane.freed = ++freed;
      });
  };

  /** What is next, and for which lane: one that goes on with what it has read comes first. */
  const nextFor = async (job: Job): Promise<{ lane: Lane; step: ManualStep }> => {
    const taken = busyLanes(job)
      .map(({ unit }) => unit)
      .filter((unit) => unit !== null);
    const free = freeLanes(job);
    let found: { lane: Lane; step: ManualStep } | null = null;
    for (const lane of free.length > 0 ? free : [newLane()]) {
      // oxlint-disable-next-line no-await-in-loop -- mostly the first one is it
      const step = await manual.step(job.workspace, { taken, unit: lane.unit, group: lane.group });
      if (!('unit' in step) || step.group === lane.group) return { lane, step };
      found ??= { lane, step };
    }
    return found!;
  };

  const build = async (job: Job, lane: Lane): Promise<void> => {
    if (!job.lanes.includes(lane)) job.lanes.push(lane);
    lane.view.step = whole('build');
    const reply = await manual.answer(job.workspace, { op: 'next' });
    await putAway(lane);
    // What the check of the finished file found is in the manual's state; without a file it failed.
    const built = Boolean((await manual.view(job.workspace))?.built);
    Object.assign(lane.view, { step: null, message: built ? '' : reply.text });
    job.state = built ? 'done' : 'failed';
  };

  const work = async (job: Job): Promise<void> => {
    /* oxlint-disable no-await-in-loop -- what is next depends on what was done */
    while (!isOver(job)) {
      const busy = busyLanes(job).map((lane) => lane.busy);
      const crowded = job.crowded.filter((at) => now() - at < CROWDED_MS).length;
      const next = busy.length < Math.max(1, chats() - crowded) ? await nextFor(job) : null;
      if (isOver(job)) return;
      if (!next || next.step.kind === 'wait') {
        await Promise.race(busy);
        continue;
      }
      const { lane, step } = next;
      if (step.kind !== 'check' && step.kind !== 'read') {
        // Only looking into the code is done by several: a chapter is written from all that was found.
        if (busy.length > 0) {
          await Promise.all(busy);
          continue;
        }
        await Promise.all(job.lanes.filter((other) => other !== lane).map(putAway));
        job.lanes = [lane];
      }
      if (step.kind === 'build') return build(job, lane);
      begin(job, lane, 'unit' in step ? step : null);
    }
    /* oxlint-enable no-await-in-loop */
  };

  const run = (team_id: string, workspace: string, planning = false): void => {
    const before = jobs.get(keyOf(workspace));
    const job: Job = {
      team_id,
      workspace,
      state: 'running',
      // The chat of a run that stopped is put away before the first new one opens.
      lanes: [
        newLane({
          step: planning ? whole('read') : null,
          conversation_id: before ? frontOf(before).view.conversation_id : null,
        }),
      ],
      halt: null,
      tries: new Map(),
      crowded: [],
      stopped: false,
      finished: Promise.resolve(),
    };
    jobs.set(keyOf(workspace), job);
    manual.setDriven(workspace, true);
    const release = hold?.();
    job.finished = work(job)
      .catch((error: unknown) => {
        console.warn('[ManualDrive] failed:', error);
        const lane = frontOf(job);
        lane.view.message = error instanceof Error ? error.message : String(error);
        giveUp(job, lane, 'failed');
      })
      .then(async () => {
        const front = frontOf(job);
        await Promise.all(busyLanes(job).map((lane) => lane.busy));
        // One chat stays, for the user to see how far it was.
        await Promise.all(job.lanes.filter((lane) => lane !== front).map(putAway));
        job.lanes = [front];
      })
      .finally(() => {
        if (job.stopped) job.state = 'stopped';
        else if (job.halt) job.state = job.halt.state;
        manual.setDriven(workspace, false);
        release?.();
        const { state } = job;
        if (state !== 'running' && state !== 'stopped') ended?.(team_id, state);
      });
  };

  const stop = async (workspace: string): Promise<void> => {
    const job = jobs.get(keyOf(workspace));
    if (!job || !running(job)) return;
    job.stopped = true;
    await Promise.all(job.lanes.map((lane) => lane.turn?.cancel()));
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
    state(workspace: string): ManualDrive | null {
      const job = jobs.get(keyOf(workspace));
      if (!job) return null;
      const front = frontOf(job);
      const others = busyLanes(job).filter((lane) => lane !== front);
      return { ...front.view, state: job.state, others: others.map(({ view }) => ({ ...view })) };
    },
    async dispose(): Promise<void> {
      await Promise.all([...jobs.keys()].map(stop));
    },
  };
}

export type ManualDriveService = ReturnType<typeof createManualDrive>;
