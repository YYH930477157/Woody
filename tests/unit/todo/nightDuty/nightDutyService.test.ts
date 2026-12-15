/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { ITeamBatchState, ITeamRequirementItem } from '@/common/types/team/orchestration';
import type { TeamWorktreeInfo } from '@/common/types/sourceControl/operationTypes';
import {
  createNightDutyService,
  type BackendNightDuty,
  type NightDutyBackend,
  type NightDutyGit,
} from '@process/services/todo/nightDuty/nightDutyService';
import { createNightDutyStore } from '@process/services/todo/nightDuty/nightDutyStore';

const NOW = 1_000_000;
const UNTIL = NOW + 8 * 3600_000;
const ROOT = path.resolve('/work/project-night');
const MAIN = path.resolve('/work/project');

const team = (patch: Partial<TTeam> = {}): TTeam =>
  ({
    id: 't1',
    user_id: 'u',
    name: 'Night',
    workspace: ROOT,
    workspace_mode: 'isolated',
    assistants: [
      { slot_id: 'lead', role: 'leader', assistant_name: 'Lead' },
      { slot_id: 'dev', role: 'teammate', assistant_name: 'Dev' },
    ],
    created_at: 1,
    updated_at: 1,
    ...patch,
  }) as unknown as TTeam;

const info = (patch: Partial<TeamWorktreeInfo> = {}): TeamWorktreeInfo =>
  ({
    root: ROOT,
    branch: 'team/night',
    base: 'main',
    baseExists: true,
    ahead: 0,
    behind: 0,
    dirty: false,
    operation: null,
    ...patch,
  }) as unknown as TeamWorktreeInfo;

const requirement = (patch: Partial<ITeamRequirementItem> = {}): ITeamRequirementItem => ({
  id: 'r1',
  batch_id: 'b',
  key: 'R1',
  title: 'Alarm threshold',
  stage: 'implementing',
  owner_slots: ['dev'],
  rework_cycles: 0,
  task_ids: [],
  confirmed_at: 1,
  created_at: 1,
  updated_at: 1,
  ...patch,
});

const batches = (items: ITeamRequirementItem[]): ITeamBatchState[] => [
  {
    id: 'b',
    team_id: 't1',
    status: 'active',
    max_concurrent_workers: 2,
    requirements: items,
    created_at: 1,
    updated_at: 1,
  },
];

const duty = (patch: Partial<BackendNightDuty> = {}): BackendNightDuty => ({
  team_id: 't1',
  started_at: NOW,
  until: UNTIL,
  until_label: '07:30',
  requirements: ['R1'],
  blockers: [],
  ...patch,
});

let dir: string;
let calls: string[];
let backend: NightDutyBackend & Record<string, ReturnType<typeof vi.fn>>;
let git: NightDutyGit & Record<string, ReturnType<typeof vi.fn>>;
let timers: { fn: () => void; ms: number }[];
let keepAwake: { hold: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
let modifiedAt: ReturnType<typeof vi.fn>;
let links: {
  linkFolder: ReturnType<typeof vi.fn>;
  unlinkFolder: ReturnType<typeof vi.fn>;
  exists: ReturnType<typeof vi.fn>;
};

const make = () =>
  createNightDutyService({
    store: createNightDutyStore(path.join(dir, 'night-duty.json')),
    backend,
    git,
    keepAwake,
    ...links,
    modifiedAt,
    newId: () => 'night_1',
    now: () => NOW,
    pollMs: 60_000,
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimeout: () => undefined,
  });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woody-night-'));
  calls = [];
  backend = {
    team: vi.fn(async () => team()),
    start: vi.fn(async () => duty()),
    end: vi.fn(async () => {
      calls.push('end');
      return duty({ ended_at: NOW });
    }),
    get: vi.fn(async () => duty()),
    batches: vi.fn(async () => batches([requirement()])),
    stopSession: vi.fn(async () => {
      calls.push('stop');
    }),
    sendToMember: vi.fn(async () => undefined),
    moveWorkspace: vi.fn(async () => undefined),
  };
  git = {
    topLevel: vi.fn(async () => ROOT),
    mainRoot: vi.fn(async () => MAIN),
    describe: vi.fn(async () => info()),
    update: vi.fn(async () => ({ state: 'complete', reason: 'upToDate', output: '' })),
    create: vi.fn(async () => ({
      state: 'complete',
      worktree: { worktree: ROOT, workspace: ROOT, branch: 'team/night', base: 'main' },
      output: '',
    })),
    discard: vi.fn(async () => true),
    changed: vi.fn(async (_root: string, files?: readonly string[]) => (files ? [...files] : [])),
    commit: vi.fn(async () => 'abc123def'),
    ignore: vi.fn(async () => undefined),
  } as unknown as NightDutyGit & Record<string, ReturnType<typeof vi.fn>>;
  timers = [];
  modifiedAt = vi.fn(async (): Promise<number | null> => 0);
  keepAwake = { hold: vi.fn(() => 7), release: vi.fn() };
  links = {
    linkFolder: vi.fn(async () => undefined),
    unlinkFolder: vi.fn(async () => undefined),
    exists: vi.fn(async (target: string) => !target.startsWith(ROOT)),
  };
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const start = (service: ReturnType<typeof make>) =>
  service.start({ team_id: 't1', until: UNTIL, until_label: '07:30' });

describe('starting a night', () => {
  it('hands AionCore the end and the main folder knowledge as writable', async () => {
    const record = await start(make());
    expect(backend.start).toHaveBeenCalledWith('t1', {
      until: UNTIL,
      until_label: '07:30',
      writable_roots: [path.join(MAIN, '.woody')],
    });
    expect(record).toMatchObject({ status: 'running', keys: ['R1'], branch: 'team/night', worktree: ROOT });
  });

  it('keeps the computer awake and sets the end timer', async () => {
    await start(make());
    expect(keepAwake.hold).toHaveBeenCalledTimes(1);
    expect(timers.some((timer) => timer.ms === UNTIL - NOW)).toBe(true);
  });

  it('brings the base in first and refuses when that conflicts', async () => {
    git.update.mockResolvedValue({ state: 'conflict', reason: 'aborted', output: '' });
    await expect(start(make())).rejects.toThrow('team.workbench.night.errors.syncConflict');
    expect(git.update).toHaveBeenCalledWith(ROOT, true);
    expect(backend.start).not.toHaveBeenCalled();
  });

  it('refuses a team that still works in the chosen folder', async () => {
    git.describe.mockResolvedValue(null);
    await expect(start(make())).rejects.toThrow('team.workbench.night.errors.notIsolated');
  });

  it('starts a team made with its own workspace although AionCore calls it shared', async () => {
    backend.team.mockResolvedValue(team({ workspace_mode: 'shared' }));
    expect((await start(make())).status).toBe('running');
  });

  it('refuses a dirty worktree with its own reason', async () => {
    git.update.mockResolvedValue({ state: 'blocked', reason: 'dirtyWorktree', output: '' });
    await expect(start(make())).rejects.toThrow('team.workbench.night.errors.dirty');
  });

  it('reports no work when AionCore finds no confirmed requirement', async () => {
    backend.start.mockRejectedValue(new Error('no confirmed requirement is waiting for work'));
    await expect(start(make())).rejects.toThrow('team.workbench.night.errors.noWork');
    expect(keepAwake.hold).not.toHaveBeenCalled();
  });

  it('refuses an end in the past and a second night', async () => {
    const service = make();
    await expect(service.start({ team_id: 't1', until: NOW, until_label: 'x' })).rejects.toThrow('pastEnd');
    await start(service);
    await expect(start(service)).rejects.toThrow('team.workbench.night.errors.running');
  });
});

describe('looking at the team', () => {
  const doneR1 = () =>
    requirement({
      stage: 'done',
      handoffs: [{ task_id: 'a', status: 'passed', summary: 'Moved to 265 V', files_changed: ['src/alarm.c'] }],
    });

  it('commits a finished requirement once, with the files its members reported', async () => {
    const service = make();
    await start(service);
    backend.batches.mockResolvedValue(batches([doneR1()]));
    await service.look('t1');
    const record = await service.look('t1');
    expect(git.commit).toHaveBeenCalledTimes(1);
    expect(git.commit.mock.calls[0][1]).toEqual(['src/alarm.c']);
    expect(record?.requirements[0].commit?.sha).toBe('abc123def');
  });

  it('notes a finished requirement whose files did not change', async () => {
    const service = make();
    await start(service);
    backend.batches.mockResolvedValue(batches([doneR1()]));
    git.changed.mockResolvedValue([]);
    const record = await service.look('t1');
    expect(git.commit).not.toHaveBeenCalled();
    expect(record?.requirements[0].commit_error).toBe('noChanges');
  });

  it('holds a finished requirement whose file another unfinished requirement also changed', async () => {
    const service = make();
    await start(service);
    const r2 = requirement({
      id: 'r2',
      key: 'R2',
      stage: 'implementing',
      handoffs: [{ task_id: 'b', status: 'passed', summary: 'Display', files_changed: ['src/alarm.c'] }],
    });
    backend.batches.mockResolvedValue(batches([doneR1(), r2]));
    const record = await service.look('t1');
    expect(git.commit).not.toHaveBeenCalled();
    expect(record?.requirements[0].commit_error).toBe('sharedWithUnfinished');

    // Once R2 is done too, R1 is committed.
    backend.batches.mockResolvedValue(batches([doneR1(), { ...r2, stage: 'done' }]));
    expect((await service.look('t1'))?.requirements[0].commit?.sha).toBe('abc123def');
  });

  it('holds a file changed after the handoff that reported it, or gone', async () => {
    const service = make();
    await start(service);
    const reported = requirement({
      stage: 'done',
      handoffs: [
        { task_id: 'a', status: 'passed', summary: 'Moved', files_changed: ['src/alarm.c'], submitted_at: 5_000 },
      ],
    });
    backend.batches.mockResolvedValue(batches([reported]));
    modifiedAt.mockResolvedValue(6_000);
    expect((await service.look('t1'))?.requirements[0].commit_error).toBe('changedAfterReport');
    expect(modifiedAt).toHaveBeenCalledWith(path.join(ROOT, 'src/alarm.c'));
    modifiedAt.mockResolvedValue(null);
    expect((await service.look('t1'))?.requirements[0].commit_error).toBe('deleted');
    expect(git.commit).not.toHaveBeenCalled();

    modifiedAt.mockResolvedValue(4_000);
    expect((await service.look('t1'))?.requirements[0].commit?.sha).toBe('abc123def');
  });

  it('keeps a failed commit as the reason and tries again next time', async () => {
    const service = make();
    await start(service);
    backend.batches.mockResolvedValue(batches([doneR1()]));
    git.commit.mockRejectedValueOnce(new Error('pre-commit hook failed'));
    expect((await service.look('t1'))?.requirements[0].commit_error).toBe('pre-commit hook failed');
    expect((await service.look('t1'))?.requirements[0].commit?.sha).toBe('abc123def');
  });

  it('names the member of each saved question and keeps going when batches fail', async () => {
    const service = make();
    await start(service);
    backend.get.mockResolvedValue(
      duty({ blockers: [{ id: 'q1', kind: 'question', slot_id: 'dev', detail: 'Which?', count: 1, at: NOW }] })
    );
    backend.batches.mockRejectedValue(new Error('backend down'));
    const record = await service.look('t1');
    expect(record?.blockers[0].member).toBe('Dev');
    expect(record?.problems.at(-1)).toContain('backend down');
  });
});

describe('ending a night', () => {
  it('stops the members before AionCore stops refusing their commands', async () => {
    const service = make();
    await start(service);
    await service.end('t1', 'user');
    expect(calls).toEqual(['stop', 'end']);
  });

  it('keeps the report with the uncommitted files and lets the computer sleep', async () => {
    const service = make();
    await start(service);
    git.changed.mockResolvedValue(['src/left.c']);
    const record = await service.end('t1', 'user');
    expect(record).toMatchObject({ status: 'ended', ended_by: 'user', uncommitted: ['src/left.c'] });
    expect(keepAwake.release).toHaveBeenCalledWith(7);
    expect((await service.status('t1')).last?.id).toBe('night_1');
  });

  it('ends by itself at the end time', async () => {
    const service = make();
    await start(service);
    timers.find((timer) => timer.ms === UNTIL - NOW)?.fn();
    await vi.waitFor(async () => expect((await service.status('t1')).last?.ended_by).toBe('time'));
  });

  it('still ends when the team cannot be stopped', async () => {
    const service = make();
    await start(service);
    backend.stopSession.mockRejectedValue(new Error('no session'));
    const record = await service.end('t1', 'user');
    expect(record?.status).toBe('ended');
    expect(record?.problems.join()).toContain('no session');
  });
});

describe('answering in the morning', () => {
  const withQuestion = async () => {
    const service = make();
    await start(service);
    // The night's last blockers come back with its end.
    backend.end.mockResolvedValue(
      duty({
        ended_at: NOW,
        blockers: [
          {
            id: 'q1',
            kind: 'question',
            slot_id: 'dev',
            detail: 'Which threshold?',
            questions: [{ question: 'Which threshold should the alarm use?' }],
            count: 1,
            at: NOW,
          },
        ],
      })
    );
    const record = await service.end('t1', 'time');
    return { service, record: record! };
  };

  it('sends the question and the answer to the member who asked', async () => {
    const { service, record } = await withQuestion();
    const next = await service.answer('t1', record.id, 'q1', ' 265 V ');
    expect(backend.sendToMember).toHaveBeenCalledWith(
      't1',
      'dev',
      expect.stringContaining('Question: Which threshold should the alarm use?\nAnswer: 265 V')
    );
    expect(next.blockers[0]).toMatchObject({ answer: '265 V', answered_at: NOW });
  });

  it('refuses an empty answer and an unknown question', async () => {
    const { service, record } = await withQuestion();
    await expect(service.answer('t1', record.id, 'q1', '  ')).rejects.toThrow('emptyAnswer');
    await expect(service.answer('t1', record.id, 'nope', 'x')).rejects.toThrow('noQuestion');
    expect(backend.sendToMember).not.toHaveBeenCalled();
  });
});

describe('moving a team into its own worktree', () => {
  beforeEach(() => {
    backend.team.mockResolvedValue(team({ workspace: MAIN, workspace_mode: 'shared' }));
    // The chosen folder is the repository's main folder, not a team worktree.
    git.describe.mockResolvedValue(null);
  });

  it('leaves a team that already works in a team worktree where it is', async () => {
    git.describe.mockResolvedValue(info());
    expect(await make().moveToWorktree('t1')).toBe(MAIN);
    expect(git.create).not.toHaveBeenCalled();
  });

  it('links the knowledge folder, keeps it out of Git and moves the team', async () => {
    const workspace = await make().moveToWorktree('t1');
    expect(workspace).toBe(ROOT);
    expect(links.linkFolder).toHaveBeenCalledWith(path.join(MAIN, '.woody'), path.join(ROOT, '.woody'));
    expect(git.ignore).toHaveBeenCalledWith(ROOT, '.woody');
    expect(backend.moveWorkspace).toHaveBeenCalledWith('t1', ROOT, 'isolated');
  });

  it('undoes the link and the worktree when AionCore refuses the move', async () => {
    backend.moveWorkspace.mockRejectedValue(new Error('team is busy'));
    await expect(make().moveToWorktree('t1')).rejects.toThrow('team is busy');
    expect(links.unlinkFolder).toHaveBeenCalledWith(path.join(ROOT, '.woody'));
    expect(git.discard).toHaveBeenCalledWith(ROOT);
  });

  it('reports why Git could not make the worktree', async () => {
    git.create.mockResolvedValue({ state: 'blocked', reason: 'nameTaken', output: '' });
    await expect(make().moveToWorktree('t1')).rejects.toThrow('team.workbench.night.errors.nameTaken');
    expect(backend.moveWorkspace).not.toHaveBeenCalled();
  });
});

describe('readiness', () => {
  it('is ready for an isolated, clean team with confirmed work', async () => {
    const { ready } = await make().status('t1');
    expect(ready).toMatchObject({ isolated: true, branch: 'team/night', work: [{ key: 'R1' }] });
    expect(ready.problem).toBeUndefined();
  });

  it('names the first thing in the way', async () => {
    git.describe.mockResolvedValue(info({ dirty: true }));
    expect((await make().status('t1')).ready.problem).toBe('dirty');
    git.describe.mockResolvedValue(null);
    expect((await make().status('t1')).ready.problem).toBe('notIsolated');
  });
});

describe('after a restart', () => {
  it('ends a night whose end passed while Woody was closed', async () => {
    await start(make());
    const later = createNightDutyService({
      store: createNightDutyStore(path.join(dir, 'night-duty.json')),
      backend,
      git,
      keepAwake,
      ...links,
      newId: () => 'x',
      now: () => UNTIL + 1,
      setTimeout: () => 0,
      clearTimeout: () => undefined,
    });
    await later.resume();
    expect((await later.status('t1')).last?.ended_by).toBe('restart');
  });

  it('hands a running night to AionCore again', async () => {
    await start(make());
    backend.start.mockClear();
    await make().resume();
    expect(backend.start).toHaveBeenCalledWith('t1', expect.objectContaining({ until: UNTIL }));
    expect((await make().status('t1')).running?.status).toBe('running');
  });
});
