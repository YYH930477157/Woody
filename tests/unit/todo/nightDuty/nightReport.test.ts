/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ITeamBatchState, ITeamRequirementItem } from '@/common/types/team/orchestration';
import type { NightBlocker } from '@/common/types/todo/nightDuty';
import {
  nightCommitMessage,
  nightWorkPreview,
  outcomeOf,
  requirementFiles,
  requirementsOf,
  toNightRequirement,
} from '@process/services/todo/nightDuty/nightReport';

const ROOT = path.resolve('/repo-team');

const requirement = (patch: Partial<ITeamRequirementItem> = {}): ITeamRequirementItem => ({
  id: 'req-1',
  batch_id: 'b1',
  key: 'R1',
  title: 'Raise the voltage alarm threshold',
  stage: 'implementing',
  owner_slots: ['dev'],
  rework_cycles: 0,
  task_ids: [],
  confirmed_at: 1,
  created_at: 1,
  updated_at: 1,
  ...patch,
});

const batch = (requirements: ITeamRequirementItem[], updated_at = 1): ITeamBatchState => ({
  id: `b${updated_at}`,
  team_id: 't1',
  status: 'active',
  max_concurrent_workers: 2,
  requirements,
  created_at: 1,
  updated_at,
});

const question = (patch: Partial<NightBlocker> = {}): NightBlocker => ({
  id: 'q1',
  kind: 'question',
  slot_id: 'dev',
  detail: 'Which threshold?',
  reason: '',
  count: 1,
  at: 1,
  ...patch,
});

describe('requirementsOf', () => {
  it('keeps the newest copy of a key across batches, in key order', () => {
    const items = requirementsOf([
      batch([requirement({ key: 'R10', updated_at: 1 }), requirement({ key: 'R2', title: 'old', updated_at: 1 })]),
      batch([requirement({ key: 'R2', title: 'new', updated_at: 5 })], 2),
    ]);
    expect(items.map((item) => `${item.key}:${item.title}`)).toEqual(['R2:new', `R10:${requirement().title}`]);
  });
});

describe('nightWorkPreview', () => {
  it('lists confirmed requirements that are neither accepted nor done', () => {
    const work = nightWorkPreview([
      batch([
        requirement({ key: 'R1' }),
        requirement({ key: 'R2', confirmed_at: null }),
        requirement({ key: 'R3', accepted_at: 5 }),
        requirement({ key: 'R4', stage: 'done' }),
        requirement({ key: 'R5', stage: 'done', reopened_at: 9 }),
      ]),
    ]);
    expect(work.map((item) => item.key)).toEqual(['R1', 'R5']);
  });

  it('is empty for a team without batches', () => {
    expect(nightWorkPreview([])).toEqual([]);
  });
});

const handoff = (files_changed: string[]) => ({
  task_id: 't',
  status: 'passed' as const,
  summary: 's',
  files_changed,
});

describe('requirementFiles', () => {
  it('makes reported files relative to the worktree and drops line numbers', () => {
    const item = requirement({
      handoffs: [handoff(['src/alarm.c:42', path.join(ROOT, 'src', 'alarm.h')]), handoff(['src/alarm.c'])],
    });
    expect(requirementFiles(item, ROOT, ROOT)).toEqual(['src/alarm.c', 'src/alarm.h']);
  });

  it('leaves out files outside the worktree and the knowledge folder', () => {
    const item = requirement({
      handoffs: [handoff(['../other/x.c', path.resolve('/elsewhere/y.c'), '.woody/cards/alarm.md', '.woody', ' '])],
    });
    expect(requirementFiles(item, ROOT, ROOT)).toEqual([]);
  });

  it('reads paths relative to a team workspace below the worktree root', () => {
    const item = requirement({ handoffs: [handoff(['alarm.c'])] });
    expect(requirementFiles(item, path.join(ROOT, 'src'), ROOT)).toEqual(['src/alarm.c']);
  });
});

describe('nightCommitMessage', () => {
  it('fills the commit template from what the members reported', () => {
    const message = nightCommitMessage(
      requirement({
        handoffs: [
          { task_id: 'a', status: 'blocked', summary: 'first try', files_changed: [] },
          {
            task_id: 'b',
            status: 'passed',
            summary: 'Threshold moved to 265 V',
            files_changed: ['src/alarm.c'],
            concerns: ['No precedent for the hysteresis'],
          },
        ],
      }),
      ['src/alarm.c']
    );
    expect(message).toContain('【REQ[x]】Raise the voltage alarm threshold');
    expect(message).toContain('Threshold moved to 265 V');
    expect(message).toContain('No precedent for the hysteresis');
  });

  it('leaves the test steps for the user and never claims a build passed', () => {
    const message = nightCommitMessage(requirement(), ['src/alarm.c']);
    expect(message).not.toContain('编译通过');
    expect(message).toContain('待评估');
  });
});

describe('outcomeOf', () => {
  it('is blocked while an owner of the requirement waits for an answer', () => {
    expect(outcomeOf(requirement(), [question()])).toBe('blocked');
  });

  it('is unfinished once the question was answered', () => {
    expect(outcomeOf(requirement(), [question({ answered_at: 5, answer: 'yes' })])).toBe('unfinished');
  });

  it('follows the engine for done and blocked requirements', () => {
    expect(outcomeOf(requirement({ stage: 'done' }), [question()])).toBe('done');
    expect(outcomeOf(requirement({ stage: 'blocked' }), [])).toBe('blocked');
  });
});

describe('toNightRequirement', () => {
  it('keeps a commit made earlier in the night', () => {
    const previous = toNightRequirement(requirement(), [], []);
    previous.commit = { sha: 'abc', subject: 's', files: ['a'] };
    expect(toNightRequirement(requirement({ stage: 'done' }), ['a'], [], previous).commit?.sha).toBe('abc');
  });

  it('reports the last verdict of the members', () => {
    const line = toNightRequirement(
      requirement({
        handoffs: [
          { task_id: 'a', status: 'passed', summary: 'done', files_changed: [] },
          { task_id: 'b', status: 'changes_requested', summary: 'redo', files_changed: [] },
        ],
      }),
      [],
      []
    );
    expect(line.verdict).toBe('changes_requested');
  });
});
