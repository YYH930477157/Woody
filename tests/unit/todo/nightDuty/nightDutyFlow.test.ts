/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** A night on a real repository: the move into a worktree, the base update, the commits and the leftovers. */

import { execFile } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { ITeamBatchState } from '@/common/types/team/orchestration';
import { createRepositoryCoordinator } from '@/process/services/sourceControl/workbench/coordinator';
import { createGitExecutor } from '@/process/services/sourceControl/workbench/executor';
import { createTeamWorktreeService } from '@/process/services/sourceControl/workbench/operations/teamWorktree';
import {
  createNightDutyGit,
  linkFolder,
  parseStatusPaths,
  unlinkFolder,
} from '@process/services/todo/nightDuty/nightDutyGit';
import { createNightDutyService, type NightDutyBackend } from '@process/services/todo/nightDuty/nightDutyService';
import { createNightDutyStore } from '@process/services/todo/nightDuty/nightDutyStore';

const execFileAsync = promisify(execFile);
const run = async (cwd: string, args: string[]): Promise<string> =>
  (await execFileAsync('git', args, { cwd, encoding: 'utf8' })).stdout.trim();

const NOW = Date.now();
let parent: string;
let repo: string;
let current: TTeam;
let batches: ITeamBatchState[];
let backend: NightDutyBackend;

const literal = createGitExecutor('git');
const operations = createGitExecutor('git', false);
const coordinator = createRepositoryCoordinator(undefined, literal);
const git = createNightDutyGit({
  git: literal,
  run: coordinator.run,
  teamWorktree: createTeamWorktreeService({ git: operations, run: coordinator.run }),
});

const service = () =>
  createNightDutyService({
    store: createNightDutyStore(path.join(parent, 'night-duty.json')),
    backend,
    git,
    keepAwake: { hold: () => 1, release: () => undefined },
    linkFolder,
    unlinkFolder,
    exists: async (target) => existsSync(target),
    newId: () => 'night_flow',
    setTimeout: () => 0,
    clearTimeout: () => undefined,
  });

beforeEach(async () => {
  parent = await realpath(await mkdtemp(path.join(tmpdir(), 'woody-night-flow-')));
  repo = path.join(parent, 'meter');
  await mkdir(path.join(repo, 'src'), { recursive: true });
  await run(repo, ['init', '-q', '-b', 'main']);
  await run(repo, ['config', 'user.name', 'Woody Test']);
  await run(repo, ['config', 'user.email', 'test@example.invalid']);
  await run(repo, ['config', 'core.autocrlf', 'false']);
  await writeFile(path.join(repo, 'src', 'alarm.c'), 'int threshold = 250;\n');
  await writeFile(path.join(repo, 'src', 'uart.c'), 'int baud = 9600;\n');
  await run(repo, ['add', '.']);
  await run(repo, ['commit', '-q', '-m', 'base']);
  // The knowledge folder of an expert team, kept out of Git by nobody yet.
  await mkdir(path.join(repo, '.woody', 'cards'), { recursive: true });
  await writeFile(path.join(repo, '.woody', 'cards', 'alarm.md'), '# alarm\n');

  current = {
    id: 't1',
    name: 'Meter Night',
    workspace: repo,
    workspace_mode: 'shared',
    assistants: [{ slot_id: 'dev', role: 'teammate', assistant_name: 'Dev' }],
  } as unknown as TTeam;
  batches = [];
  backend = {
    team: async () => current,
    start: vi.fn(async (_id, body) => ({
      team_id: 't1',
      started_at: NOW,
      until: body.until,
      until_label: body.until_label,
      requirements: ['R1', 'R2'],
      blockers: [],
    })),
    end: async () => null,
    get: async () => null,
    batches: async () => batches,
    stopSession: async () => undefined,
    sendToMember: async () => undefined,
    moveWorkspace: async (_id, workspace, workspace_mode) => {
      current = { ...current, workspace, workspace_mode };
    },
  };
});

afterEach(async () => {
  await rm(parent, { recursive: true, force: true });
});

describe('a night on a real repository', { timeout: 60_000 }, () => {
  it('moves the team into a clean worktree that still sees the knowledge folder', async () => {
    const workspace = await service().moveToWorktree('t1');
    expect(current.workspace_mode).toBe('isolated');
    expect(lstatSync(path.join(workspace, '.woody')).isSymbolicLink()).toBe(true);
    expect(await readFile(path.join(workspace, '.woody', 'cards', 'alarm.md'), 'utf8')).toBe('# alarm\n');
    expect(await run(workspace, ['status', '--porcelain'])).toBe('');
  });

  it('makes the knowledge folder in the chosen folder when the team has none yet', async () => {
    await rm(path.join(repo, '.woody'), { recursive: true, force: true });
    const workspace = await service().moveToWorktree('t1');
    await writeFile(path.join(workspace, '.woody', 'card.md'), '# card\n');
    expect(await readFile(path.join(repo, '.woody', 'card.md'), 'utf8')).toBe('# card\n');
    expect(await run(workspace, ['status', '--porcelain'])).toBe('');
  });

  it('brings new base commits in, commits a finished requirement and leaves the rest for the morning', async () => {
    const night = service();
    const workspace = await night.moveToWorktree('t1');
    await writeFile(path.join(repo, 'src', 'uart.c'), 'int baud = 115200;\n');
    await run(repo, ['commit', '-q', '-am', 'uart by day']);

    const record = await night.start({ team_id: 't1', until: NOW + 3600_000, until_label: '07:30' });
    expect(backend.start).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ writable_roots: [path.join(repo, '.woody')] })
    );
    expect(await readFile(path.join(workspace, 'src', 'uart.c'), 'utf8')).toContain('115200');

    // The team finishes R1 and leaves a scratch file behind.
    await writeFile(path.join(workspace, 'src', 'alarm.c'), 'int threshold = 265;\n');
    await writeFile(path.join(workspace, 'src', 'alarm_test.c'), 'void test(void) {}\n');
    await writeFile(path.join(workspace, 'scratch.txt'), 'notes\n');
    batches = [
      {
        id: 'b',
        team_id: 't1',
        status: 'active',
        max_concurrent_workers: 2,
        created_at: 1,
        updated_at: 1,
        requirements: [
          {
            id: 'r1',
            batch_id: 'b',
            key: 'R1',
            title: 'Alarm at 265 V',
            stage: 'done',
            owner_slots: ['dev'],
            rework_cycles: 0,
            task_ids: [],
            confirmed_at: 1,
            created_at: 1,
            updated_at: 2,
            handoffs: [
              {
                task_id: 'a',
                status: 'passed',
                summary: 'Threshold raised to 265 V with a unit test',
                files_changed: ['src/alarm.c', path.join(workspace, 'src', 'alarm_test.c'), '.woody/cards/alarm.md'],
              },
            ],
          },
        ],
      },
    ];

    const looked = await night.look('t1');
    const commit = looked?.requirements.find((item) => item.key === 'R1')?.commit;
    expect(commit?.files).toEqual(['src/alarm.c', 'src/alarm_test.c']);
    expect(await run(workspace, ['show', '--name-only', '--format=', 'HEAD'])).toBe('src/alarm.c\nsrc/alarm_test.c');
    expect(await run(workspace, ['log', '-1', '--format=%B'])).toContain('【REQ[x]】Alarm at 265 V');

    const ended = await night.end('t1', 'time');
    expect(ended?.uncommitted).toEqual(['scratch.txt']);
    expect(ended?.requirements.map((item) => item.key)).toEqual(['R1', 'R2']);
    expect(record.branch).toBe(await run(workspace, ['branch', '--show-current']));
    expect(await run(repo, ['branch', '--show-current'])).toBe('main');
  });

  it('refuses to start while the base update conflicts and leaves the worktree as it was', async () => {
    const night = service();
    const workspace = await night.moveToWorktree('t1');
    await writeFile(path.join(workspace, 'src', 'alarm.c'), 'int threshold = 270;\n');
    await run(workspace, ['commit', '-q', '-am', 'team change']);
    await writeFile(path.join(repo, 'src', 'alarm.c'), 'int threshold = 240;\n');
    await run(repo, ['commit', '-q', '-am', 'day change']);

    await expect(night.start({ team_id: 't1', until: NOW + 3600_000, until_label: '07:30' })).rejects.toThrow(
      'syncConflict'
    );
    expect(await run(workspace, ['status', '--porcelain'])).toBe('');
    expect(backend.start).not.toHaveBeenCalled();
  });
});

describe('parseStatusPaths', () => {
  it('keeps both sides of a staged rename and skips a copy source', () => {
    expect(parseStatusPaths('R  new.c\0old.c\0 M a.c\0?? b c.txt\0C  copy.c\0orig.c\0')).toEqual([
      'new.c',
      'old.c',
      'a.c',
      'b c.txt',
      'copy.c',
    ]);
  });

  it('reads nothing from empty output', () => {
    expect(parseStatusPaths('')).toEqual([]);
  });
});

describe('ignore', () => {
  it('adds the name to the shared exclude file once', async () => {
    await git.ignore(repo, '.woody');
    await git.ignore(repo, '.woody');
    const exclude = await readFile(path.join(repo, '.git', 'info', 'exclude'), 'utf8');
    expect(exclude.split('\n').filter((line) => line === '.woody')).toHaveLength(1);
  });
});
