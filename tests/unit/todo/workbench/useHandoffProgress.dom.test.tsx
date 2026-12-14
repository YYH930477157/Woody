/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ITeamBatchState } from '@/common/types/team/orchestration';
import type { ITeamQuestionChangedEvent, ITeamTaskChangedEvent, ITeamTaskItem } from '@/common/types/team/teamTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';

type Listener<T> = (payload: T) => void;

const mocks = vi.hoisted(() => {
  const batchListeners = new Set<Listener<ITeamBatchState>>();
  const taskListeners = new Set<Listener<ITeamTaskChangedEvent>>();
  const questionListeners = new Set<Listener<ITeamQuestionChangedEvent>>();
  const reconnectedListeners = new Set<Listener<{ timestamp: number }>>();
  return {
    listBatches: vi.fn(),
    listQuestions: vi.fn(),
    listTasks: vi.fn(),
    batchListeners,
    taskListeners,
    questionListeners,
    reconnectedListeners,
    onBatchChanged: vi.fn((fn: Listener<ITeamBatchState>) => {
      batchListeners.add(fn);
      return () => batchListeners.delete(fn);
    }),
    onTaskChanged: vi.fn((fn: Listener<ITeamTaskChangedEvent>) => {
      taskListeners.add(fn);
      return () => taskListeners.delete(fn);
    }),
    onQuestionChanged: vi.fn((fn: Listener<ITeamQuestionChangedEvent>) => {
      questionListeners.add(fn);
      return () => questionListeners.delete(fn);
    }),
    onReconnected: vi.fn((fn: Listener<{ timestamp: number }>) => {
      reconnectedListeners.add(fn);
      return () => reconnectedListeners.delete(fn);
    }),
  };
});

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      listBatches: { invoke: mocks.listBatches },
      listQuestions: { invoke: mocks.listQuestions },
      listTasks: { invoke: mocks.listTasks },
      batchChanged: { on: mocks.onBatchChanged },
      taskChanged: { on: mocks.onTaskChanged },
      questionChanged: { on: mocks.onQuestionChanged },
    },
    realtime: {
      reconnected: { on: mocks.onReconnected },
    },
  },
}));

import { useHandoffProgress } from '@/renderer/pages/todo/workbench/useHandoffProgress';

const makeTodo = (id: string, patch: Partial<ITodoItem>): ITodoItem => ({
  id,
  title: `Todo ${id}`,
  status: 'pending',
  source: 'manual',
  created_at: 100,
  updated_at: 100,
  ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.batchListeners.clear();
  mocks.taskListeners.clear();
  mocks.questionListeners.clear();
  mocks.reconnectedListeners.clear();
});

afterEach(cleanup);

describe('useHandoffProgress', () => {
  it('loads batches, questions and linked tasks, skipping cancelled batches and done todos', async () => {
    const todos: ITodoItem[] = [
      makeTodo('t1', { handoff: { team_id: 'team-1', team_name: 'A', at: 1000, requirement_key: 'R3' } }),
      makeTodo('t_done', { status: 'done', handoff: { team_id: 'team-done', team_name: 'Done', at: 1000 } }),
    ];

    const activeBatch: ITeamBatchState = {
      id: 'b1',
      team_id: 'team-1',
      status: 'active',
      max_concurrent_workers: 2,
      created_at: 1000,
      updated_at: 2000,
      requirements: [
        {
          id: 'r3',
          batch_id: 'b1',
          key: 'R3',
          title: '冻结修复',
          stage: 'implementing',
          owner_slots: ['s1'],
          rework_cycles: 0,
          task_ids: ['task-1', 'task-2'],
          confirmed_at: 1500,
          created_at: 1000,
          updated_at: 2000,
        },
      ],
    };
    const cancelledBatch: ITeamBatchState = {
      ...activeBatch,
      id: 'b_cancelled',
      status: 'cancelled',
      updated_at: 9999,
      requirements: [{ ...activeBatch.requirements[0], id: 'r3_old', title: '已取消', updated_at: 9999 }],
    };
    const tasks: ITeamTaskItem[] = [
      {
        id: 'task-1',
        team_id: 'team-1',
        subject: 'R3: step 1',
        status: 'completed',
        blocked_by: [],
        blocks: [],
        created_at: 1600,
        updated_at: 1700,
      },
      {
        id: 'task-2',
        team_id: 'team-1',
        subject: 'R3: step 2',
        status: 'in_progress',
        blocked_by: [],
        blocks: [],
        created_at: 1600,
        updated_at: 1800,
      },
    ];

    mocks.listBatches.mockResolvedValue([cancelledBatch, activeBatch]);
    mocks.listQuestions.mockResolvedValue([]);
    mocks.listTasks.mockResolvedValue(tasks);

    const { result, unmount } = renderHook(() => useHandoffProgress(todos));

    await waitFor(() => {
      expect(result.current.get('t1')).toEqual({
        kind: 'requirement',
        key: 'R3',
        title: '冻结修复',
        stage: 'implement',
        done: 1,
        total: 2,
      });
    });
    expect(result.current.has('t_done')).toBe(false);
    expect(mocks.listBatches).toHaveBeenCalledTimes(1);
    expect(mocks.listBatches).toHaveBeenCalledWith({ team_id: 'team-1' });
    expect(mocks.listTasks).toHaveBeenCalledWith({ team_id: 'team-1' });

    // Refreshes once when a burst of taskChanged events fires for team-1.
    mocks.listTasks.mockResolvedValue(tasks.map((task) => ({ ...task, status: 'completed' })));
    act(() => {
      for (let i = 0; i < 3; i += 1) {
        mocks.taskListeners.forEach((listener) => listener({ team_id: 'team-1', change: 'updated' }));
      }
    });
    await waitFor(() => {
      expect(result.current.get('t1')).toMatchObject({ kind: 'requirement', done: 2, total: 2 });
    });
    expect(mocks.listTasks).toHaveBeenCalledTimes(2);

    unmount();
    expect(mocks.batchListeners.size).toBe(0);
    expect(mocks.taskListeners.size).toBe(0);
    expect(mocks.questionListeners.size).toBe(0);
  });

  it('falls back to waitingLead for a failing team without breaking other teams', async () => {
    const todos: ITodoItem[] = [
      makeTodo('t_fail', { handoff: { team_id: 'team-fail', team_name: 'Bad', at: 1000, requirement_key: 'R1' } }),
      makeTodo('t_ok', { handoff: { team_id: 'team-ok', team_name: 'Good', at: 1000 } }),
    ];

    mocks.listBatches.mockImplementation(({ team_id }: { team_id: string }) =>
      team_id === 'team-fail' ? Promise.reject(new Error('network error')) : Promise.resolve([])
    );
    mocks.listQuestions.mockImplementation(({ team_id }: { team_id: string }) =>
      team_id === 'team-ok'
        ? Promise.resolve([
            {
              id: 'q1',
              team_id: 'team-ok',
              slot_id: 'lead',
              conversation_id: 'c1',
              questions: [{ question: 'Confirm?', options: [{ label: 'Yes' }] }],
              created_at: 2000,
            },
          ])
        : Promise.resolve([])
    );

    const { result } = renderHook(() => useHandoffProgress(todos));

    await waitFor(() => {
      expect(result.current.get('t_fail')).toEqual({ kind: 'waitingLead' });
      expect(result.current.get('t_ok')).toEqual({ kind: 'question', count: 1 });
    });
  });
});
