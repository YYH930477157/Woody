/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  ITeamMailboxMessage,
  ITeamTaskItem,
  ITeamUserQuestion,
  TeamAssistant,
  TTeam,
} from '@/common/types/team/teamTypes';

const { expertsInvoke, moduleCardsInvoke, isDesktopMock, scmViewMock } = vi.hoisted(() => ({
  expertsInvoke: vi.fn(),
  moduleCardsInvoke: vi.fn(),
  isDesktopMock: vi.fn(() => true),
  scmViewMock: vi.fn(() => ({
    projectId: 'proj-1',
    repositories: [
      {
        repo_id: 'repo-1',
        provider_id: 'git',
        root: { pe_id: 'pe-1', relative_path: '' },
      },
    ],
    selectedRepoId: 'repo-1',
    statuses: { 'repo-1': { revision: 1 } },
  })),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (opts?.defaultValue && typeof opts.defaultValue === 'string') return opts.defaultValue;
      return opts ? `${key}:${JSON.stringify(opts)}` : key;
    },
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    codebaseMemory: {
      experts: { invoke: expertsInvoke },
      moduleCards: { invoke: moduleCardsInvoke },
    },
  },
}));

vi.mock('@renderer/utils/platform', () => ({
  isElectronDesktop: () => isDesktopMock(),
}));

vi.mock('@renderer/pages/conversation/SourceControl/scmStore', () => ({
  openScmProject: vi.fn(() => Promise.resolve()),
  useScm: () => scmViewMock(),
}));

vi.mock('@renderer/pages/conversation/SourceControl/scmTransport', () => ({
  initScmRuntime: vi.fn(),
}));

vi.mock('@renderer/pages/conversation/SourceControl/scmUiStore', () => ({
  useScmUi: () => ({ projectId: 'proj-1', selectedRepoId: 'repo-1' }),
}));

vi.mock('@renderer/pages/conversation/SourceControl/Workbench/Operations/TeamWorktreeBar', () => ({
  TeamWorktreeBar: ({ scope }: { scope: { projectId: string; peId: string } }) => (
    <div data-testid='mock-worktree-bar'>{`${scope.projectId}:${scope.peId}`}</div>
  ),
}));

import DeliveryBoardView from '@/renderer/pages/team/activity/Delivery';

const assistants: TeamAssistant[] = [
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
];

const makeTeam = (over: Partial<TTeam> = {}): TTeam => ({
  id: 'team-1',
  user_id: 'u-1',
  name: 'Meter Experts',
  workspace: 'E:/meter-fw',
  workspace_mode: 'shared',
  leader_assistant_id: 'slot-lead',
  assistants,
  created_at: 1000,
  updated_at: 1000,
  ...over,
});

const tasks: ITeamTaskItem[] = [
  {
    id: 'tk-1',
    team_id: 'team-1',
    subject: '[R1] Update alarm delay',
    status: 'in_progress',
    owner: 'slot-alarm',
    blocked_by: [],
    blocks: [],
    created_at: 1000,
    updated_at: 2000,
  },
  {
    id: 'tk-2',
    team_id: 'team-1',
    subject: '[R2] Add event code',
    status: 'completed',
    owner: 'slot-alarm',
    blocked_by: [],
    blocks: [],
    created_at: 1100,
    updated_at: 2100,
  },
  {
    id: 'tk-3',
    team_id: 'team-1',
    subject: '[R2] Verify event code',
    status: 'completed',
    owner: 'slot-verifier',
    blocked_by: [],
    blocks: [],
    created_at: 2200,
    updated_at: 2300,
  },
];

const messages: ITeamMailboxMessage[] = [
  {
    id: 'msg-1',
    team_id: 'team-1',
    from_agent_id: 'slot-verifier',
    to_agent_id: 'slot-lead',
    msg_type: 'message',
    content: 'R2 status: passed. Checked src/alarm.c:88.',
    files: [],
    read: true,
    created_at: 2400,
  },
];

const pendingQuestion: ITeamUserQuestion = {
  id: 'q-1',
  team_id: 'team-1',
  slot_id: 'slot-lead',
  conversation_id: 'c-lead',
  questions: [{ header: 'Confirm R3', question: 'Confirm R3 default value?', options: [{ label: 'Keep 10s' }] }],
  created_at: 2500,
};

beforeEach(() => {
  isDesktopMock.mockReturnValue(true);
  expertsInvoke.mockResolvedValue({
    file: 'E:/meter-fw/.woody/experts.json',
    saved: {
      version: 1,
      experts: [{ id: 'alarm', name: '告警专家', summary: 'Alarm', paths: ['src/alarm.c'] }],
      shared: [],
    },
    cards: ['alarm'],
    business: true,
  });
  moduleCardsInvoke.mockResolvedValue({
    modules: [],
    experts: [{ id: 'alarm', card: '.woody/features/alarm.md', state: 'ready' }],
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('DeliveryBoardView', () => {
  it('renders all 5 stage columns and places cards into planning, implementing, and done', async () => {
    render(
      <DeliveryBoardView
        team={makeTeam()}
        tasks={tasks}
        messages={messages}
        questions={[pendingQuestion]}
        assistants={assistants}
        colorOf={() => '#5c9ea4'}
        selectedMembers={[]}
        sortDirection='desc'
      />
    );

    const columns = screen.getAllByTestId('delivery-stage-column');
    expect(columns).toHaveLength(5);

    const planningCol = columns.find((col) => col.getAttribute('data-stage') === 'planning')!;
    const implementingCol = columns.find((col) => col.getAttribute('data-stage') === 'implementing')!;
    const doneCol = columns.find((col) => col.getAttribute('data-stage') === 'done')!;

    expect(within(planningCol).getByTestId('delivery-card')).toHaveAttribute('data-delivery-key', 'question:q-1');
    expect(within(implementingCol).getByTestId('delivery-card')).toHaveAttribute('data-delivery-key', 'R1');
    expect(within(doneCol).getByTestId('delivery-card')).toHaveAttribute('data-delivery-key', 'R2');

    // Module card state badge loads asynchronously from codebase memory.
    await waitFor(() => {
      expect(within(implementingCol).getByText('conversation.codebaseMemory.modules.states.ready')).toBeInTheDocument();
    });
  });

  it('triggers member focus, question reopen, subtask expansion, and load more actions', async () => {
    const onFocusMember = vi.fn();
    const onOpenQuestion = vi.fn();
    const onLoadMore = vi.fn();

    render(
      <DeliveryBoardView
        team={makeTeam()}
        tasks={tasks}
        messages={messages}
        questions={[pendingQuestion]}
        assistants={assistants}
        colorOf={() => '#5c9ea4'}
        selectedMembers={[]}
        sortDirection='desc'
        hasMore
        onLoadMore={onLoadMore}
        onFocusMember={onFocusMember}
        onOpenQuestion={onOpenQuestion}
      />
    );

    const r1Card = screen.getAllByTestId('delivery-card').find((el) => el.getAttribute('data-delivery-key') === 'R1')!;
    await userEvent.click(within(r1Card).getByTestId('delivery-owner-chip'));
    expect(onFocusMember).toHaveBeenCalledWith('slot-alarm');

    await userEvent.click(within(r1Card).getByTestId('delivery-toggle-tasks'));
    expect(within(r1Card).getByTestId('delivery-subtask')).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('delivery-answer-question'));
    expect(onOpenQuestion).toHaveBeenCalledWith(pendingQuestion);

    await userEvent.click(screen.getByTestId('delivery-load-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('mounts the isolated worktree strip only for isolated teams with a project id', async () => {
    const { rerender } = render(
      <DeliveryBoardView
        team={makeTeam({ workspace_mode: 'shared' })}
        projectId='proj-1'
        tasks={tasks}
        messages={messages}
        questions={[]}
        assistants={assistants}
        colorOf={() => '#5c9ea4'}
        selectedMembers={[]}
        sortDirection='desc'
      />
    );
    await waitFor(() => {
      expect(screen.queryByTestId('delivery-worktree-strip')).toBeNull();
    });

    rerender(
      <DeliveryBoardView
        team={makeTeam({ workspace_mode: 'isolated' })}
        projectId='proj-1'
        tasks={tasks}
        messages={messages}
        questions={[]}
        assistants={assistants}
        colorOf={() => '#5c9ea4'}
        selectedMembers={[]}
        sortDirection='desc'
      />
    );
    await waitFor(() => {
      expect(screen.getByTestId('mock-worktree-bar')).toHaveTextContent('proj-1:pe-1');
    });
  });

  it('degrades gracefully when codebase memory IPC rejects', async () => {
    expertsInvoke.mockRejectedValueOnce(new Error('memory disabled'));
    moduleCardsInvoke.mockRejectedValueOnce(new Error('memory disabled'));

    render(
      <DeliveryBoardView
        team={makeTeam()}
        tasks={tasks}
        messages={messages}
        questions={[]}
        assistants={assistants}
        colorOf={() => '#5c9ea4'}
        selectedMembers={[]}
        sortDirection='desc'
      />
    );

    await waitFor(() => {
      expect(screen.getAllByTestId('delivery-card')).toHaveLength(2);
    });
  });
});
