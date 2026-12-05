/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ITeamActivityPage, ITeamPolicyViolationEvent, TTeam } from '@/common/types/team/teamTypes';

const { listActivityMock, listBatchesMock, listQuestionsMock } = vi.hoisted(() => ({
  listActivityMock: vi.fn(),
  listBatchesMock: vi.fn(),
  listQuestionsMock: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (opts?.defaultValue && typeof opts.defaultValue === 'string') return opts.defaultValue;
      return opts ? `${key}:${JSON.stringify(opts)}` : key;
    },
  }),
}));

vi.mock('@renderer/utils/platform', () => ({ isElectronDesktop: () => false }));

vi.mock('@/renderer/pages/team/components/TeamAgentIdentity', () => ({
  default: (props: { assistant_name: string }) => <span>{props.assistant_name}</span>,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      listActivity: { invoke: (...args: unknown[]) => listActivityMock(...args) },
      listBatches: { invoke: (...args: unknown[]) => listBatchesMock(...args) },
      listQuestions: { invoke: (...args: unknown[]) => listQuestionsMock(...args) },
      listTasks: { invoke: vi.fn(async () => []) },
      mailboxChanged: { on: () => vi.fn() },
      taskChanged: { on: () => vi.fn() },
      batchChanged: { on: () => vi.fn() },
      questionChanged: { on: () => vi.fn() },
    },
    realtime: {
      reconnected: { on: () => vi.fn() },
    },
  },
}));

import { TeamTabsProvider } from '@/renderer/pages/team/hooks/TeamTabsContext';
import { TeamQuestionProvider } from '@/renderer/pages/team/questions/TeamQuestionContext';
import TeamActivityView from '@/renderer/pages/team/activity/TeamActivityView';

const team: TTeam = {
  id: 'team-int-1',
  user_id: 'u-1',
  name: 'Meter Experts',
  workspace: 'E:/meter',
  workspace_mode: 'shared',
  leader_assistant_id: 'slot-lead',
  assistants: [
    {
      slot_id: 'slot-lead',
      conversation_id: 'c-lead',
      role: 'leader',
      assistant_backend: 'aionrs',
      assistant_name: '总管',
      status: 'idle',
      context_reset: { supported: true, availability: 'ready' },
    },
    {
      slot_id: 'slot-alarm',
      conversation_id: 'c-alarm',
      role: 'teammate',
      assistant_backend: 'aionrs',
      assistant_name: '告警专家',
      status: 'active',
      context_reset: { supported: true, availability: 'ready' },
    },
    {
      slot_id: 'slot-verifier',
      conversation_id: 'c-verifier',
      role: 'teammate',
      assistant_backend: 'aionrs',
      assistant_name: '验证员',
      status: 'idle',
      context_reset: { supported: true, availability: 'ready' },
    },
  ],
  created_at: 1000,
  updated_at: 1000,
};

const activityPage: ITeamActivityPage = {
  items: [
    {
      kind: 'task',
      id: 'tk-1',
      created_at: 1000,
      task: {
        id: 'tk-1',
        team_id: team.id,
        subject: '[R1] Implement overvoltage alarm',
        status: 'completed',
        owner: 'slot-alarm',
        blocked_by: [],
        blocks: [],
        created_at: 1000,
        updated_at: 2000,
        resource_locks: ['hardware:serial'],
        handoff: {
          task_id: 'tk-1',
          status: 'passed',
          summary: 'Added overvoltage check',
          files_changed: ['src/alarm/overvolt.c', 'src/alarm/overvolt.h'],
          card_updated: true,
          submitted_at: 2000,
        },
      },
    },
    {
      kind: 'message',
      id: 'msg-1',
      created_at: 2500,
      message: {
        id: 'msg-1',
        team_id: team.id,
        from_agent_id: 'slot-verifier',
        to_agent_id: 'slot-lead',
        msg_type: 'message',
        content: 'R1 status: passed. Checked src/alarm/overvolt.c:42.',
        files: [],
        read: true,
        created_at: 2500,
      },
    },
  ],
  has_more: false,
};

beforeEach(() => {
  localStorage.clear();
  listActivityMock.mockResolvedValue(activityPage);
  listBatchesMock.mockResolvedValue([]);
  listQuestionsMock.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TeamActivityView integration (Members <-> Delivery)', () => {
  it('switches from member swimlanes to delivery board, refetches all activity, and surfaces handoff metadata & violations', async () => {
    const onFocusMember = vi.fn();
    const onGrantViolation = vi.fn();
    const violation: ITeamPolicyViolationEvent = {
      id: 'v-1',
      team_id: team.id,
      slot_id: 'slot-alarm',
      path: 'src/display.c',
      tool: 'edit_file',
      reason: 'out_of_scope',
      actual_owner: { name: '显示专家' },
      created_at: 2600,
    };

    render(
      <TeamTabsProvider
        assistants={team.assistants}
        statusMap={new Map()}
        defaultActiveSlotId='slot-lead'
        team_id={team.id}
      >
        <TeamQuestionProvider team_id={team.id} nameOf={(id) => id}>
          <TeamActivityView
            team={team}
            violations={[violation]}
            onFocusMember={onFocusMember}
            onGrantViolation={onGrantViolation}
          />
        </TeamQuestionProvider>
      </TeamTabsProvider>
    );

    // Starts in member swimlanes view.
    await waitFor(() => {
      expect(screen.getByTestId('activity-board')).toBeInTheDocument();
    });

    // Filter to messages only, then switch to delivery — feed must force kind='all'.
    await userEvent.click(screen.getByText('Messages'));
    await userEvent.click(screen.getByText('By delivery'));

    await waitFor(() => {
      expect(screen.getByTestId('delivery-board')).toBeInTheDocument();
    });
    expect(listActivityMock).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'all' }));

    const r1Card = screen.getByTestId('delivery-card');
    expect(within(r1Card).getByTestId('delivery-resource-lock')).toHaveTextContent('hardware:serial');
    expect(within(r1Card).getByTestId('delivery-files-changed')).toHaveTextContent('2');
    expect(within(r1Card).getByTestId('delivery-violation-callout')).toBeInTheDocument();

    await userEvent.click(within(r1Card).getByTestId('delivery-grant-violation'));
    expect(onGrantViolation).toHaveBeenCalledWith(violation);

    await userEvent.click(within(r1Card).getByTestId('delivery-focus-verifier'));
    expect(onFocusMember).toHaveBeenCalledWith('slot-verifier');
  });
});
