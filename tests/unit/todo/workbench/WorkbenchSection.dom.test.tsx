/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
    i18n: { language: 'zh-CN' },
  }),
}));

import WorkbenchSection from '@/renderer/pages/todo/workbench/WorkbenchSection';

const workbench = {
  team: { id: 'team-1', name: '北辰 A1', workspace: 'D:/work', assistants: [] } as unknown as TTeam,
  settings: { team_id: 'team-1', aliases: [], requirements_dir: null, updated_at: 0 },
  names: ['北辰 A1'],
};
const item: ITodoItem = {
  id: 'todo_1',
  title: '日冻结补冻',
  project: '北辰A1',
  status: 'pending',
  source: 'manual',
  created_at: 1,
  updated_at: 1,
};

afterEach(cleanup);

describe('the workbench part of a todo', () => {
  it('shows nothing for a todo of no workbench', () => {
    const { container } = render(<WorkbenchSection item={item} workbench={null} pending={false} onHandOff={vi.fn()} />);
    expect(container.innerHTML).toBe('');
  });

  it('hands an open todo to the team and opens the workbench', () => {
    const onHandOff = vi.fn();
    const onOpen = vi.fn();
    render(
      <WorkbenchSection item={item} workbench={workbench} pending={false} onHandOff={onHandOff} onOpen={onOpen} />
    );
    expect(screen.getByTestId('todo-workbench-section').textContent).toContain('北辰 A1');
    expect(screen.queryByTestId('todo-handoff-status')).toBeNull();
    fireEvent.click(screen.getByTestId('todo-handoff-btn'));
    expect(onHandOff).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('todo-open-workbench'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('asks before sending a handed todo again, and offers nothing for a done one', async () => {
    const onHandOff = vi.fn();
    const handed = { ...item, handoff: { team_id: 'team-1', team_name: '北辰 A1', at: Date.now() } };
    const { rerender } = render(
      <WorkbenchSection item={handed} workbench={workbench} pending={false} onHandOff={onHandOff} />
    );
    expect(screen.getByTestId('todo-handoff-status').textContent).toContain('todo.workbench.handedOff');
    expect(screen.queryByTestId('todo-open-workbench')).toBeNull();
    fireEvent.click(screen.getByTestId('todo-handoff-btn'));
    expect(onHandOff).not.toHaveBeenCalled();
    expect(await screen.findByText('todo.workbench.handOffAgainConfirm')).toBeTruthy();

    rerender(
      <WorkbenchSection
        item={{ ...handed, status: 'done' }}
        workbench={workbench}
        pending={false}
        onHandOff={onHandOff}
      />
    );
    expect(screen.queryByTestId('todo-handoff-btn')).toBeNull();
    expect(screen.getByTestId('todo-handoff-status')).toBeTruthy();
  });

  it('shows live handoff progress next to the handed-off line and opens on click', () => {
    const onOpenProgress = vi.fn();
    const handed = {
      ...item,
      handoff: { team_id: 'team-1', team_name: '北辰 A1', at: Date.now(), requirement_key: 'R3' },
    };
    render(
      <WorkbenchSection
        item={handed}
        workbench={workbench}
        pending={false}
        progress={{ kind: 'requirement', key: 'R3', title: '日冻结补冻', stage: 'implement', done: 1, total: 3 }}
        onHandOff={vi.fn()}
        onOpenProgress={onOpenProgress}
      />
    );
    expect(screen.getByTestId('todo-handoff-status').textContent).toContain('todo.workbench.handedOff');
    fireEvent.click(screen.getByTestId('handoff-progress-tag'));
    expect(onOpenProgress).toHaveBeenCalledTimes(1);
  });
});
