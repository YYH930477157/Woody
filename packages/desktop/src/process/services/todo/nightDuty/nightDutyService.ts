/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Night duty on Woody's side. AionCore keeps the night itself (refused commands, saved
 * questions, the lead's notice); Woody prepares the team's worktree, keeps the computer awake,
 * looks at the team every minute, commits each finished requirement on the team branch, stops
 * the team at the end and keeps the morning report.
 */

import fs from 'fs';
import path from 'path';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { ITeamBatchState } from '@/common/types/team/orchestration';
import type {
  GitOperationOutcome,
  TeamWorktreeCreateResult,
  TeamWorktreeInfo,
} from '@/common/types/sourceControl/operationTypes';
import {
  NIGHT_ERROR_PREFIX,
  type NightBlocker,
  type NightDutyProblem,
  type NightDutyReadiness,
  type NightDutyRecord,
  type NightDutyStartParams,
  type NightDutyStatus,
  type NightQuestionPrompt,
  type NightRequirement,
} from '@/common/types/todo/nightDuty';
import type { NightDutyStore } from './nightDutyStore';
import {
  commitHold,
  commitSubject,
  nightCommitMessage,
  nightWorkPreview,
  requirementFiles,
  requirementsOf,
  toNightRequirement,
} from './nightReport';

/** AionCore's night duty, as `GET/PUT/DELETE /api/teams/:id/night-duty` return it. */
export type BackendNightDuty = {
  team_id: string;
  started_at: number;
  until: number;
  until_label?: string;
  ended_at?: number;
  requirements: string[];
  blockers: {
    id: string;
    kind: NightBlocker['kind'];
    slot_id: string;
    detail: string;
    reason?: string;
    questions?: NightQuestionPrompt[];
    count: number;
    at: number;
  }[];
};

/** The AionCore calls night duty makes; replaced in tests. */
export type NightDutyBackend = {
  team(team_id: string): Promise<TTeam | null>;
  start(
    team_id: string,
    body: { until: number; until_label: string; writable_roots: string[] }
  ): Promise<BackendNightDuty>;
  end(team_id: string): Promise<BackendNightDuty | null>;
  get(team_id: string): Promise<BackendNightDuty | null>;
  batches(team_id: string): Promise<ITeamBatchState[]>;
  stopSession(team_id: string): Promise<void>;
  sendToMember(team_id: string, slot_id: string, content: string): Promise<void>;
  moveWorkspace(team_id: string, workspace: string, workspace_mode: 'isolated'): Promise<void>;
};

/** The Git calls night duty makes; replaced in tests. */
export type NightDutyGit = {
  /** The repository root around a folder, or null outside one. */
  topLevel(folder: string): Promise<string | null>;
  /** The repository's main folder (the first worktree), or null. */
  mainRoot(root: string): Promise<string | null>;
  describe(root: string): Promise<TeamWorktreeInfo | null>;
  update(root: string, abortOnConflict: boolean): Promise<GitOperationOutcome>;
  create(folder: string, name: string): Promise<TeamWorktreeCreateResult>;
  discard(worktree: string): Promise<boolean>;
  /** Changed or new files under `root`, relative with `/`; only among `files` when given. */
  changed(root: string, files?: readonly string[]): Promise<string[]>;
  /** Commits exactly `files` with `message`; returns the new commit. */
  commit(root: string, files: readonly string[], message: string): Promise<string>;
  /** Keeps `name` out of Git in every worktree of the repository. */
  ignore(root: string, name: string): Promise<void>;
};

export type NightDutyDeps = {
  store: NightDutyStore;
  backend: NightDutyBackend;
  git: NightDutyGit;
  /** Keeps the computer from sleeping; returns a handle for `release`. */
  keepAwake: { hold(): number; release(handle: number): void };
  /** Links the chosen folder's knowledge folder into a new worktree, making the folder when missing. */
  linkFolder(target: string, link: string): Promise<void>;
  unlinkFolder(link: string): Promise<void>;
  exists(target: string): Promise<boolean>;
  /** When a file was last modified (ms), or null when it is gone; reads the file system by default. */
  modifiedAt?: (file: string) => Promise<number | null>;
  newId(): string;
  now?: () => number;
  pollMs?: number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
};

const POLL_MS = 60_000;
const KNOWLEDGE_DIR = '.woody';

const fail = (code: string): Error => new Error(`${NIGHT_ERROR_PREFIX}${code}`);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const PROBLEM_OF_REASON: Record<string, NightDutyProblem> = {
  dirtyWorktree: 'dirty',
  operationInProgress: 'operation',
  baseMissing: 'baseMissing',
  notTeamWorktree: 'notIsolated',
};

/** Blockers from AionCore with the member names; answers given in the morning are kept. */
function mergeBlockers(
  known: readonly NightBlocker[],
  fresh: BackendNightDuty['blockers'],
  team: TTeam | null
): NightBlocker[] {
  return fresh.map((blocker) => {
    const previous = known.find((b) => b.id === blocker.id);
    const member = team?.assistants.find((a) => a.slot_id === blocker.slot_id)?.assistant_name;
    return {
      id: blocker.id,
      kind: blocker.kind,
      slot_id: blocker.slot_id,
      ...(member ? { member } : {}),
      detail: blocker.detail,
      reason: blocker.reason ?? '',
      ...(blocker.questions?.length ? { questions: blocker.questions } : {}),
      count: blocker.count,
      at: blocker.at,
      ...(previous?.answered_at ? { answered_at: previous.answered_at, answer: previous.answer } : {}),
    };
  });
}

export function createNightDutyService(deps: NightDutyDeps) {
  const { store, backend, git } = deps;
  const now = deps.now ?? Date.now;
  const pollMs = deps.pollMs ?? POLL_MS;
  const modifiedAt =
    deps.modifiedAt ??
    ((file: string) =>
      fs.promises.stat(file).then(
        (stat) => stat.mtimeMs,
        (): null => null
      ));
  const schedule = deps.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = deps.clearTimeout ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const timers = new Map<string, { end?: unknown; poll?: unknown }>();
  let awake: number | null = null;
  // One change at a time per team: a look, the end and an answer never overlap.
  const queues = new Map<string, Promise<unknown>>();
  const serial = <T>(team_id: string, work: () => Promise<T>): Promise<T> => {
    const previous = queues.get(team_id) ?? Promise.resolve();
    const next = previous.catch((): undefined => undefined).then(work);
    queues.set(
      team_id,
      next.catch((): undefined => undefined)
    );
    return next;
  };

  const holdAwake = () => {
    if (awake === null) awake = deps.keepAwake.hold();
  };
  const releaseAwake = () => {
    if (awake !== null && store.allRunning().length === 0) {
      deps.keepAwake.release(awake);
      awake = null;
    }
  };

  const disarm = (team_id: string) => {
    const armed = timers.get(team_id);
    if (armed?.end !== undefined) cancel(armed.end);
    if (armed?.poll !== undefined) cancel(armed.poll);
    timers.delete(team_id);
  };

  const arm = (record: NightDutyRecord) => {
    disarm(record.team_id);
    holdAwake();
    const entry: { end?: unknown; poll?: unknown } = {};
    entry.end = schedule(
      () => void end(record.team_id, 'time').catch((error) => console.warn('[NightDuty] end failed:', error)),
      Math.max(0, record.until - now())
    );
    const tick = () => {
      entry.poll = schedule(() => {
        void look(record.team_id)
          .catch((error) => console.warn('[NightDuty] look failed:', error))
          .finally(() => {
            if (timers.get(record.team_id) === entry) tick();
          });
      }, pollMs);
    };
    tick();
    timers.set(record.team_id, entry);
  };

  /** The report lines of the night's requirements; finished ones are committed once. */
  const updateRequirements = async (
    record: NightDutyRecord,
    batches: readonly ITeamBatchState[]
  ): Promise<NightRequirement[]> => {
    const all = requirementsOf(batches);
    const items = all.filter((item) => record.keys.includes(item.key));
    const out: NightRequirement[] = [];
    for (const item of items) {
      const previous = record.requirements.find((r) => r.key === item.key);
      const files = requirementFiles(item, record.workspace, record.worktree);
      const line = toNightRequirement(item, files, record.blockers, previous);
      if (item.stage === 'done' && !line.commit) {
        // oxlint-disable-next-line no-await-in-loop -- requirements are looked at one after another
        const hold = await commitHold(item, all, record.workspace, record.worktree, (file) =>
          modifiedAt(path.join(record.worktree, file))
        );
        if (hold) {
          line.commit_error = hold;
          out.push(line);
          continue;
        }
        try {
          // oxlint-disable-next-line no-await-in-loop -- commits go one after another on one branch
          const changed = files.length ? await git.changed(record.worktree, files) : [];
          if (changed.length) {
            const message = nightCommitMessage(item, changed);
            // oxlint-disable-next-line no-await-in-loop -- commits go one after another on one branch
            const sha = await git.commit(record.worktree, changed, message);
            line.commit = { sha, subject: commitSubject(message), files: changed };
            delete line.commit_error;
          } else {
            line.commit_error = files.length ? 'noChanges' : 'noFiles';
          }
        } catch (error) {
          line.commit_error = messageOf(error);
        }
      }
      out.push(line);
    }
    // Requirements the lead was handed that have no tasks yet keep a line too.
    for (const key of record.keys) {
      if (out.some((line) => line.key === key)) continue;
      const previous = record.requirements.find((r) => r.key === key);
      out.push(
        previous ?? {
          key,
          title: '',
          stage: 'planning',
          outcome: 'unfinished',
          summaries: [],
          evidence: [],
          concerns: [],
          files: [],
        }
      );
    }
    return out;
  };

  /** One look at the team: blockers, requirement stages, and commits of finished requirements. */
  const lookOnce = async (record: NightDutyRecord, duty?: BackendNightDuty | null): Promise<NightDutyRecord> => {
    const [fresh, batches, team] = await Promise.all([
      duty === undefined ? backend.get(record.team_id).catch((): null => null) : Promise.resolve(duty),
      backend.batches(record.team_id).catch((error: unknown): null => {
        record.problems = [...record.problems.slice(-9), `batches: ${messageOf(error)}`];
        return null;
      }),
      backend.team(record.team_id).catch((): null => null),
    ]);
    if (fresh) record.blockers = mergeBlockers(record.blockers, fresh.blockers, team);
    if (batches) record.requirements = await updateRequirements(record, batches);
    return record;
  };

  async function look(team_id: string): Promise<NightDutyRecord | null> {
    return serial(team_id, async () => {
      const record = store.running(team_id);
      if (!record) return null;
      return store.save(await lookOnce(record));
    });
  }

  /**
   * The team worktree the team works in, or null when it works in the chosen folder. Git decides,
   * not the team's mode: AionCore keeps every team as shared, also those made with their own
   * workspace.
   */
  const teamWorktreeOf = async (workspace: string) => {
    const root = await git.topLevel(workspace).catch((): null => null);
    const info = root ? await git.describe(root).catch((): null => null) : null;
    return root && info ? { root, info } : null;
  };

  async function readiness(team: TTeam): Promise<NightDutyReadiness> {
    const batches = await backend.batches(team.id).catch((): never[] => []);
    const work = nightWorkPreview(batches);
    const own = await teamWorktreeOf(team.workspace);
    const isolated = Boolean(own);
    if (store.running(team.id)) return { isolated, work, problem: 'running' };
    if (!own) return { isolated, work, problem: 'notIsolated' };
    const { info } = own;
    const base = { isolated, branch: info.branch, base: info.base, behind: info.behind, work };
    if (info.operation) return { ...base, problem: 'operation' };
    if (info.dirty) return { ...base, problem: 'dirty' };
    if (!info.baseExists) return { ...base, problem: 'baseMissing' };
    if (work.length === 0) return { ...base, problem: 'noWork' };
    return base;
  }

  async function status(team_id: string): Promise<NightDutyStatus> {
    const team = await backend.team(team_id);
    const ready: NightDutyReadiness = team
      ? await readiness(team)
      : { isolated: false, work: [], problem: 'notIsolated' };
    return { running: store.running(team_id), last: store.last(team_id), ready };
  }

  /** The folders outside the worktree members may write to: the chosen folder's knowledge folder. */
  const writableRoots = async (root: string, workspace: string): Promise<string[]> => {
    const main = await git.mainRoot(root).catch((): null => null);
    if (!main) return [];
    const relative = path.relative(root, workspace);
    const inside = relative && !relative.startsWith('..') ? relative : '';
    return [...new Set([path.join(main, inside, KNOWLEDGE_DIR), path.join(main, KNOWLEDGE_DIR)])];
  };

  async function start(params: NightDutyStartParams): Promise<NightDutyRecord> {
    return serial(params.team_id, async () => {
      if (!(params.until > now())) throw fail('pastEnd');
      if (store.running(params.team_id)) throw fail('running');
      const team = await backend.team(params.team_id);
      if (!team) throw fail('noTeam');
      const own = await teamWorktreeOf(team.workspace);
      if (!own) throw fail('notIsolated');
      const { root, info } = own;
      // The night starts from the base branch's latest commits; a conflict needs the user.
      const synced = await git.update(root, true);
      if (synced.state === 'conflict') throw fail('syncConflict');
      if (synced.state !== 'complete') throw fail(PROBLEM_OF_REASON[synced.reason ?? ''] ?? 'syncFailed');
      let duty: BackendNightDuty;
      try {
        duty = await backend.start(team.id, {
          until: params.until,
          until_label: params.until_label,
          writable_roots: await writableRoots(root, team.workspace),
        });
      } catch (error) {
        if (/no confirmed requirement/i.test(messageOf(error))) throw fail('noWork');
        throw error;
      }
      const record = store.save({
        id: deps.newId(),
        team_id: team.id,
        team_name: team.name,
        started_at: now(),
        until: params.until,
        until_label: params.until_label,
        status: 'running',
        workspace: team.workspace,
        worktree: root,
        branch: info.branch,
        base: info.base,
        keys: duty.requirements,
        requirements: [],
        blockers: [],
        uncommitted: [],
        problems: [],
      });
      arm(record);
      return record;
    });
  }

  async function end(team_id: string, by: NonNullable<NightDutyRecord['ended_by']>): Promise<NightDutyRecord | null> {
    return serial(team_id, async () => {
      const record = store.running(team_id);
      if (!record) return store.last(team_id);
      disarm(team_id);
      // The members stop first: once the night ends nothing refuses their commands any more.
      try {
        await backend.stopSession(team_id);
      } catch (error) {
        record.problems.push(`stop: ${messageOf(error)}`);
      }
      let duty: BackendNightDuty | null = null;
      try {
        duty = await backend.end(team_id);
      } catch (error) {
        record.problems.push(`end: ${messageOf(error)}`);
      }
      await lookOnce(record, duty);
      record.uncommitted = await git.changed(record.worktree).catch((): never[] => []);
      record.status = 'ended';
      record.ended_at = Math.min(now(), record.until);
      record.ended_by = by;
      store.save(record);
      releaseAwake();
      return record;
    });
  }

  /** Sends the user's answer to the member who asked at night, as a message. */
  async function answer(
    team_id: string,
    record_id: string,
    blocker_id: string,
    text: string
  ): Promise<NightDutyRecord> {
    return serial(team_id, async () => {
      const record = store.get(record_id);
      const blocker = record?.team_id === team_id ? record.blockers.find((b) => b.id === blocker_id) : undefined;
      if (!record || !blocker || blocker.kind !== 'question') throw fail('noQuestion');
      const reply = text.trim();
      if (!reply) throw fail('emptyAnswer');
      const asked = (blocker.questions ?? []).map((q) => q.question.trim()).filter(Boolean);
      await backend.sendToMember(
        team_id,
        blocker.slot_id,
        [
          'The user answered the question you saved during night duty.',
          ...(asked.length ? asked.map((q) => `Question: ${q}`) : [`Question: ${blocker.detail}`]),
          `Answer: ${reply}`,
        ].join('\n')
      );
      blocker.answered_at = now();
      blocker.answer = reply;
      return store.save(record);
    });
  }

  /**
   * Moves a team that works in the chosen folder into its own worktree beside it. The knowledge
   * folder stays where it is and is linked into the worktree, so the members still find it.
   */
  async function moveToWorktree(team_id: string): Promise<string> {
    return serial(team_id, async () => {
      if (store.running(team_id)) throw fail('running');
      const team = await backend.team(team_id);
      if (!team) throw fail('noTeam');
      if (await teamWorktreeOf(team.workspace)) return team.workspace;
      const created = await git.create(team.workspace, team.name);
      if (created.state !== 'complete') {
        const known = ['notRepository', 'detached', 'noCommits', 'nameTaken'];
        throw fail(created.reason && known.includes(created.reason) ? created.reason : 'worktreeFailed');
      }
      const { workspace, worktree } = created.worktree;
      const knowledge = path.join(team.workspace, KNOWLEDGE_DIR);
      const link = path.join(workspace, KNOWLEDGE_DIR);
      let linked = false;
      try {
        // Knowledge the members write later also lands in the chosen folder, as for a team made
        // with its own workspace; a knowledge folder tracked in Git is already in the worktree.
        if (!(await deps.exists(link))) {
          await deps.linkFolder(knowledge, link);
          linked = true;
        }
        // Untracked knowledge would make the worktree look changed and block the night.
        await git.ignore(worktree, KNOWLEDGE_DIR);
        await backend.moveWorkspace(team_id, workspace, 'isolated');
      } catch (error) {
        if (linked) await deps.unlinkFolder(link).catch((): undefined => undefined);
        await git.discard(worktree).catch((): false => false);
        throw error;
      }
      return workspace;
    });
  }

  /** At startup: nights still running resume, nights past their end are ended. */
  async function resume(): Promise<void> {
    for (const record of store.allRunning()) {
      if (now() >= record.until) {
        // oxlint-disable-next-line no-await-in-loop -- one team after another
        await end(record.team_id, 'restart').catch((error) => console.warn('[NightDuty] end failed:', error));
        continue;
      }
      try {
        // AionCore starts empty after a restart: the night is handed over again.
        // oxlint-disable-next-line no-await-in-loop -- one team after another
        const writable_roots = await writableRoots(record.worktree, record.workspace);
        // oxlint-disable-next-line no-await-in-loop -- one team after another
        await backend.start(record.team_id, { until: record.until, until_label: record.until_label, writable_roots });
        arm(record);
      } catch (error) {
        record.problems.push(`resume: ${messageOf(error)}`);
        store.save(record);
        // oxlint-disable-next-line no-await-in-loop -- one team after another
        await end(record.team_id, 'restart').catch((): undefined => undefined);
      }
    }
  }

  function dispose(): void {
    // Deleting the visited entry while iterating a Map is safe.
    for (const team_id of timers.keys()) disarm(team_id);
    if (awake !== null) deps.keepAwake.release(awake);
    awake = null;
  }

  return { status, start, end, look, answer, moveToWorktree, resume, dispose };
}

export type NightDutyService = ReturnType<typeof createNightDutyService>;
