/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ITeamMailboxMessage, ITeamSlotWork } from '@/common/types/team/teamTypes';

const h = vi.hoisted(() => ({
  listMailbox: vi.fn(),
  withdrawMessage: vi.fn(),
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

// The app installs Arco's React 19 adapter in main.tsx; tests do not, so the
// global toast API is stubbed while the real components stay.
vi.mock('@arco-design/web-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@arco-design/web-react')>()),
  Message: h.toast,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      listMailbox: { invoke: h.listMailbox },
      withdrawMessage: { invoke: h.withdrawMessage },
      mailboxChanged: { on: () => () => {} },
    },
    realtime: { reconnected: { on: () => () => {} } },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options?.name ? `${key}:${String(options.name)}` : key),
  }),
}));

import { PendingMailProvider } from '@/renderer/pages/team/pendingMail/PendingMailContext';
import PendingMessagesPanel from '@/renderer/pages/team/pendingMail/PendingMessagesPanel';

const message = (over: Partial<ITeamMailboxMessage> = {}): ITeamMailboxMessage => ({
  id: 'm1',
  team_id: 't1',
  from_agent_id: 'expert-1',
  to_agent_id: 'lead-1',
  msg_type: 'message',
  content: 'stale report',
  files: [],
  read: false,
  created_at: 1000,
  ...over,
});

const leadWork = (active_message_ids: string[]): ITeamSlotWork => ({
  slot_id: 'lead-1',
  role: 'lead',
  state: 'running',
  queued_foreground_count: 0,
  queued_background_count: 1,
  active_turn_id: 'turn-1',
  active_turn_started_at_ms: 1,
  active_turn_elapsed_ms: 1,
  active_turn_slow: false,
  active_turn_slow_threshold_ms: 1,
  blocked_reason: null,
  team_run_id: null,
  active_message_ids,
});

const names: Record<string, string> = { 'lead-1': 'Lead', 'expert-1': 'Alarm expert' };
const nameOf = (slotId: string) => names[slotId] ?? slotId;

const renderPanel = (slotWork: Record<string, ITeamSlotWork | undefined> = {}, slotId = 'lead-1') =>
  render(
    <PendingMailProvider team_id='t1' nameOf={nameOf} slotWorkBySlot={slotWork}>
      <PendingMessagesPanel slot_id={slotId} />
    </PendingMailProvider>
  );

beforeEach(() => {
  h.listMailbox.mockReset().mockResolvedValue([message(), message({ id: 'm2', content: 'fresh', created_at: 2000 })]);
  h.withdrawMessage.mockReset().mockResolvedValue({ message_id: 'm1', outcome: 'withdrawn' });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PendingMessagesPanel', () => {
  it('lists the messages waiting for this member with their sender', async () => {
    renderPanel();
    await waitFor(() => expect(screen.getAllByTestId('team-pending-message')).toHaveLength(2));
    const first = screen.getAllByTestId('team-pending-message')[0];
    expect(within(first).getByText('Alarm expert')).toBeInTheDocument();
    expect(within(first).getByText('stale report')).toBeInTheDocument();
  });

  it('marks the message the running turn carries as processing and the rest as queued', async () => {
    renderPanel({ 'lead-1': leadWork(['m1']) });
    await waitFor(() => expect(screen.getAllByTestId('team-pending-message')).toHaveLength(2));
    const [active, queued] = screen.getAllByTestId('team-pending-message');
    expect(within(active).getByText('team.withdraw.processing')).toBeInTheDocument();
    expect(within(queued).getByText('team.withdraw.queued')).toBeInTheDocument();
  });

  it('explains that the queued messages wait for the running turn and go over together', async () => {
    renderPanel({ 'lead-1': leadWork(['m1']) });
    // m1 is in the running turn, m2 waits for it: only m2 counts as queued.
    expect(await screen.findByTestId('team-pending-queue-hint')).toHaveTextContent('team.withdraw.queuedHint:Lead');
  });

  it('gives no queue hint while the member is between turns', async () => {
    renderPanel({ 'lead-1': { ...leadWork([]), state: 'queued', active_turn_id: null } });
    await waitFor(() => expect(screen.getAllByTestId('team-pending-message')).toHaveLength(2));
    expect(screen.queryByTestId('team-pending-queue-hint')).not.toBeInTheDocument();
  });

  it('gives no queue hint when the running turn already carries every listed message', async () => {
    renderPanel({ 'lead-1': leadWork(['m1', 'm2']) });
    await waitFor(() => expect(screen.getAllByTestId('team-pending-message')).toHaveLength(2));
    expect(screen.queryByTestId('team-pending-queue-hint')).not.toBeInTheDocument();
  });

  it('renders nothing for a member with no waiting messages', async () => {
    renderPanel({}, 'worker-1');
    await waitFor(() => expect(h.listMailbox).toHaveBeenCalled());
    expect(screen.queryByTestId('team-pending-messages')).not.toBeInTheDocument();
  });

  it('withdraws a message after the user confirms, warning that a running reply stops', async () => {
    renderPanel({ 'lead-1': leadWork(['m1']) });
    await waitFor(() => expect(screen.getAllByTestId('team-withdraw-message')).toHaveLength(2));

    fireEvent.click(screen.getAllByTestId('team-withdraw-message')[0]);
    expect(await screen.findByText('team.withdraw.confirmActive:Lead')).toBeInTheDocument();
    expect(h.withdrawMessage).not.toHaveBeenCalled();

    const popup = screen.getByText('team.withdraw.confirmActive:Lead').closest('.arco-popconfirm') as HTMLElement;
    fireEvent.click(within(popup).getByRole('button', { name: 'team.withdraw.action' }));
    await waitFor(() => expect(h.withdrawMessage).toHaveBeenCalledWith({ team_id: 't1', message_id: 'm1' }));
    await waitFor(() => expect(screen.getAllByTestId('team-pending-message')).toHaveLength(1));
    expect(h.toast.success).toHaveBeenCalledWith('team.withdraw.withdrawn');
  });

  it('asks a plainer question for a message that is only queued', async () => {
    renderPanel();
    await waitFor(() => expect(screen.getAllByTestId('team-withdraw-message')).toHaveLength(2));
    fireEvent.click(screen.getAllByTestId('team-withdraw-message')[1]);
    expect(await screen.findByText('team.withdraw.confirmQueued:Lead')).toBeInTheDocument();
  });

  it('collapses the list but keeps the header', async () => {
    renderPanel();
    await waitFor(() => expect(screen.getAllByTestId('team-pending-message')).toHaveLength(2));
    fireEvent.click(screen.getByTestId('team-pending-messages-toggle'));
    expect(screen.queryByTestId('team-pending-message')).not.toBeInTheDocument();
    expect(screen.getByText('team.withdraw.panelTitle')).toBeInTheDocument();
  });
});
