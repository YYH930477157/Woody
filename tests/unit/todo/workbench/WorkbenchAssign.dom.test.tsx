/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import type { WorkbenchSettings } from '@/common/types/todo/workbench';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  update: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    workbench: { get: { invoke: mocks.get }, save: { invoke: mocks.save } },
    todo: { update: { invoke: mocks.update } },
  },
}));

vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  return { ...actual, Message: { ...actual.Message, success: mocks.success, error: mocks.error } };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
  }),
}));

import { toWorkbench } from '@/renderer/pages/todo/workbench/useWorkbenches';
import WorkbenchAssign from '@/renderer/pages/todo/workbench/WorkbenchAssign';

const team = (id: string, name: string) => ({ id, name, workspace: '', assistants: [] }) as unknown as TTeam;
const settings = (team_id: string, extra: Partial<WorkbenchSettings> = {}): WorkbenchSettings => ({
  team_id,
  aliases: [],
  plane_projects: [],
  requirements_dir: null,
  updated_at: 1,
  ...extra,
});
const workbenches = [toWorkbench(team('t1', '北辰 A1'), []), toWorkbench(team('t2', '天枢平台'), [])];

const base = { status: 'pending' as const, created_at: 1, updated_at: 1 };
const planeTodo: ITodoItem = {
  ...base,
  id: 'p1',
  title: '显示屏偶发花屏',
  project: '北辰电表',
  source: 'plane',
  plane_ref: {
    connection_id: 'c1',
    issue_id: 'i1',
    project_id: 'p-bc',
    identifier: 'BCDB-12',
    url: 'https://plane.example/x',
    state_id: 's',
    state_name: 'Todo',
    state_group: 'unstarted',
    kind: 'defect',
    priority: 'none',
  },
};
const emailTodo: ITodoItem = { ...base, id: 'e1', title: '回复样机反馈', project: 'BC-A1 样机', source: 'email' };
const bareTodo: ITodoItem = { ...base, id: 'm1', title: '整理会议纪要', source: 'manual' };

async function pick(name: string) {
  fireEvent.click(screen.getByTestId('todo-assign-select'));
  const option = await waitFor(() => {
    const found = [...document.querySelectorAll('.arco-select-option')].find((item) => item.textContent === name);
    if (!found) throw new Error(`option ${name} not found`);
    return found;
  });
  fireEvent.click(option);
  fireEvent.click(screen.getByTestId('todo-assign-btn'));
}

beforeEach(() => {
  mocks.get.mockImplementation(async ({ team_id }: { team_id: string }) => settings(team_id));
  mocks.save.mockImplementation(async (input: WorkbenchSettings) => settings(input.team_id, input));
  mocks.update.mockImplementation(async (input: Partial<ITodoItem>) => ({ ...bareTodo, ...input }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('putting a todo no workbench claims on one', () => {
  it('binds the Plane project of a work item, so its other work items follow', async () => {
    const onAssigned = vi.fn();
    render(<WorkbenchAssign item={planeTodo} workbenches={workbenches} onAssigned={onAssigned} />);
    expect(screen.getByTestId('todo-assign-hint').textContent).toContain('todo.workbench.assignHint.plane');

    await pick('北辰 A1');

    await waitFor(() => expect(onAssigned).toHaveBeenCalledTimes(1));
    expect(mocks.save).toHaveBeenCalledWith({
      team_id: 't1',
      plane_projects: [{ connection_id: 'c1', project_id: 'p-bc', name: '北辰电表', identifier: 'BCDB' }],
      name: '北辰 A1',
    });
    expect(mocks.success).toHaveBeenCalledWith('todo.workbench.assigned {"name":"北辰 A1"}');
  });

  it('adds the project name of an email todo to the workbench names', async () => {
    mocks.get.mockResolvedValue(settings('t2', { aliases: ['TS'] }));
    render(<WorkbenchAssign item={emailTodo} workbenches={workbenches} onAssigned={vi.fn()} />);
    expect(screen.getByTestId('todo-assign-hint').textContent).toContain('todo.workbench.assignHint.alias');

    await pick('天枢平台');

    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({ team_id: 't2', aliases: ['TS', 'BC-A1 样机'], name: '天枢平台' })
    );
  });

  it('gives a todo without a project the workbench name and leaves the settings alone', async () => {
    const onAssigned = vi.fn();
    render(<WorkbenchAssign item={bareTodo} workbenches={workbenches} onAssigned={onAssigned} />);

    await pick('北辰 A1');

    await waitFor(() => expect(onAssigned).toHaveBeenCalled());
    expect(mocks.update).toHaveBeenCalledWith({ id: 'm1', project: '北辰 A1' });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('says the workbench is full instead of dropping the new name', async () => {
    mocks.get.mockResolvedValue(settings('t1', { aliases: Array.from({ length: 20 }, (_, index) => `A${index}`) }));
    const onAssigned = vi.fn();
    render(<WorkbenchAssign item={emailTodo} workbenches={workbenches} onAssigned={onAssigned} />);

    await pick('北辰 A1');

    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('todo.workbench.aliasesFull'));
    expect(mocks.save).not.toHaveBeenCalled();
    expect(onAssigned).not.toHaveBeenCalled();
  });

  it('says so when another workbench took the Plane project meanwhile', async () => {
    mocks.save.mockRejectedValue(new Error('workbench.planeProjectTaken'));
    const onAssigned = vi.fn();
    render(<WorkbenchAssign item={planeTodo} workbenches={workbenches} onAssigned={onAssigned} />);

    await pick('天枢平台');

    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('todo.workbench.planeTaken'));
    expect(onAssigned).not.toHaveBeenCalled();
  });

  it('shows nothing when there is no workbench to choose', () => {
    const { container } = render(<WorkbenchAssign item={emailTodo} workbenches={[]} onAssigned={vi.fn()} />);
    expect(container.innerHTML).toBe('');
  });
});
