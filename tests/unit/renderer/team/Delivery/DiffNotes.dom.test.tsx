/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GitCommitDiff, GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type { DeliveryItem } from '@/renderer/pages/team/activity/Delivery/deliveryGrouping';
import type { OverviewCard, OverviewStage } from '@/renderer/pages/team/activity/Delivery/Overview/overviewModel';

type ConfirmConfig = {
  title?: React.ReactNode;
  content?: React.ReactNode;
  onOk?: () => Promise<unknown> | void;
  onCancel?: () => void;
};

const mocks = vi.hoisted(() => ({
  reviewRequirement: vi.fn(),
  compare: vi.fn(),
  modalConfirm: vi.fn(),
  messageSuccess: vi.fn(),
  messageError: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      reviewRequirement: { invoke: mocks.reviewRequirement },
    },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  gitWorkbench: {
    compare: { invoke: mocks.compare },
  },
}));

vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  return {
    ...actual,
    Message: { success: mocks.messageSuccess, error: mocks.messageError },
    Modal: { ...actual.Modal, confirm: mocks.modalConfirm },
  };
});

vi.mock('@renderer/utils/platform', () => ({ isElectronDesktop: () => true }));
vi.mock('@renderer/pages/conversation/SourceControl/scmStore', () => ({
  openScmProject: vi.fn(() => Promise.resolve()),
  useScm: () => ({ projectId: null, repositories: [], selectedRepoId: null }),
}));
vi.mock('@renderer/pages/conversation/SourceControl/scmTransport', () => ({ initScmRuntime: vi.fn() }));
vi.mock('@renderer/pages/conversation/SourceControl/scmUiStore', () => ({
  useScmUi: () => ({ projectId: null, selectedRepoId: null }),
}));

import RequirementDetail from '@/renderer/pages/team/activity/Delivery/Overview/RequirementDetail';

const gitScope: GitWorkbenchScope = { projectId: 'proj-1', peId: 'pe-1', relativePath: '.' };

const PATCH_BY_FILE: Record<string, GitCommitDiff> = {
  'src/a.ts': {
    binary: false,
    patch: [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -10,3 +10,4 @@',
      ' const min = 0;',
      '-const limit = 100;',
      '+const limit = 255;',
      '+const warn = 200;',
      ' return limit;',
      '',
    ].join('\n'),
  },
  'src/b.ts': {
    binary: false,
    patch: [
      'diff --git a/src/b.ts b/src/b.ts',
      '--- a/src/b.ts',
      '+++ b/src/b.ts',
      '@@ -4,3 +4,2 @@',
      ' function readValue() {',
      '-  return oldVal;',
      '   return nextVal;',
      '',
    ].join('\n'),
  },
};

function makeCard(
  over: { key?: string; stage?: OverviewStage; filesChanged?: string[]; failed?: boolean } = {}
): OverviewCard {
  const key = over.key ?? 'R1';
  const stage = over.stage ?? 'accept';
  const item: DeliveryItem = {
    key,
    badge: key,
    title: 'Tamper counter',
    stage: stage === 'accept' || stage === 'done' ? 'done' : 'implementing',
    tasks: [],
    messages: [],
    questions: [],
    owners: [],
    reworkCycles: 0,
    confirmationRounds: [],
    verification: { checkedCount: 1, uncheckedCount: 0, status: 'passed', concerns: [] },
    filesChanged: over.filesChanged ?? ['src/a.ts', 'src/b.ts'],
    resourceLocks: [],
    violations: [],
    createdAt: 1000,
    updatedAt: 2000,
  };
  return {
    item,
    stage,
    waiting: stage === 'accept',
    failed: over.failed ?? false,
    unplanned: false,
  };
}

function renderDetail(card: OverviewCard = makeCard()) {
  return render(
    <RequirementDetail
      teamId='team-1'
      card={card}
      nameOf={(slotId) => slotId}
      isVerifier={() => false}
      hasVerifier={true}
      gitScope={gitScope}
      onOpenMember={vi.fn()}
    />
  );
}

async function openFileDiff(user: ReturnType<typeof userEvent.setup>, file: string): Promise<HTMLElement> {
  await user.click(screen.getByText(file));
  await waitFor(() => {
    const el = document.querySelector(`[data-testid="overview-file-diff"][data-file="${file}"]`);
    expect(el).toBeTruthy();
  });
  return document.querySelector(`[data-testid="overview-file-diff"][data-file="${file}"]`) as HTMLElement;
}

function findDiffLine(diffEl: HTMLElement, kind: string, lineNumber: number): HTMLElement {
  const match = within(diffEl)
    .getAllByTestId('diff-line')
    .find((el) => el.getAttribute('data-kind') === kind && el.getAttribute('data-line') === String(lineNumber));
  if (!match) {
    throw new Error(`Expected diff line ${kind}:${lineNumber}`);
  }
  return match;
}

beforeEach(() => {
  localStorage.clear();
  mocks.reviewRequirement.mockResolvedValue(undefined);
  mocks.modalConfirm.mockReturnValue({ close: vi.fn(), update: vi.fn() });
  mocks.compare.mockImplementation(({ request }: { request: { file: string } }) =>
    Promise.resolve(PATCH_BY_FILE[request.file] ?? { binary: false, patch: '' })
  );
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe('RequirementDetail diff line notes', () => {
  it('adds, edits, and deletes notes with shortcuts and supports multiple notes per line', async () => {
    const user = userEvent.setup();
    renderDetail();

    const diff = await openFileDiff(user, 'src/a.ts');
    const addedLine = findDiffLine(diff, 'added', 11);
    const removedLine = findDiffLine(diff, 'removed', 11);
    expect(within(addedLine).getByTestId('diff-line-gutter').textContent).toContain('11');
    expect(within(removedLine).getByTestId('diff-line-gutter').textContent).toContain('11');

    // Open inline editor and cancel with Escape.
    await user.click(within(addedLine).getByTestId('diff-line-add-note'));
    const cancelledEditor = screen.getByTestId('diff-note-editor');
    await user.type(within(cancelledEditor).getByRole('textbox'), 'Discard me');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('diff-note-editor')).toBeNull();
    expect(screen.queryAllByTestId('diff-note-card')).toHaveLength(0);

    // Add first note with Save button.
    await user.click(within(addedLine).getByTestId('diff-line-add-note'));
    const editor = screen.getByTestId('diff-note-editor');
    await user.type(within(editor).getByRole('textbox'), 'Cap at 99');
    await user.click(within(editor).getByRole('button', { name: 'team.overview.diffNotes.save' }));

    expect(screen.getAllByTestId('diff-note-card')).toHaveLength(1);
    expect(screen.getByTestId('diff-note-card').textContent).toContain('src/a.ts:11');
    expect(screen.getByTestId('diff-note-card').textContent).toContain('Cap at 99');
    expect(screen.getByTestId('overview-diff-notes-count').textContent).toBe(
      'team.overview.diffNotes.count:{"count":1}'
    );

    // Add a second note on the same line using Ctrl+Enter.
    await user.click(within(addedLine).getByTestId('diff-line-add-note'));
    const secondEditor = screen.getByTestId('diff-note-editor');
    await user.type(within(secondEditor).getByRole('textbox'), 'Add unit test');
    await user.keyboard('{Control>}{Enter}{/Control}');

    const cards = screen.getAllByTestId('diff-note-card');
    expect(cards).toHaveLength(2);
    expect(screen.getByTestId('overview-diff-notes-count').textContent).toBe(
      'team.overview.diffNotes.count:{"count":2}'
    );

    // Edit the first note and delete the second note.
    await user.click(within(cards[0]).getByTestId('diff-note-edit'));
    const editBox = within(screen.getByTestId('diff-note-editor')).getByRole('textbox');
    await user.clear(editBox);
    await user.type(editBox, 'Cap at 50');
    await user.click(
      within(screen.getByTestId('diff-note-editor')).getByRole('button', { name: 'team.overview.diffNotes.save' })
    );

    const updatedCards = screen.getAllByTestId('diff-note-card');
    expect(updatedCards[0].textContent).toContain('Cap at 50');

    await user.click(within(updatedCards[1]).getByTestId('diff-note-delete'));
    expect(screen.getAllByTestId('diff-note-card')).toHaveLength(1);
    expect(screen.getByTestId('overview-diff-notes-count').textContent).toBe(
      'team.overview.diffNotes.count:{"count":1}'
    );
  });

  it('persists line notes in localStorage across remounts and ignores corrupted storage', async () => {
    const user = userEvent.setup();
    const { unmount } = renderDetail();

    const diff = await openFileDiff(user, 'src/a.ts');
    const addedLine = findDiffLine(diff, 'added', 11);
    await user.click(within(addedLine).getByTestId('diff-line-add-note'));
    const editor = screen.getByTestId('diff-note-editor');
    await user.type(within(editor).getByRole('textbox'), 'Survives remount');
    await user.click(within(editor).getByRole('button', { name: 'team.overview.diffNotes.save' }));

    const raw = localStorage.getItem('team-diff-notes:team-1:R1');
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!)).toEqual([
      expect.objectContaining({
        file: 'src/a.ts',
        side: 'added',
        line: 11,
        code: 'const limit = 255;',
        text: 'Survives remount',
      }),
    ]);

    unmount();

    const remounted = renderDetail();
    expect(screen.getByTestId('overview-diff-notes-count').textContent).toBe(
      'team.overview.diffNotes.count:{"count":1}'
    );
    await openFileDiff(user, 'src/a.ts');
    expect(screen.getByTestId('diff-note-card').textContent).toContain('Survives remount');
    remounted.unmount();

    // Corrupted localStorage falls back cleanly to an empty note list.
    localStorage.setItem('team-diff-notes:team-1:R1', '{not-valid-json');
    renderDetail();
    expect(screen.queryByTestId('overview-diff-notes-count')).toBeNull();
  });

  it('composes notes in file order for reviewRequirement and clears them after send', async () => {
    const user = userEvent.setup();
    renderDetail();

    // Add a note to src/b.ts first, then src/a.ts, to verify fileOrder grouping (a before b).
    const diffB = await openFileDiff(user, 'src/b.ts');
    await user.click(within(findDiffLine(diffB, 'removed', 5)).getByTestId('diff-line-add-note'));
    await user.type(within(screen.getByTestId('diff-note-editor')).getByRole('textbox'), 'Keep fallback');
    await user.click(
      within(screen.getByTestId('diff-note-editor')).getByRole('button', { name: 'team.overview.diffNotes.save' })
    );

    const diffA = await openFileDiff(user, 'src/a.ts');
    await user.click(within(findDiffLine(diffA, 'added', 11)).getByTestId('diff-line-add-note'));
    await user.type(within(screen.getByTestId('diff-note-editor')).getByRole('textbox'), 'Cap at 99');
    await user.click(
      within(screen.getByTestId('diff-note-editor')).getByRole('button', { name: 'team.overview.diffNotes.save' })
    );

    const review = screen.getByTestId('overview-review');
    await user.click(within(review).getByRole('button', { name: 'team.overview.review.changes' }));

    // Send is already enabled with notes even before typing a summary.
    const sendButton = within(review).getByRole('button', { name: 'team.overview.review.send' });
    expect(sendButton).not.toBeDisabled();

    await user.type(within(review).getByPlaceholderText('team.overview.review.changesPlaceholder'), 'Fix both issues');
    await user.click(sendButton);

    await waitFor(() =>
      expect(mocks.reviewRequirement).toHaveBeenCalledWith({
        team_id: 'team-1',
        key: 'R1',
        decision: 'changes',
        note: [
          'Fix both issues',
          '',
          'team.overview.diffNotes.heading',
          '1. src/a.ts:11 (team.overview.diffNotes.side.added)',
          '   > const limit = 255;',
          '   Cap at 99',
          '2. src/b.ts:5 (team.overview.diffNotes.side.removed)',
          '   > return oldVal;',
          '   Keep fallback',
        ].join('\n'),
      })
    );

    await waitFor(() => expect(screen.queryByTestId('overview-diff-notes-count')).toBeNull());
    expect(screen.queryAllByTestId('diff-note-card')).toHaveLength(0);
    expect(localStorage.getItem('team-diff-notes:team-1:R1')).toBeNull();
  });

  it('sends line notes without a leading blank line when the summary textarea is empty', async () => {
    const user = userEvent.setup();
    renderDetail();

    const diff = await openFileDiff(user, 'src/a.ts');
    await user.click(within(findDiffLine(diff, 'added', 11)).getByTestId('diff-line-add-note'));
    await user.type(within(screen.getByTestId('diff-note-editor')).getByRole('textbox'), 'Cap at 99');
    await user.click(
      within(screen.getByTestId('diff-note-editor')).getByRole('button', { name: 'team.overview.diffNotes.save' })
    );

    const review = screen.getByTestId('overview-review');
    await user.click(within(review).getByRole('button', { name: 'team.overview.review.changes' }));
    await user.click(within(review).getByRole('button', { name: 'team.overview.review.send' }));

    await waitFor(() =>
      expect(mocks.reviewRequirement).toHaveBeenCalledWith({
        team_id: 'team-1',
        key: 'R1',
        decision: 'changes',
        note: [
          'team.overview.diffNotes.heading',
          '1. src/a.ts:11 (team.overview.diffNotes.side.added)',
          '   > const limit = 255;',
          '   Cap at 99',
        ].join('\n'),
      })
    );
  });

  it('keeps notes intact if sending requested changes fails', async () => {
    mocks.reviewRequirement.mockRejectedValueOnce(new Error('ipc failed'));
    const user = userEvent.setup();
    renderDetail();

    const diff = await openFileDiff(user, 'src/a.ts');
    await user.click(within(findDiffLine(diff, 'added', 11)).getByTestId('diff-line-add-note'));
    await user.type(within(screen.getByTestId('diff-note-editor')).getByRole('textbox'), 'Do not lose this');
    await user.click(
      within(screen.getByTestId('diff-note-editor')).getByRole('button', { name: 'team.overview.diffNotes.save' })
    );

    const review = screen.getByTestId('overview-review');
    await user.click(within(review).getByRole('button', { name: 'team.overview.review.changes' }));
    await user.click(within(review).getByRole('button', { name: 'team.overview.review.send' }));

    await waitFor(() => expect(mocks.messageError).toHaveBeenCalled());
    expect(screen.getAllByTestId('diff-note-card')).toHaveLength(1);
    expect(localStorage.getItem('team-diff-notes:team-1:R1')).toContain('Do not lose this');
  });

  it('asks for confirmation before accepting when pending notes exist and clears notes only on confirm', async () => {
    const user = userEvent.setup();
    renderDetail();

    const diff = await openFileDiff(user, 'src/a.ts');
    await user.click(within(findDiffLine(diff, 'added', 11)).getByTestId('diff-line-add-note'));
    await user.type(within(screen.getByTestId('diff-note-editor')).getByRole('textbox'), 'Pending note');
    await user.click(
      within(screen.getByTestId('diff-note-editor')).getByRole('button', { name: 'team.overview.diffNotes.save' })
    );

    const review = screen.getByTestId('overview-review');
    await user.click(within(review).getByRole('button', { name: 'team.overview.review.accept' }));

    expect(mocks.modalConfirm).toHaveBeenCalledTimes(1);
    const confirmConfig = mocks.modalConfirm.mock.calls[0][0] as ConfirmConfig;
    expect(confirmConfig.title).toBe('team.overview.diffNotes.acceptConfirmTitle:{"count":1}');
    expect(confirmConfig.content).toBe('team.overview.diffNotes.acceptConfirmContent:{"count":1,"key":"R1"}');

    // Cancelling does not call reviewRequirement and keeps the note.
    confirmConfig.onCancel?.();
    expect(mocks.reviewRequirement).not.toHaveBeenCalled();
    expect(localStorage.getItem('team-diff-notes:team-1:R1')).toContain('Pending note');

    // Confirming accepts the requirement and clears the notes.
    await act(async () => {
      await confirmConfig.onOk?.();
    });

    expect(mocks.reviewRequirement).toHaveBeenCalledWith({
      team_id: 'team-1',
      key: 'R1',
      decision: 'accept',
      note: undefined,
    });
    expect(screen.queryByTestId('overview-diff-notes-count')).toBeNull();
    expect(localStorage.getItem('team-diff-notes:team-1:R1')).toBeNull();
  });

  it('renders line numbers read-only with no add button when the requirement does not await acceptance', async () => {
    const user = userEvent.setup();
    const { rerender } = renderDetail(makeCard({ stage: 'implement' }));

    const diff = await openFileDiff(user, 'src/a.ts');
    expect(within(diff).getAllByTestId('diff-line').length).toBeGreaterThan(0);
    expect(within(diff).queryAllByTestId('diff-line-add-note')).toHaveLength(0);
    expect(screen.queryByTestId('overview-review')).toBeNull();

    rerender(
      <RequirementDetail
        teamId='team-1'
        card={makeCard({ stage: 'done' })}
        nameOf={(slotId) => slotId}
        isVerifier={() => false}
        hasVerifier={true}
        gitScope={gitScope}
        onOpenMember={vi.fn()}
      />
    );
    expect(screen.queryAllByTestId('diff-line-add-note')).toHaveLength(0);
    expect(screen.queryByTestId('overview-review')).toBeNull();
  });
});
