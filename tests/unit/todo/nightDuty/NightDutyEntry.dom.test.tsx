/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { NightDutyRecord, NightDutyStatus } from '@/common/types/todo/nightDuty';

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  start: vi.fn(),
  end: vi.fn(),
  answer: vi.fn(),
  move: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values?.until ? `${key}:${String(values.until)}` : key),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return { ...actual, Message: { ...actual.Message, success: mocks.success, error: mocks.error } };
});
vi.mock('@/common', () => ({
  ipcBridge: {
    workbench: {
      night: {
        status: { invoke: mocks.status },
        start: { invoke: mocks.start },
        end: { invoke: mocks.end },
        answer: { invoke: mocks.answer },
        moveToWorktree: { invoke: mocks.move },
      },
    },
  },
}));

import NightDutyEntry from '@/renderer/pages/team/Workbench/NightDuty';

const record = (patch: Partial<NightDutyRecord> = {}): NightDutyRecord => ({
  id: 'n1',
  team_id: 't1',
  team_name: 'T',
  started_at: Date.now() - 3600_000,
  until: Date.now() + 3600_000,
  until_label: '07:30',
  status: 'running',
  workspace: '/w',
  worktree: '/w',
  branch: 'team/t',
  base: 'main',
  keys: ['R1'],
  requirements: [],
  blockers: [],
  uncommitted: [],
  problems: [],
  ...patch,
});

const status = (patch: Partial<NightDutyStatus> = {}): NightDutyStatus => ({
  running: null,
  last: null,
  ready: { isolated: true, branch: 'team/t', base: 'main', behind: 0, work: [{ key: 'R1', title: 'Alarm' }] },
  ...patch,
});

const open = async () => {
  fireEvent.click(await screen.findByTestId('night-duty-btn'));
  return screen.findByTestId('night-drawer');
};

beforeEach(() => {
  localStorage.clear();
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.status.mockResolvedValue(status());
});

afterEach(() => {
  cleanup();
});

describe('NightDutyEntry', () => {
  it('starts a night that ends at the default morning time', async () => {
    mocks.start.mockResolvedValue(record());
    render(<NightDutyEntry team_id='t1' onOpenTeam={vi.fn()} />);
    await open();
    fireEvent.click(await screen.findByTestId('night-start-btn'));
    await waitFor(() => expect(mocks.start).toHaveBeenCalledTimes(1));
    expect(mocks.start.mock.calls[0][0]).toMatchObject({ team_id: 't1', until_label: '07:30' });
  });

  it('offers the move into a worktree instead of starting for a shared team', async () => {
    mocks.status.mockResolvedValue(status({ ready: { isolated: false, work: [], problem: 'notIsolated' } }));
    mocks.move.mockResolvedValue('/w-night');
    render(<NightDutyEntry team_id='t1' onOpenTeam={vi.fn()} />);
    await open();
    expect(screen.queryByTestId('night-start-btn')).toBeNull();
    fireEvent.click(await screen.findByTestId('night-move-btn'));
    await waitFor(() => expect(mocks.move).toHaveBeenCalledWith({ team_id: 't1' }));
  });

  it('keeps start disabled and names the problem when the worktree is dirty', async () => {
    mocks.status.mockResolvedValue(status({ ready: { isolated: true, work: [], problem: 'dirty' } }));
    render(<NightDutyEntry team_id='t1' onOpenTeam={vi.fn()} />);
    await open();
    expect(await screen.findByText('team.workbench.night.errors.dirty')).toBeTruthy();
    expect((screen.getByTestId('night-start-btn') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a translated error when the start is refused', async () => {
    mocks.start.mockRejectedValue(new Error('team.workbench.night.errors.syncConflict'));
    render(<NightDutyEntry team_id='t1' onOpenTeam={vi.fn()} />);
    await open();
    fireEvent.click(await screen.findByTestId('night-start-btn'));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('team.workbench.night.errors.syncConflict'));
  });

  it('shows a running night on the button', async () => {
    mocks.status.mockResolvedValue(status({ running: record() }));
    render(<NightDutyEntry team_id='t1' onOpenTeam={vi.fn()} />);
    expect((await screen.findByTestId('night-duty-btn')).textContent).toContain(
      'team.workbench.night.runningChip:07:30'
    );
  });

  it('sends the answer to a question saved at night', async () => {
    const last = record({
      status: 'ended',
      ended_at: Date.now(),
      ended_by: 'time',
      blockers: [
        { id: 'q1', kind: 'question', slot_id: 'dev', member: 'Dev', detail: 'Which?', reason: '', count: 1, at: 1 },
      ],
    });
    mocks.status.mockResolvedValue(status({ last }));
    mocks.answer.mockResolvedValue(last);
    render(<NightDutyEntry team_id='t1' onOpenTeam={vi.fn()} />);
    await open();
    fireEvent.change(await screen.findByTestId('night-answer-input'), { target: { value: '265 V' } });
    fireEvent.click(screen.getByTestId('night-answer-send'));
    await waitFor(() =>
      expect(mocks.answer).toHaveBeenCalledWith({ team_id: 't1', record_id: 'n1', blocker_id: 'q1', answer: '265 V' })
    );
  });

  it('opens the team for review from the morning report', async () => {
    const onOpenTeam = vi.fn();
    mocks.status.mockResolvedValue(status({ last: record({ status: 'ended', ended_at: Date.now() }) }));
    render(<NightDutyEntry team_id='t1' onOpenTeam={onOpenTeam} />);
    await open();
    fireEvent.click(await screen.findByTestId('night-review'));
    expect(onOpenTeam).toHaveBeenCalledTimes(1);
  });
});
