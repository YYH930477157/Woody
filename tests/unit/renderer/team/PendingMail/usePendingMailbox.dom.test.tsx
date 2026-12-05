/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ITeamMailboxChangedEvent, ITeamMailboxMessage } from '@/common/types/team/teamTypes';

const h = vi.hoisted(() => ({
  mailboxHandlers: [] as Array<(e: ITeamMailboxChangedEvent) => void>,
  reconnectHandlers: [] as Array<() => void>,
  listMailbox: vi.fn(),
  withdrawMessage: vi.fn(),
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      listMailbox: { invoke: h.listMailbox },
      withdrawMessage: { invoke: h.withdrawMessage },
      mailboxChanged: {
        on: (fn: (e: ITeamMailboxChangedEvent) => void) => {
          h.mailboxHandlers.push(fn);
          return () => {};
        },
      },
    },
    realtime: {
      reconnected: {
        on: (fn: () => void) => {
          h.reconnectHandlers.push(fn);
          return () => {};
        },
      },
    },
  },
}));

vi.mock('@arco-design/web-react', () => ({ Message: h.toast }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options?.name ? `${key}:${String(options.name)}` : key),
  }),
}));

import { usePendingMailbox } from '@/renderer/pages/team/pendingMail/usePendingMailbox';

const message = (over: Partial<ITeamMailboxMessage> = {}): ITeamMailboxMessage => ({
  id: 'm1',
  team_id: 't1',
  from_agent_id: 'expert-1',
  to_agent_id: 'lead-1',
  msg_type: 'message',
  content: 'report',
  files: [],
  read: false,
  created_at: 1000,
  ...over,
});

const nameOf = (slotId: string) => (slotId === 'lead-1' ? 'Lead' : slotId);

const emit = (event: ITeamMailboxChangedEvent) => act(() => h.mailboxHandlers.forEach((fn) => fn(event)));

beforeEach(() => {
  h.mailboxHandlers.length = 0;
  h.reconnectHandlers.length = 0;
  h.listMailbox.mockReset().mockResolvedValue([message()]);
  h.withdrawMessage.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('usePendingMailbox loading', () => {
  it('keeps only withdrawable unread messages, grouped by recipient', async () => {
    h.listMailbox.mockResolvedValue([
      message({ id: 'keep' }),
      message({ id: 'read', read: true }),
      message({ id: 'mine', from_agent_id: 'user' }),
      message({ id: 'idle', msg_type: 'idle_notification' }),
      message({ id: 'worker', to_agent_id: 'worker-1' }),
    ]);
    const { result } = renderHook(() => usePendingMailbox('t1', nameOf));
    await waitFor(() => expect(result.current.bySlot['lead-1']?.map((m) => m.id)).toEqual(['keep']));
    expect(result.current.bySlot['worker-1']?.map((m) => m.id)).toEqual(['worker']);
  });

  it("also keeps the user's own unread messages for the queued count, not for withdrawing", async () => {
    h.listMailbox.mockResolvedValue([
      message({ id: 'agent' }),
      message({ id: 'mine', from_agent_id: 'user' }),
      message({ id: 'idle', msg_type: 'idle_notification' }),
      message({ id: 'read', read: true }),
    ]);
    const { result } = renderHook(() => usePendingMailbox('t1', nameOf));
    await waitFor(() => expect(result.current.waiting.map((m) => m.id).toSorted()).toEqual(['agent', 'mine']));
    expect(result.current.bySlot['lead-1']?.map((m) => m.id)).toEqual(['agent']);
  });

  it('stays empty when the mailbox cannot be loaded', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.listMailbox.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => usePendingMailbox('t1', nameOf));
    await waitFor(() => expect(h.listMailbox).toHaveBeenCalled());
    expect(result.current.bySlot).toEqual({});
  });

  it('reloads after a realtime reconnect', async () => {
    const { result } = renderHook(() => usePendingMailbox('t1', nameOf));
    await waitFor(() => expect(result.current.bySlot['lead-1']).toHaveLength(1));
    h.listMailbox.mockResolvedValue([]);
    act(() => h.reconnectHandlers.forEach((fn) => fn()));
    await waitFor(() => expect(result.current.bySlot).toEqual({}));
  });
});

describe('usePendingMailbox events', () => {
  it('adds a newly written message and drops it once read', async () => {
    const { result } = renderHook(() => usePendingMailbox('t1', nameOf));
    await waitFor(() => expect(result.current.bySlot['lead-1']).toHaveLength(1));
    emit({ team_id: 't1', change: 'created', message: message({ id: 'm2', created_at: 2000 }) });
    expect(result.current.bySlot['lead-1'].map((m) => m.id)).toEqual(['m1', 'm2']);
    emit({ team_id: 't1', change: 'read', message: message({ read: true }) });
    expect(result.current.bySlot['lead-1'].map((m) => m.id)).toEqual(['m2']);
  });

  it('drops a message withdrawn elsewhere and ignores other teams', async () => {
    const { result } = renderHook(() => usePendingMailbox('t1', nameOf));
    await waitFor(() => expect(result.current.bySlot['lead-1']).toHaveLength(1));
    emit({ team_id: 't2', change: 'created', message: message({ id: 'x', team_id: 't2' }) });
    emit({ team_id: 't1', change: 'withdrawn', message: message() });
    expect(result.current.bySlot).toEqual({});
  });
});

describe('usePendingMailbox withdraw', () => {
  it('removes the message and confirms a stopped reply', async () => {
    h.withdrawMessage.mockResolvedValue({ message_id: 'm1', outcome: 'stopped' });
    const { result } = renderHook(() => usePendingMailbox('t1', nameOf));
    await waitFor(() => expect(result.current.bySlot['lead-1']).toHaveLength(1));

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.withdraw(message());
    });

    expect(outcome).toBe('stopped');
    expect(h.withdrawMessage).toHaveBeenCalledWith({ team_id: 't1', message_id: 'm1' });
    expect(result.current.bySlot).toEqual({});
    expect(h.toast.success).toHaveBeenCalledWith('team.withdraw.stopped');
  });

  it('tells the user when the recipient already handled the message', async () => {
    h.withdrawMessage.mockResolvedValue({ message_id: 'm1', outcome: 'already_handled' });
    const { result } = renderHook(() => usePendingMailbox('t1', nameOf));
    await waitFor(() => expect(result.current.bySlot['lead-1']).toHaveLength(1));
    await act(async () => {
      await result.current.withdraw(message());
    });
    expect(h.toast.info).toHaveBeenCalledWith('team.withdraw.alreadyHandled:Lead');
  });

  it('keeps the message and reports an error when the request fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.withdrawMessage.mockRejectedValue(new Error('500'));
    const { result } = renderHook(() => usePendingMailbox('t1', nameOf));
    await waitFor(() => expect(result.current.bySlot['lead-1']).toHaveLength(1));

    let outcome: string | undefined = 'unset';
    await act(async () => {
      outcome = await result.current.withdraw(message());
    });

    expect(outcome).toBeUndefined();
    expect(result.current.bySlot['lead-1']).toHaveLength(1);
    expect(h.toast.error).toHaveBeenCalledWith('team.withdraw.failed');
    expect(result.current.withdrawingIds.size).toBe(0);
  });
});
