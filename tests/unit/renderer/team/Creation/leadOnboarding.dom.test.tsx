/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ITeamMailboxMessage } from '@/common/types/team/teamTypes';

const h = vi.hoisted(() => ({
  listMailbox: vi.fn(),
  getTeam: vi.fn(),
  send: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@arco-design/web-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@arco-design/web-react')>()),
  Message: { error: h.toastError },
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      listMailbox: { invoke: h.listMailbox },
      get: { invoke: h.getTeam },
      sendMessageToAgent: { invoke: h.send },
    },
  },
}));

vi.mock('@/common/adapter/httpBridge', () => ({
  isBackendHttpError: (error: unknown) => typeof error === 'object' && error !== null && 'status' in error,
}));

vi.mock('i18next', () => ({
  default: {
    language: 'en-US',
    t: (key: string, options?: Record<string, unknown>) => `${key}(${String(options?.names ?? '')})`,
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && 'done' in options ? `${key}:${String(options.done)}/${String(options.total)}` : key,
  }),
}));

import {
  advanceLeadOnboarding,
  deferLeadOnboarding,
  expertsStillLearning,
  leadOnboardingSnapshot,
  resetLeadOnboardingForTests,
  type DeferredLeadOnboarding,
} from '@/renderer/pages/team/WorkflowPresets/ModuleExperts/leadOnboarding';
import LeadOnboardingBar from '@/renderer/pages/team/WorkflowPresets/ModuleExperts/LeadOnboardingBar';

const STORAGE_KEY = 'woody.team.deferredLeadOnboarding';

const record = (over: Partial<DeferredLeadOnboarding> = {}): DeferredLeadOnboarding => ({
  team_id: 't1',
  lead_slot_id: 'lead-1',
  message: 'Learn the business.',
  experts: [
    { slot_id: 'alarm', name: 'Alarm', message_id: 'k-alarm' },
    { slot_id: 'profile', name: 'Profile', message_id: 'k-profile' },
  ],
  created_at: Date.now(),
  ...over,
});

const kickoff = (id: string, read: boolean): ITeamMailboxMessage => ({
  id,
  team_id: 't1',
  from_agent_id: 'user',
  to_agent_id: id.slice(2),
  msg_type: 'message',
  content: 'learn your module',
  files: [],
  read,
  created_at: 1,
});

beforeEach(() => {
  localStorage.clear();
  resetLeadOnboardingForTests();
  h.listMailbox.mockReset();
  h.getTeam.mockReset().mockResolvedValue({ id: 't1', assistants: [{ slot_id: 'lead-1', role: 'leader' }] });
  h.send.mockReset().mockResolvedValue({ message_id: 'sent' });
  h.toastError.mockReset();
});

afterEach(() => cleanup());

describe('expertsStillLearning', () => {
  it('counts an expert as learning while its kickoff message is unread', () => {
    const learning = expertsStillLearning(record(), [kickoff('k-alarm', false), kickoff('k-profile', true)]);
    expect(learning).toEqual(['alarm']);
  });

  it('counts an expert whose kickoff message is gone (withdrawn or too old) as done', () => {
    expect(expertsStillLearning(record(), [])).toEqual([]);
  });
});

describe('advanceLeadOnboarding', () => {
  it('waits and sends nothing while an expert is still learning', async () => {
    deferLeadOnboarding(record());
    h.listMailbox.mockResolvedValue([kickoff('k-alarm', false), kickoff('k-profile', true)]);

    await expect(advanceLeadOnboarding('t1')).resolves.toBe('waiting');

    expect(h.send).not.toHaveBeenCalled();
    expect(leadOnboardingSnapshot().learning.t1).toEqual(['alarm']);
  });

  it('asks the current lead once every expert is done, naming them, and forgets the record', async () => {
    deferLeadOnboarding(record());
    h.listMailbox.mockResolvedValue([kickoff('k-alarm', true), kickoff('k-profile', true)]);
    h.getTeam.mockResolvedValue({ id: 't1', assistants: [{ slot_id: 'new-lead', role: 'leader' }] });

    await expect(advanceLeadOnboarding('t1')).resolves.toBe('sent');

    expect(h.send).toHaveBeenCalledExactlyOnceWith({
      team_id: 't1',
      slot_id: 'new-lead',
      input: 'Learn the business.\n\nteam.experts.leadOnboardExpertsDone(Alarm and Profile)',
    });
    expect(leadOnboardingSnapshot().records.t1).toBeUndefined();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('starts early on request and tells the lead which experts are not done', async () => {
    deferLeadOnboarding(record());
    h.listMailbox.mockResolvedValue([kickoff('k-alarm', false), kickoff('k-profile', true)]);

    await expect(advanceLeadOnboarding('t1', true)).resolves.toBe('sent');

    expect(h.send.mock.calls[0][0].input).toBe('Learn the business.\n\nteam.experts.leadOnboardEarly(Alarm)');
  });

  it('keeps the record when sending fails so a later check retries', async () => {
    deferLeadOnboarding(record());
    h.listMailbox.mockResolvedValue([]);
    h.send.mockRejectedValue(new Error('backend down'));

    await expect(advanceLeadOnboarding('t1')).resolves.toBe('failed');

    expect(leadOnboardingSnapshot().records.t1).toBeDefined();
  });

  it('forgets a team that no longer exists', async () => {
    deferLeadOnboarding(record());
    h.listMailbox.mockRejectedValue({ status: 404 });

    await expect(advanceLeadOnboarding('t1')).resolves.toBe('dropped');

    expect(leadOnboardingSnapshot().records.t1).toBeUndefined();
    expect(h.send).not.toHaveBeenCalled();
  });

  it('still starts early when the user asks during a background check', async () => {
    deferLeadOnboarding(record());
    const check = Promise.withResolvers<ITeamMailboxMessage[]>();
    h.listMailbox
      .mockImplementationOnce(() => check.promise)
      .mockResolvedValue([kickoff('k-alarm', false), kickoff('k-profile', false)]);

    const background = advanceLeadOnboarding('t1');
    const forced = advanceLeadOnboarding('t1', true);
    check.resolve([kickoff('k-alarm', false), kickoff('k-profile', false)]);

    await expect(background).resolves.toBe('waiting');
    await expect(forced).resolves.toBe('sent');
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('survives a reload through local storage and ignores records older than a week', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        t1: record(),
        old: record({ team_id: 'old', created_at: Date.now() - 8 * 24 * 60 * 60 * 1000 }),
      })
    );
    resetLeadOnboardingForTests();

    expect(Object.keys(leadOnboardingSnapshot().records)).toEqual(['t1']);
  });
});

describe('LeadOnboardingBar', () => {
  it('shows how many experts are done above the lead and starts the lead on request', async () => {
    deferLeadOnboarding(record());
    h.listMailbox.mockResolvedValue([kickoff('k-alarm', false), kickoff('k-profile', true)]);
    await act(async () => {
      await advanceLeadOnboarding('t1');
    });
    render(<LeadOnboardingBar team_id='t1' slot_id='lead-1' />);
    expect(screen.getByTestId('team-lead-onboarding-bar')).toHaveTextContent('team.experts.leadOnboardWaiting:1/2');

    fireEvent.click(screen.getByTestId('team-lead-onboarding-start'));

    await waitFor(() => expect(screen.queryByTestId('team-lead-onboarding-bar')).not.toBeInTheDocument());
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('stays hidden above other members', () => {
    deferLeadOnboarding(record());
    render(<LeadOnboardingBar team_id='t1' slot_id='alarm' />);
    expect(screen.queryByTestId('team-lead-onboarding-bar')).not.toBeInTheDocument();
  });

  it('reports a start that failed and keeps waiting', async () => {
    deferLeadOnboarding(record());
    h.listMailbox.mockResolvedValue([]);
    h.send.mockRejectedValue(new Error('backend down'));
    render(<LeadOnboardingBar team_id='t1' slot_id='lead-1' />);

    fireEvent.click(screen.getByTestId('team-lead-onboarding-start'));

    await waitFor(() => expect(h.toastError).toHaveBeenCalledWith('team.experts.leadOnboardStartFailed'));
    expect(screen.getByTestId('team-lead-onboarding-bar')).toBeInTheDocument();
  });
});
