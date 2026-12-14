/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ITeamBatchState } from '@/common/types/team/orchestration';
import type {
  ITeamMailboxMessage,
  ITeamSlotWork,
  ITeamTaskItem,
  ITeamUserQuestion,
  TeamAssistant,
  TTeam,
} from '@/common/types/team/teamTypes';

const mocks = vi.hoisted(() => ({
  listBatches: vi.fn(),
  reviewRequirement: vi.fn(),
  sendMessage: vi.fn(),
  reopen: vi.fn(),
  feed: { tasks: [] as unknown[], messages: [] as unknown[] },
  questions: [] as unknown[],
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      listBatches: { invoke: mocks.listBatches },
      batchChanged: { on: () => () => undefined },
      reviewRequirement: { invoke: mocks.reviewRequirement },
      sendMessage: { invoke: mocks.sendMessage },
    },
  },
}));

vi.mock('@arco-design/web-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@arco-design/web-react')>()),
  Message: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({ gitWorkbench: { compare: { invoke: vi.fn() } } }));
vi.mock('@renderer/utils/platform', () => ({
  isElectronDesktop: () => false,
  resolveBackendAssetUrl: (value: string | undefined) => value,
}));
vi.mock('@renderer/pages/conversation/SourceControl/scmStore', () => ({
  openScmProject: vi.fn(() => Promise.resolve()),
  useScm: () => ({ projectId: null, repositories: [], selectedRepoId: null }),
}));
vi.mock('@renderer/pages/conversation/SourceControl/scmTransport', () => ({ initScmRuntime: vi.fn() }));
vi.mock('@renderer/pages/conversation/SourceControl/scmUiStore', () => ({
  useScmUi: () => ({ projectId: null, selectedRepoId: null }),
}));

vi.mock('@/renderer/pages/team/activity/useTeamActivityFeed', () => ({
  useTeamActivityFeed: (_teamId: string, _enabled: boolean, _direction: string, kind: string) => ({
    tasks: kind === 'task' ? mocks.feed.tasks : [],
    messages: kind === 'message' ? mocks.feed.messages : [],
    isLoading: false,
    isLoadingMore: false,
    hasMore: false,
    loadMore: () => undefined,
    error: undefined,
  }),
}));

const allAssistants: TeamAssistant[] = [
  ['slot-lead', '总管', 'leader'],
  ['slot-alarm', '告警专家', 'teammate'],
  ['slot-verifier', '验证员', 'teammate'],
].map(([slot_id, assistant_name, role]) => ({
  slot_id,
  conversation_id: `c-${slot_id}`,
  role: role as TeamAssistant['role'],
  assistant_backend: 'aionrs',
  assistant_name,
  status: 'idle',
  context_reset: { supported: true, availability: 'ready' },
}));

let assistants = allAssistants;

vi.mock('@/renderer/pages/team/hooks/TeamTabsContext', () => ({
  useTeamTabs: () => ({ assistants, colorOf: (slotId?: string) => `var(--c-${slotId ?? 'none'})` }),
}));

vi.mock('@/renderer/pages/team/questions/TeamQuestionContext', () => ({
  useTeamQuestionContext: () => ({ questions: mocks.questions, reopen: mocks.reopen }),
}));

import TeamOverview from '@/renderer/pages/team/activity/Delivery/Overview';

const team = {
  id: 'team-1',
  user_id: 'u-1',
  name: 'Meter Experts',
  workspace: '',
  workspace_mode: 'shared',
  leader_assistant_id: 'slot-lead',
  assistants,
  created_at: 1000,
  updated_at: 1000,
} as TTeam;

const task = (over: Partial<ITeamTaskItem> & { id: string; subject: string }): ITeamTaskItem => ({
  team_id: 'team-1',
  status: 'completed',
  blocked_by: [],
  blocks: [],
  created_at: 1000,
  updated_at: 2000,
  ...over,
});

const verdict: ITeamMailboxMessage = {
  id: 'm-verdict',
  team_id: 'team-1',
  from_agent_id: 'slot-verifier',
  to_agent_id: 'slot-lead',
  msg_type: 'message',
  content: 'R1 status: passed\nconcerns:\n- Not run on the meter',
  files: [],
  read: true,
  created_at: 3000,
};

const confirmQuestion: ITeamUserQuestion = {
  id: 'q-r2',
  team_id: 'team-1',
  slot_id: 'slot-lead',
  conversation_id: 'c-slot-lead',
  questions: [
    { header: 'Display the counter', question: 'Show the counter on the display?', options: [{ label: 'Yes' }] },
  ],
  confirm_requirements: ['R2'],
  created_at: 4000,
};

const batch: ITeamBatchState = {
  id: 'b-1',
  team_id: 'team-1',
  status: 'active',
  max_concurrent_workers: 3,
  requirements: [
    {
      id: 'req-1',
      batch_id: 'b-1',
      key: 'R1',
      title: 'Tamper counter',
      stage: 'done',
      owner_slots: ['slot-alarm'],
      rework_cycles: 0,
      task_ids: ['t-change', 't-check'],
      confirmed_at: 900,
      confirmation_rounds: [
        {
          kind: 'confirm',
          picked: true,
          exchanges: [{ question: 'Count every tamper event?', answer: ['Yes, up to 255'] }],
          answered_at: 900,
        },
      ],
      created_at: 900,
      updated_at: 3000,
    },
  ],
  created_at: 900,
  updated_at: 3000,
};

beforeEach(() => {
  mocks.listBatches.mockResolvedValue([batch]);
  mocks.reviewRequirement.mockResolvedValue(undefined);
  mocks.sendMessage.mockResolvedValue({ queued: true });
  mocks.feed.tasks = [
    task({ id: 't-change', subject: '[R1] Count tamper events', owner: 'slot-alarm' }),
    task({
      id: 't-check',
      subject: '[R1] Check the tamper counter',
      owner: 'slot-verifier',
      created_at: 2500,
      updated_at: 3000,
    }),
  ];
  mocks.feed.messages = [verdict];
  mocks.questions = [confirmQuestion];
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderOverview = (onOpenMember = vi.fn(), slotWorkBySlot: Record<string, ITeamSlotWork> = {}) =>
  render(<TeamOverview team={team} slotWorkBySlot={slotWorkBySlot} reworkLimit={2} onOpenMember={onOpenMember} />);

const running = (slot_id: string): ITeamSlotWork => ({
  slot_id,
  role: 'teammate',
  state: 'running',
  queued_foreground_count: 0,
  queued_background_count: 0,
  active_turn_id: `turn-${slot_id}`,
  active_turn_started_at_ms: Date.now() - 60_000,
  active_turn_elapsed_ms: 60_000,
  active_turn_slow: null,
  active_turn_slow_threshold_ms: null,
  blocked_reason: null,
  team_run_id: null,
});

describe('TeamOverview', () => {
  it('lists what waits for the user and places each requirement in its stage', async () => {
    renderOverview();
    await waitFor(() => expect(screen.getAllByTestId('overview-inbox-entry')).toHaveLength(2));

    const entries = screen.getAllByTestId('overview-inbox-entry');
    expect(entries.map((entry) => entry.getAttribute('data-kind'))).toEqual(['accept', 'question']);

    const columns = screen.getAllByTestId('overview-column');
    const cardsIn = (stage: string) =>
      within(columns.find((column) => column.getAttribute('data-stage') === stage)!)
        .queryAllByTestId('overview-card')
        .map((card) => card.getAttribute('data-requirement'));
    expect(cardsIn('accept')).toEqual(['R1']);
    expect(cardsIn('confirm')).toEqual(['R2']);
    expect(screen.getAllByTestId('overview-member')).toHaveLength(3);
  });

  it('shows the confirmation, the steps and the concerns, and sends the acceptance', async () => {
    renderOverview();
    const detail = await screen.findByTestId('overview-detail');
    await waitFor(() => expect(detail.getAttribute('data-requirement')).toBe('R1'));
    expect(within(detail).getByText('Yes, up to 255')).toBeTruthy();
    expect(within(detail).getByText('Not run on the meter')).toBeTruthy();
    expect(within(detail).getByText('team.overview.verdict.concerns')).toBeTruthy();

    await userEvent.click(within(detail).getByRole('button', { name: 'team.overview.review.accept' }));
    expect(mocks.reviewRequirement).toHaveBeenCalledWith({
      team_id: 'team-1',
      key: 'R1',
      decision: 'accept',
      note: undefined,
    });
  });

  it('sends the requested changes to the lead with the user note', async () => {
    renderOverview();
    const detail = await screen.findByTestId('overview-detail');
    await waitFor(() => expect(within(detail).queryByTestId('overview-review')).toBeTruthy());
    await userEvent.click(within(detail).getByRole('button', { name: 'team.overview.review.changes' }));
    await userEvent.type(within(detail).getByRole('textbox'), 'Stop at 99');
    await userEvent.click(within(detail).getByRole('button', { name: 'team.overview.review.send' }));
    expect(mocks.reviewRequirement).toHaveBeenCalledWith({
      team_id: 'team-1',
      key: 'R1',
      decision: 'changes',
      note: 'Stop at 99',
    });
  });

  it('opens the confirmation question of a requirement and a member chat', async () => {
    const onOpenMember = vi.fn();
    renderOverview(onOpenMember);
    await waitFor(() => expect(screen.getAllByTestId('overview-card')).toHaveLength(2));
    const r2 = screen.getAllByTestId('overview-card').find((card) => card.getAttribute('data-requirement') === 'R2')!;
    await userEvent.click(r2);
    const detail = screen.getByTestId('overview-detail');
    expect(detail.getAttribute('data-requirement')).toBe('R2');
    await userEvent.click(within(detail).getByRole('button', { name: 'team.overview.inbox.answer' }));
    expect(mocks.reopen).toHaveBeenCalledWith(confirmQuestion);
    expect(onOpenMember).toHaveBeenCalledWith('slot-lead');

    const inboxQuestion = screen
      .getAllByTestId('overview-inbox-entry')
      .find((entry) => entry.getAttribute('data-kind') === 'question')!;
    await userEvent.click(within(inboxQuestion).getByRole('button', { name: 'team.overview.inbox.answer' }));
    expect(mocks.reopen).toHaveBeenCalledTimes(2);
    expect(onOpenMember).toHaveBeenCalledTimes(2);
    expect(onOpenMember).toHaveBeenLastCalledWith('slot-lead');

    const alarm = screen
      .getAllByTestId('overview-member')
      .find((row) => row.getAttribute('data-slot-id') === 'slot-alarm')!;
    await userEvent.click(within(alarm).getByRole('button', { name: 'team.overview.members.open' }));
    expect(onOpenMember).toHaveBeenLastCalledWith('slot-alarm');
  });

  it('shows the note the user sent back with apart from the confirmation rounds', async () => {
    const [requirement] = batch.requirements;
    mocks.listBatches.mockResolvedValue([
      {
        ...batch,
        requirements: [
          {
            ...requirement,
            reopened_at: 5000,
            confirmation_rounds: [
              ...(requirement.confirmation_rounds ?? []),
              {
                kind: 'review',
                picked: false,
                exchanges: [
                  { question: 'The user reviewed the finished change: what should change?', answer: ['Stop at 99'] },
                ],
                answered_at: 5000,
              },
            ],
          },
        ],
      },
    ]);
    renderOverview();
    // Sent back with no correction task yet, R1 is being changed again, so the user opens it.
    await waitFor(() => expect(screen.getAllByTestId('overview-card')).toHaveLength(2));
    const r1 = screen.getAllByTestId('overview-card').find((card) => card.getAttribute('data-requirement') === 'R1')!;
    expect(r1.closest('[data-testid="overview-column"]')?.getAttribute('data-stage')).toBe('implement');
    await userEvent.click(r1);
    const review = await screen.findByTestId('overview-review-round');
    expect(review.textContent).toContain('Stop at 99');
    expect(review.textContent).not.toContain('what should change');
  });

  it('says what a member does between tasks and leaves planning to the lead', async () => {
    // With a question open the lead would show as waiting for the user.
    mocks.questions = [];
    renderOverview(vi.fn(), { 'slot-lead': running('slot-lead'), 'slot-verifier': running('slot-verifier') });
    const row = (slot: string) =>
      screen.getAllByTestId('overview-member').find((entry) => entry.getAttribute('data-slot-id') === slot)!;
    await waitFor(() => expect(row('slot-lead').textContent).toContain('team.overview.doing.plan'));
    expect(row('slot-verifier').textContent).toContain('team.overview.doing.reply');
    expect(row('slot-verifier').textContent).not.toContain('team.overview.doing.plan');
  });

  it('says the check step is skipped when the team has no verifier', async () => {
    const openR2 = async () => {
      await waitFor(() => expect(screen.getAllByTestId('overview-card')).toHaveLength(2));
      const r2 = screen.getAllByTestId('overview-card').find((card) => card.getAttribute('data-requirement') === 'R2')!;
      await userEvent.click(r2);
      return screen.findByTestId('overview-detail');
    };
    renderOverview();
    let detail = await openR2();
    expect(detail.textContent).toContain('team.overview.verdict.none');
    cleanup();

    assistants = allAssistants.filter((assistant) => assistant.slot_id !== 'slot-verifier');
    try {
      renderOverview();
      detail = await openR2();
      expect(detail.getAttribute('data-requirement')).toBe('R2');
      expect(detail.textContent).toContain('team.overview.verdict.noVerifier');
      expect(detail.textContent).not.toContain('team.overview.verdict.none');
    } finally {
      assistants = allAssistants;
    }
  });

  it('sends a new requirement to the lead', async () => {
    renderOverview();
    const composer = screen.getByTestId('overview-composer');
    await userEvent.type(within(composer).getByRole('textbox'), 'Add a low battery alarm');
    await userEvent.click(within(composer).getByRole('button', { name: 'team.overview.composer.send' }));
    expect(mocks.sendMessage).toHaveBeenCalledWith({ team_id: 'team-1', input: 'Add a low battery alarm' });
  });

  it('filters by stage, switches between list and board views, and collapses the detail panel', async () => {
    localStorage.clear();
    renderOverview();
    await waitFor(() => expect(screen.getAllByTestId('overview-card')).toHaveLength(2));

    // Filter to an empty stage shows the stage empty state.
    const stageBar = screen.getByTestId('overview-stage-bar');
    await userEvent.click(within(stageBar).getByText('team.overview.stage.evaluate'));
    expect(screen.getByText('team.overview.board.stageEmpty')).toBeTruthy();

    // Clear filter by clicking "All", then switch to board view.
    await userEvent.click(within(stageBar).getByText('team.overview.board.all'));
    expect(screen.getAllByTestId('overview-card')).toHaveLength(2);
    await userEvent.click(
      within(screen.getByTestId('overview-view-switch')).getByText('team.overview.board.viewBoard')
    );
    expect(localStorage.getItem('team.overview.boardView')).toBe('board');
    expect(screen.getAllByTestId('overview-card')).toHaveLength(2);

    // Collapse the right inspector, then click a card to reopen it.
    await userEvent.click(screen.getByTestId('overview-toggle-detail'));
    expect(screen.queryByTestId('overview-detail')).toBeNull();
    const r2 = screen.getAllByTestId('overview-card').find((card) => card.getAttribute('data-requirement') === 'R2')!;
    await userEvent.click(r2);
    expect(screen.getByTestId('overview-detail').getAttribute('data-requirement')).toBe('R2');
    localStorage.clear();
  });

  it('opens the requirement a todo link names, and again only on a new request', async () => {
    const view = (focusRequirement: { key: string; nonce: number }) => (
      <TeamOverview
        team={team}
        slotWorkBySlot={{}}
        reworkLimit={2}
        focusRequirement={focusRequirement}
        onOpenMember={vi.fn()}
      />
    );
    const { rerender } = render(view({ key: 'r2', nonce: 1 }));
    await waitFor(() => expect(screen.getAllByTestId('overview-card')).toHaveLength(2));
    expect(screen.getByTestId('overview-detail').getAttribute('data-requirement')).toBe('R2');

    // The user picks another card; the same request does not take it back.
    const r1 = screen.getAllByTestId('overview-card').find((card) => card.getAttribute('data-requirement') === 'R1')!;
    await userEvent.click(r1);
    rerender(view({ key: 'R2', nonce: 1 }));
    expect(screen.getByTestId('overview-detail').getAttribute('data-requirement')).toBe('R1');

    // A new request (new nonce) selects the card again.
    rerender(view({ key: 'R2', nonce: 2 }));
    await waitFor(() => expect(screen.getByTestId('overview-detail').getAttribute('data-requirement')).toBe('R2'));
  });

  it('clears an unsent revision draft when switching to another requirement', async () => {
    renderOverview();
    await waitFor(() => expect(screen.getAllByTestId('overview-card')).toHaveLength(2));

    // Open R1 (accept stage) and start typing a changes-requested draft.
    const r1 = screen.getAllByTestId('overview-card').find((card) => card.getAttribute('data-requirement') === 'R1')!;
    await userEvent.click(r1);
    const review = await screen.findByTestId('overview-review');
    await userEvent.click(within(review).getByRole('button', { name: 'team.overview.review.changes' }));
    const draft = within(review).getByPlaceholderText('team.overview.review.changesPlaceholder');
    await userEvent.type(draft, 'Fix edge case on R1');
    expect((draft as HTMLTextAreaElement).value).toBe('Fix edge case on R1');

    // Switch to R2 and back to R1: the unsent draft and form state must be reset.
    const r2 = screen.getAllByTestId('overview-card').find((card) => card.getAttribute('data-requirement') === 'R2')!;
    await userEvent.click(r2);
    expect(screen.getByTestId('overview-detail').getAttribute('data-requirement')).toBe('R2');

    await userEvent.click(r1);
    const reviewAgain = await screen.findByTestId('overview-review');
    expect(within(reviewAgain).queryByPlaceholderText('team.overview.review.changesPlaceholder')).toBeNull();
    await userEvent.click(within(reviewAgain).getByRole('button', { name: 'team.overview.review.changes' }));
    expect(
      (within(reviewAgain).getByPlaceholderText('team.overview.review.changesPlaceholder') as HTMLTextAreaElement).value
    ).toBe('');
  });
});
