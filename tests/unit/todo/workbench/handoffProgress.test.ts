/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { ITeamBatchState, ITeamRequirementItem } from '@/common/types/team/orchestration';
import type { ITeamTaskItem, ITeamUserQuestion } from '@/common/types/team/teamTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { buildHandoffBoard, handoffProgress, handoffTargetUrl } from '@/renderer/pages/todo/workbench/handoffProgress';

const makeTodo = (handoff?: ITodoItem['handoff']): ITodoItem => ({
  id: 'todo_1',
  title: '日冻结补冻',
  status: 'pending',
  source: 'manual',
  handoff,
  created_at: 100,
  updated_at: 100,
});

const makeRequirement = (patch: Partial<ITeamRequirementItem>): ITeamRequirementItem => ({
  id: 'req_1',
  batch_id: 'batch_1',
  key: 'R3',
  title: '日冻结补冻',
  stage: 'planning',
  owner_slots: ['slot_1'],
  rework_cycles: 0,
  task_ids: [],
  created_at: 1000,
  updated_at: 1000,
  ...patch,
});

const makeTask = (patch: Partial<ITeamTaskItem>): ITeamTaskItem => ({
  id: 'task_1',
  team_id: 'team-1',
  subject: 'R3: 实现补冻逻辑',
  status: 'pending',
  blocked_by: [],
  blocks: [],
  created_at: 1100,
  updated_at: 1100,
  ...patch,
});

const makeQuestion = (patch: Partial<ITeamUserQuestion>): ITeamUserQuestion => ({
  id: 'q_1',
  team_id: 'team-1',
  slot_id: 'lead',
  conversation_id: 'conv_1',
  questions: [{ question: '需要补冻几天？', options: [{ label: '7 天' }] }],
  created_at: 1500,
  ...patch,
});

const makeBatch = (requirements: ITeamRequirementItem[], patch: Partial<ITeamBatchState> = {}): ITeamBatchState => ({
  id: 'batch_1',
  team_id: 'team-1',
  status: 'active',
  max_concurrent_workers: 2,
  requirements,
  created_at: 900,
  updated_at: 900,
  ...patch,
});

/** Progress of a todo on a board built from one active batch, like the team overview builds it. */
const progressOf = (
  todo: ITodoItem,
  data: { requirements: ITeamRequirementItem[]; tasks: ITeamTaskItem[]; questions: ITeamUserQuestion[] }
) =>
  handoffProgress(
    todo,
    buildHandoffBoard({ batches: [makeBatch(data.requirements)], tasks: data.tasks, questions: data.questions })
  );

describe('handoffProgress', () => {
  it('returns null when the todo was not handed to a team', () => {
    expect(progressOf(makeTodo(null), { requirements: [], tasks: [], questions: [] })).toBeNull();
    expect(progressOf(makeTodo(undefined), { requirements: [], tasks: [], questions: [] })).toBeNull();
  });

  it('returns waitingLead when unlinked and no pending question appeared after handoff.at', () => {
    const todo = makeTodo({ team_id: 'team-1', team_name: '北辰 A1', at: 2000 });
    const olderQuestion = makeQuestion({ id: 'q_old', created_at: 1999 });
    const sameTimeQuestion = makeQuestion({ id: 'q_same', created_at: 2000 });
    const otherTeamQuestion = makeQuestion({ id: 'q_other', team_id: 'team-2', created_at: 2500 });

    expect(
      progressOf(todo, {
        requirements: [],
        tasks: [],
        questions: [olderQuestion, sameTimeQuestion, otherTeamQuestion],
      })
    ).toEqual({ kind: 'waitingLead' });
  });

  it('counts pending questions created after handoff.at when unlinked', () => {
    const todo = makeTodo({ team_id: 'team-1', team_name: '北辰 A1', at: 2000 });
    const questions = [
      makeQuestion({ id: 'q_old', created_at: 1500 }),
      makeQuestion({ id: 'q_new1', created_at: 2100 }),
      makeQuestion({ id: 'q_new2', created_at: 2200 }),
    ];

    expect(progressOf(todo, { requirements: [], tasks: [], questions })).toEqual({ kind: 'question', count: 2 });
  });

  it('returns missing when the linked requirement key is not on the board', () => {
    const todo = makeTodo({ team_id: 'team-1', team_name: '北辰 A1', at: 1000, requirement_key: 'r9' });
    const requirements = [makeRequirement({ key: 'R3' })];

    expect(progressOf(todo, { requirements, tasks: [], questions: [] })).toEqual({ kind: 'missing', key: 'R9' });
  });

  it('reports confirm when linked requirement is not yet confirmed', () => {
    const todo = makeTodo({ team_id: 'team-1', team_name: '北辰 A1', at: 1000, requirement_key: 'r3' });
    const reqNoTasks = makeRequirement({ key: 'R3', title: '补冻策略', stage: 'planning', task_ids: [] });

    expect(progressOf(todo, { requirements: [reqNoTasks], tasks: [], questions: [] })).toEqual({
      kind: 'requirement',
      key: 'R3',
      title: '补冻策略',
      stage: 'confirm',
      done: 0,
      total: 0,
    });

    const reqWithEvalAndConfirmQuestion = makeRequirement({
      key: 'R3',
      title: '补冻策略',
      stage: 'planning',
      task_ids: ['t_eval'],
    });
    const evalTask = makeTask({ id: 't_eval', kind: 'evaluate', status: 'completed' });
    const confirmQuestion = makeQuestion({
      confirm_requirements: ['R3'],
      questions: [{ question: 'R3：掉电补冻 7 天，这样理解对吗？', options: [{ label: '确认' }] }],
    });

    expect(
      progressOf(todo, {
        requirements: [reqWithEvalAndConfirmQuestion],
        tasks: [evalTask],
        questions: [confirmQuestion],
      })
    ).toEqual({
      kind: 'requirement',
      key: 'R3',
      title: '补冻策略',
      stage: 'confirm',
      done: 0,
      total: 0,
    });
  });

  it('reports implement stage and counts only non-evaluate, non-deleted tasks', () => {
    const todo = makeTodo({ team_id: 'team-1', team_name: '北辰 A1', at: 1000, requirement_key: 'R3' });
    const requirement = makeRequirement({
      key: 'R3',
      title: '补冻修复',
      stage: 'implementing',
      confirmed_at: 1200,
      task_ids: ['t_eval', 't_done', 't_wip', 't_deleted'],
    });
    const tasks = [
      makeTask({ id: 't_eval', kind: 'evaluate', status: 'completed' }),
      makeTask({ id: 't_done', status: 'completed' }),
      makeTask({ id: 't_wip', status: 'in_progress' }),
      makeTask({ id: 't_deleted', status: 'deleted' }),
      makeTask({ id: 't_unrelated', subject: '[R4] 其他需求', status: 'completed' }),
    ];

    expect(progressOf(todo, { requirements: [requirement], tasks, questions: [] })).toEqual({
      kind: 'requirement',
      key: 'R3',
      title: '补冻修复',
      stage: 'implement',
      done: 1,
      total: 2,
    });
  });

  it('reports accept when done but not accepted, and done once accepted', () => {
    const todo = makeTodo({ team_id: 'team-1', team_name: '北辰 A1', at: 1000, requirement_key: 'R3' });
    const tasks = [makeTask({ id: 't_1', status: 'completed' }), makeTask({ id: 't_2', status: 'completed' })];
    const finished = makeRequirement({
      key: 'R3',
      title: '补冻修复',
      stage: 'done',
      confirmed_at: 1200,
      task_ids: ['t_1', 't_2'],
    });

    expect(progressOf(todo, { requirements: [finished], tasks, questions: [] })).toEqual({
      kind: 'requirement',
      key: 'R3',
      title: '补冻修复',
      stage: 'accept',
      done: 2,
      total: 2,
    });

    const accepted = { ...finished, accepted_at: 3000 };
    expect(progressOf(todo, { requirements: [accepted], tasks, questions: [] })).toEqual({
      kind: 'requirement',
      key: 'R3',
      title: '补冻修复',
      stage: 'done',
      done: 2,
      total: 2,
    });
  });

  it('counts a task tagged with the key in its subject, like the board does', () => {
    const todo = makeTodo({ team_id: 'team-1', team_name: '北辰 A1', at: 1000, requirement_key: 'R3' });
    const requirement = makeRequirement({ stage: 'implementing', confirmed_at: 1200, task_ids: ['t_1'] });
    const tasks = [
      makeTask({ id: 't_1', status: 'completed' }),
      makeTask({ id: 't_tagged', subject: '[R3] 补上掉电保存', status: 'in_progress' }),
    ];

    expect(progressOf(todo, { requirements: [requirement], tasks, questions: [] })).toMatchObject({
      kind: 'requirement',
      stage: 'implement',
      done: 1,
      total: 2,
    });
  });

  it('ignores requirements of cancelled batches', () => {
    const todo = makeTodo({ team_id: 'team-1', team_name: '北辰 A1', at: 1000, requirement_key: 'R3' });
    const board = buildHandoffBoard({
      batches: [makeBatch([makeRequirement({ confirmed_at: 1200 })], { status: 'cancelled' })],
      tasks: [],
      questions: [],
    });

    expect(handoffProgress(todo, board)).toEqual({ kind: 'missing', key: 'R3' });
  });

  it('builds navigation URLs with requirement query only for live requirements', () => {
    expect(
      handoffTargetUrl('team-1', { kind: 'requirement', key: 'R3', title: 'X', stage: 'implement', done: 1, total: 2 })
    ).toBe('/team/team-1?tab=team&requirement=R3');
    expect(handoffTargetUrl('team-1', { kind: 'waitingLead' })).toBe('/team/team-1?tab=team');
    expect(handoffTargetUrl('team-1', { kind: 'question', count: 1 })).toBe('/team/team-1?tab=team');
    expect(handoffTargetUrl('team-1', { kind: 'missing', key: 'R3' })).toBe('/team/team-1?tab=team');
    expect(handoffTargetUrl('team-1')).toBe('/team/team-1?tab=team');
  });
});
