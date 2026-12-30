/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Follows the manuals in work: what is being done, what was done, and how long it took. It runs in
 * the main process, so that nothing is missed while the window shows another page or none at all.
 */

import type { ManualDetail, ManualLane, ManualPart, ManualState } from '@/common/types/todo/manualRun';
import type { Request } from '@process/services/memory/hiddenTurn';
import type { ManualService } from '@process/services/memory/manual';
import type { ManualDriveService } from '@process/services/memory/manual/workbench/drive';
import { percentOf } from '../../shared/percent';
import type { LogEntry, Progress, Project, Working } from '../../shared/types';
import { chapterName, questionText } from '../../shared/words';
import { doingOf, type ChatMessage } from './activity';

const TICK_MS = 1_000;
/** The time spent is saved now and then, not every second. */
const SAVE_MS = 15_000;
/** A computer that slept did not work in the meantime. */
const LONGEST_TICK_MS = 5_000;
const LOG_MAX = 200;
const MESSAGES = 6;

type Watched = {
  project: Project;
  detail: ManualDetail | null;
  working: Working[];
  log: LogEntry[];
  spent_ms: number;
  saved_ms: number;
  last: number;
  running: boolean;
  /** What is described already while the code is read through; null at any other time. */
  described: number | null;
};

export type WatcherOptions = {
  request: Request;
  manual: Pick<ManualService, 'detail' | 'overview'>;
  drive: Pick<ManualDriveService, 'state'>;
  stateOf: (project: Project) => Promise<ManualState | null>;
  saveSpent: (id: string, spent_ms: number) => void;
  now?: () => number;
};

/** What became known or was written between two looks at a manual. */
export function changesOf(before: ManualDetail, after: ManualDetail): Omit<LogEntry, 'id' | 'at'>[] {
  const old = new Map(before.parts.map((part) => [part.id, part]));
  return after.parts.flatMap((part) => {
    const known: ManualPart | undefined = old.get(part.id);
    const title = chapterName(part.title);
    const states = new Map(known?.points.map(({ id, state }) => [id, state]));
    const entries: Omit<LogEntry, 'id' | 'at'>[] = part.points
      .filter(({ id, state }) => state !== 'open' && (states.get(id) ?? 'open') === 'open')
      .map(({ text, state, answers }) => {
        const [place] = answers.flatMap(({ places }) => places);
        const question = questionText(text);
        if (state === 'told' && place)
          return { key: 'found', values: { question, file: place.file, line: place.line, title } };
        return { key: state, values: { question, title } };
      });
    if (!known || known.needs === part.needs) return entries;
    const values = { title, count: part.remarks.length };
    if (known.needs === 'check') entries.push({ key: 'answered', values });
    if (part.needs === 'review') entries.push({ key: 'written', values });
    if (known.needs === 'review' && part.needs === 'write') entries.push({ key: 'corrected', values });
    if (part.needs === 'nothing') entries.push({ key: 'finished', values });
    return entries;
  });
}

export function createWatcher({ request, manual, drive, stateOf, saveSpent, now = Date.now }: WatcherOptions) {
  const watched = new Map<string, Watched>();
  let timer: NodeJS.Timeout | null = null;
  let ticking = false;
  let ids = 0;

  const watch = (project: Project): Watched => {
    const known = watched.get(project.id);
    if (known) {
      known.project = project;
      return known;
    }
    const fresh: Watched = {
      project,
      detail: null,
      working: [],
      log: [],
      spent_ms: project.spent_ms,
      saved_ms: project.spent_ms,
      last: now(),
      running: false,
      described: null,
    };
    watched.set(project.id, fresh);
    return fresh;
  };
  const note = (entry: Watched, key: string, values: LogEntry['values'] = {}): void => {
    entry.log = [{ id: ++ids, at: entry.spent_ms, key, values }, ...entry.log].slice(0, LOG_MAX);
  };
  const save = (entry: Watched): void => {
    if (entry.saved_ms === entry.spent_ms) return;
    entry.saved_ms = entry.spent_ms;
    saveSpent(entry.project.id, entry.spent_ms);
  };

  const readDetail = async (entry: Watched): Promise<void> => {
    const next = await manual.detail(entry.project.code, entry.detail?.stamp);
    if (!next) return;
    if (entry.detail) for (const { key, values } of changesOf(entry.detail, next)) note(entry, key, values);
    entry.detail = next;
  };

  /** Notes what the reading of the code brought. */
  const readFiles = async (entry: Watched, isReading: boolean): Promise<void> => {
    if (!isReading) {
      if (entry.described !== null) note(entry, 'overview');
      entry.described = null;
      return;
    }
    const overview = await manual.overview(entry.project.code);
    if (!overview) return;
    const { done, total } = overview.reading ?? { done: entry.described ?? 0, total: 0 };
    const count = done - (entry.described ?? done);
    if (count > 0) note(entry, 'described', { count, done, total });
    entry.described = done;
  };

  const workOf = async (code: string, lane: ManualLane): Promise<Working> => {
    const { id, conversation_id, step } = lane;
    const page = conversation_id
      ? await request<{ items: ChatMessage[] }>(
          'GET',
          `/api/conversations/${encodeURIComponent(conversation_id)}/messages?limit=${MESSAGES}&content_mode=full`
        )
      : { items: [] };
    const { title = '', part = '', points = [] } = step ?? {};
    return { id, part, title: chapterName(title), points, doing: await doingOf(code, lane, page.items) };
  };

  const look = async (entry: Watched): Promise<void> => {
    const at = now();
    const state = drive.state(entry.project.code);
    const running = state?.state === 'running';
    if (running) entry.spent_ms += Math.min(LONGEST_TICK_MS, Math.max(0, at - entry.last));
    entry.last = at;
    if (running !== entry.running) {
      entry.running = running;
      if (running) note(entry, 'started');
      else {
        // What the last piece brought comes before the end.
        await readDetail(entry);
        note(entry, state ? state.state : 'stopped');
        entry.working = [];
        save(entry);
      }
    }
    if (!running || !state) return;
    if (state.step) await readFiles(entry, state.step.kind === 'read');
    await readDetail(entry);
    entry.working = await Promise.all([state, ...state.others].map((lane) => workOf(entry.project.code, lane)));
    if (entry.spent_ms - entry.saved_ms >= SAVE_MS) save(entry);
  };

  const tick = async (): Promise<void> => {
    if (ticking) return;
    ticking = true;
    try {
      await Promise.all(
        [...watched.values()].map((entry) =>
          look(entry).catch((error: unknown) => console.warn('[ManualApp] looking at a manual failed:', error))
        )
      );
    } finally {
      ticking = false;
    }
  };

  return {
    /** Follows a project from now on. `fresh`: its manual starts over, and with it the time. */
    follow(project: Project, isFresh = false): void {
      const entry = watch(project);
      if (isFresh) Object.assign(entry, { detail: null, working: [], log: [], spent_ms: 0, last: now() });
      timer ??= setInterval(() => void tick(), TICK_MS);
    },
    forget(id: string): void {
      watched.delete(id);
    },
    async progress(project: Project, known?: string): Promise<Progress> {
      const entry = watch(project);
      const state = await stateOf(project);
      if (!entry.running) {
        await readDetail(entry);
        // The manual was given up, or the folder it was kept in is gone.
        if (!state?.run) entry.detail = null;
      }
      const { detail, working, log, spent_ms } = entry;
      return {
        state,
        detail: detail && detail.stamp !== known ? detail : null,
        working: state?.drive?.state === 'running' ? working : [],
        log,
        spent_ms,
        percent: percentOf(state, detail),
      };
    },
    tick,
    dispose(): void {
      if (timer) clearInterval(timer);
      timer = null;
      for (const entry of watched.values()) save(entry);
    },
  };
}
export type Watcher = ReturnType<typeof createWatcher>;
