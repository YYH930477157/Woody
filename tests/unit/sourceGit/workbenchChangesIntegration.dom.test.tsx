/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SourceGitWorkbench,
  requestSourceGitNavigation,
  resetSourceGitNavStoreForTest,
} from '@/renderer/pages/sourceGit';

const HEAD_SHA = 'a'.repeat(40);
const PARENT_SHA = 'b'.repeat(40);

const api = vi.hoisted(() => ({
  runtime: vi.fn(),
  workingTreeStatus: vi.fn(),
  workingTreeDiff: vi.fn(),
  refs: vi.fn(),
  history: vi.fn(),
  details: vi.fn(),
  diff: vi.fn(),
  fileHistory: vi.fn(),
  blame: vi.fn(),
  operate: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => true,
}));

vi.mock('@renderer/pages/conversation/Preview', () => ({
  usePreviewContext: () => ({ openPreview: vi.fn() }),
}));

vi.mock('@renderer/pages/conversation/SourceControl/scmTransport', () => ({
  initScmRuntime: vi.fn(),
}));

const scmMock = vi.hoisted(() => ({ statusSeq: 1 }));

vi.mock('@renderer/pages/conversation/SourceControl/scmStore', () => ({
  openScmProject: vi.fn(),
  setSelectedRepo: vi.fn(),
  refreshRepo: vi.fn(),
  useScm: () => ({
    projectId: 'proj-1',
    repositories: [
      {
        repo_id: 'repo-1',
        provider_id: 'git',
        label: 'AionUI2',
        pe_name: 'AionUI2',
        root: { pe_id: 'pe-1', relative_path: '' },
        head: { name: 'main', detached: false },
      },
    ],
    statuses: { 'repo-1': { seq: scmMock.statusSeq, resources: [] } },
    loadState: 'ready',
    discoveryFailures: [],
    selectedRepoId: 'repo-1',
    selectedResource: null,
    actionBusy: false,
    actionReport: null,
  }),
}));

vi.mock('@renderer/pages/conversation/SourceControl/scmUiStore', () => ({
  setScmSelectedRepo: vi.fn(),
  useScmUi: () => ({ projectId: 'proj-1', selectedRepoId: 'repo-1' }),
}));

vi.mock('@renderer/pages/conversation/SourceControl/Workbench/Operations/TeamWorktreeBar', () => ({
  TeamWorktreeBar: () => null,
}));

vi.mock('@renderer/pages/conversation/SourceControl/Workbench/Storage/LocalHistory', () => ({
  LocalHistory: () => <div data-testid='mock-local-history' />,
}));

vi.mock('@renderer/pages/conversation/SourceControl/Workbench/Merge/ConflictEditor', () => ({
  ConflictEditor: () => <div data-testid='mock-conflict-editor' />,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    project: {
      get: {
        invoke: vi.fn(async () => ({
          project_id: 'proj-1',
          name: 'P',
          explorer: { workspace_pe_id: 'pe-1', entries: [] },
        })),
      },
    },
    sourceControl: {
      workflowProgress: { on: () => () => {} },
    },
    staticScan: {
      getProjectConfig: { invoke: vi.fn(async () => ({})) },
    },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  gitWorkbench: {
    operationProgress: { on: () => () => {} },
    runtime: { invoke: (...args: unknown[]) => api.runtime(...args) },
    workingTreeStatus: { invoke: (...args: unknown[]) => api.workingTreeStatus(...args) },
    workingTreeDiff: { invoke: (...args: unknown[]) => api.workingTreeDiff(...args) },
    workingTreeStage: { invoke: vi.fn(async () => {}) },
    workingTreeUnstage: { invoke: vi.fn(async () => {}) },
    workingTreeDiscard: { invoke: vi.fn(async () => {}) },
    workingTreeApplyHunk: { invoke: vi.fn(async () => {}) },
    workingTreeCommit: { invoke: vi.fn(async () => ({ hash: HEAD_SHA, output: '' })) },
    refs: { invoke: (...args: unknown[]) => api.refs(...args) },
    history: { invoke: (...args: unknown[]) => api.history(...args) },
    details: { invoke: (...args: unknown[]) => api.details(...args) },
    diff: { invoke: (...args: unknown[]) => api.diff(...args) },
    fileHistory: { invoke: (...args: unknown[]) => api.fileHistory(...args) },
    blame: { invoke: (...args: unknown[]) => api.blame(...args) },
    operate: { invoke: (...args: unknown[]) => api.operate(...args) },
    cancel: { invoke: vi.fn(async () => ({ cancelled: true })) },
  },
}));

describe('SourceGitWorkbench integration', () => {
  beforeEach(() => {
    resetSourceGitNavStoreForTest();
    api.runtime.mockResolvedValue({ available: true, capabilities: { updateRefs: true, memoryHistoryEdit: true } });
    api.workingTreeStatus.mockResolvedValue({
      head: HEAD_SHA,
      branch: 'main',
      upstream: 'origin/main',
      ahead: 1,
      behind: 0,
      detached: false,
      operation: null,
      staged: [],
      unstaged: [
        {
          path: 'src/index.ts',
          xy: ' M',
          indexStatus: '',
          worktreeStatus: 'M',
          conflicted: false,
          untracked: false,
        },
      ],
      conflicted: [],
    });
    api.workingTreeDiff.mockResolvedValue({
      patch:
        'diff --git a/src/index.ts b/src/index.ts\n--- a/src/index.ts\n+++ b/src/index.ts\n@@ -1,1 +1,1 @@\n-a\n+b\n',
      binary: false,
    });
    api.refs.mockResolvedValue([
      { fullName: 'refs/heads/main', name: 'main', type: 'local', hash: HEAD_SHA, current: true, ahead: 1, behind: 0 },
      {
        fullName: 'refs/heads/feat/ui',
        name: 'feat/ui',
        type: 'local',
        hash: PARENT_SHA,
        current: false,
        ahead: 0,
        behind: 0,
      },
    ]);
    api.history.mockResolvedValue({
      commits: [
        {
          hash: HEAD_SHA,
          parents: [PARENT_SHA],
          authorName: 'Alice',
          authorEmail: 'a@test.io',
          authorDate: 1700000000,
          committerName: 'Alice',
          committerEmail: 'a@test.io',
          commitDate: 1700000000,
          refs: ['HEAD', 'main'],
          subject: 'feat: port SourceGit workbench',
        },
      ],
      hasMore: false,
      nextSkip: 1,
    });
    api.details.mockResolvedValue({ hash: HEAD_SHA, body: 'feat: port SourceGit workbench', files: [] });
    api.diff.mockResolvedValue({ patch: '', binary: false });
    api.fileHistory.mockResolvedValue({ commits: [], hasMore: false, nextSkip: 0 });
    api.blame.mockResolvedValue([
      {
        line: 1,
        hash: HEAD_SHA,
        committed: true,
        author: 'Alice',
        authorTime: 1700000000,
        content: 'export const ok = 1;',
      },
    ]);
    api.operate.mockImplementation(async ({ request }: { request: { kind: string } }) => {
      if (request.kind === 'remote.list')
        return {
          state: 'complete',
          output: '',
          data: { remotes: [{ name: 'origin', fetchUrl: 'https://x/r.git', pushUrl: 'https://x/r.git' }] },
        };
      if (request.kind === 'stash.list') return { state: 'complete', output: '', data: { stashes: [] } };
      if (request.kind === 'worktree.list') return { state: 'complete', output: '', data: { worktrees: [] } };
      return { state: 'complete', output: '', data: {} };
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('switches across Commits, Working Copy, Stashes/Local History, and consumes Explorer Blame navigation', async () => {
    render(<SourceGitWorkbench projectId='proj-1' repoPaths={{ 'pe-1': 'e:/repo' }} />);

    expect(await screen.findByTestId(`sourcegit-commit-row-${HEAD_SHA.slice(0, 7)}`)).toHaveTextContent(
      'feat: port SourceGit workbench'
    );
    expect(screen.getByTestId('sourcegit-working-copy-row')).toBeInTheDocument();

    // Switch to Local Changes via sidebar
    fireEvent.click(screen.getByTestId('sourcegit-nav-changes'));
    expect(await screen.findByTestId('sourcegit-working-copy-view')).toBeInTheDocument();
    expect(screen.getByTestId('sourcegit-commit-box')).toBeInTheDocument();

    // Switch to Stashes & History
    fireEvent.click(screen.getByTestId('sourcegit-nav-stashes'));
    expect(await screen.findByTestId('sourcegit-stashes-view')).toBeInTheDocument();

    // Trigger cross-panel Explorer right-click Git Blame navigation
    act(() => {
      requestSourceGitNavigation({
        projectId: 'proj-1',
        repoId: 'repo-1',
        peId: 'pe-1',
        kind: 'fileBlame',
        filePath: 'src/index.ts',
      });
    });

    expect(await screen.findByTestId('sourcegit-file-blame-view')).toBeInTheDocument();
    expect(screen.getByTestId('sourcegit-inspector-path')).toHaveTextContent('src/index.ts');
    await waitFor(() => {
      expect(screen.getByText('export const ok = 1;')).toBeInTheDocument();
    });

    // Toggle sidebar collapse and expand
    expect(screen.getByTestId('sourcegit-sidebar')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sourcegit-btn-toggle-sidebar'));
    expect(screen.queryByTestId('sourcegit-sidebar')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sourcegit-btn-toggle-sidebar'));
    expect(screen.getByTestId('sourcegit-sidebar')).toBeInTheDocument();

    // Jump straight into Woody Checked Commit mode via navigation request
    act(() => {
      requestSourceGitNavigation({
        projectId: 'proj-1',
        repoId: 'repo-1',
        kind: 'openView',
        view: 'changes',
        commitMode: 'woody',
      });
    });
    expect(await screen.findByText('conversation.explorer.scm.commit.generate')).toBeInTheDocument();
  });

  it('keeps pull failure banner visible across subsequent SCM status refreshes until closed', async () => {
    scmMock.statusSeq = 1;
    api.refs.mockResolvedValue([
      { fullName: 'refs/heads/main', name: 'main', type: 'local', hash: HEAD_SHA, current: true, ahead: 1, behind: 0 },
      {
        fullName: 'refs/remotes/origin/main',
        name: 'origin/main',
        type: 'remote',
        hash: PARENT_SHA,
        current: false,
        ahead: 0,
        behind: 0,
      },
    ]);
    api.operate.mockImplementation(async ({ request }: { request: { kind: string } }) => {
      if (request.kind === 'remote.list') {
        return {
          state: 'complete',
          output: '',
          data: { remotes: [{ name: 'origin', fetchUrl: 'https://x/r.git', pushUrl: 'https://x/r.git' }] },
        };
      }
      if (request.kind === 'stash.list') return { state: 'complete', output: '', data: { stashes: [] } };
      if (request.kind === 'worktree.list') return { state: 'complete', output: '', data: { worktrees: [] } };
      if (request.kind === 'pull') {
        return { state: 'error', output: 'fatal: Not possible to fast-forward, aborting.' };
      }
      return { state: 'complete', output: '', data: {} };
    });

    const { rerender } = render(<SourceGitWorkbench projectId='proj-1' repoPaths={{ 'pe-1': 'e:/repo' }} />);
    await screen.findByTestId(`sourcegit-commit-row-${HEAD_SHA.slice(0, 7)}`);
    await waitFor(() => expect(screen.getByTestId('sourcegit-btn-pull')).not.toBeDisabled());

    // Open Pull dialog and confirm default ff-only pull
    fireEvent.click(screen.getByTestId('sourcegit-btn-pull'));
    fireEvent.click(await screen.findByRole('button', { name: 'sourceGit.syncDialog.pullTitle' }));

    expect(await screen.findByTestId('sourcegit-operation-outcome')).toHaveTextContent(
      'fatal: Not possible to fast-forward, aborting.'
    );
    expect(api.operate).toHaveBeenCalledWith(
      expect.objectContaining({
        request: expect.objectContaining({
          kind: 'pull',
          remote: 'origin',
          branch: 'main',
          remoteBranch: 'main',
          strategy: 'ff-only',
        }),
      })
    );

    // Simulate async refreshRepo() bumping scm statusSeq ~1s later
    scmMock.statusSeq = 2;
    rerender(<SourceGitWorkbench projectId='proj-1' repoPaths={{ 'pe-1': 'e:/repo' }} />);

    // Error banner must remain visible rather than auto-dismissing
    await waitFor(() => {
      expect(screen.getByTestId('sourcegit-operation-outcome')).toHaveTextContent(
        'fatal: Not possible to fast-forward, aborting.'
      );
    });
  });
});
