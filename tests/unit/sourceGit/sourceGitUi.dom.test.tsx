/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HunkDiffViewer } from '@/renderer/pages/sourceGit/shared/HunkDiffViewer';
import { CompactGitPanel } from '@/renderer/pages/sourceGit/shared/CompactGitPanel';
import { resetSourceGitNavStoreForTest, useSourceGitNav } from '@/renderer/pages/sourceGit/store';

const mocks = vi.hoisted(() => ({
  openPreview: vi.fn(),
  toggleMaximized: vi.fn(),
  isMaximized: false,
  workingTreeStatus: vi.fn(),
  refs: vi.fn(),
  operate: vi.fn(),
  scmState: {
    projectId: 'p1',
    repositories: [
      {
        repo_id: 'r1',
        provider_id: 'git',
        label: 'AionUI2',
        pe_name: 'AionUI2',
        root: { pe_id: 'pe1', relative_path: '' },
        head: { name: 'main', detached: false },
      },
    ],
    statuses: {},
    loadState: 'ready' as const,
    discoveryFailures: [],
    selectedRepoId: 'r1',
    selectedResource: null,
    actionBusy: false,
    actionReport: null,
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => true,
}));

vi.mock('@renderer/pages/conversation/Preview', () => ({
  usePreviewContext: () => ({
    openPreview: mocks.openPreview,
    isMaximized: mocks.isMaximized,
    toggleMaximized: mocks.toggleMaximized,
  }),
}));

vi.mock('@renderer/pages/conversation/SourceControl/scmTransport', () => ({
  initScmRuntime: vi.fn(),
}));

vi.mock('@renderer/pages/conversation/SourceControl/scmStore', () => ({
  openScmProject: vi.fn(),
  setSelectedRepo: vi.fn(),
  refreshRepo: vi.fn(),
  useScm: () => mocks.scmState,
}));

vi.mock('@renderer/pages/conversation/SourceControl/scmUiStore', () => ({
  setScmSelectedRepo: vi.fn(),
  useScmUi: () => ({ projectId: 'p1', selectedRepoId: 'r1' }),
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  gitWorkbench: {
    operationProgress: { on: () => () => {} },
    workingTreeStatus: { invoke: (...args: unknown[]) => mocks.workingTreeStatus(...args) },
    refs: { invoke: (...args: unknown[]) => mocks.refs(...args) },
    operate: { invoke: (...args: unknown[]) => mocks.operate(...args) },
    workingTreeStage: { invoke: vi.fn() },
    workingTreeUnstage: { invoke: vi.fn() },
    workingTreeDiscard: { invoke: vi.fn() },
    workingTreeApplyHunk: { invoke: vi.fn() },
    workingTreeCommit: { invoke: vi.fn() },
    cancel: { invoke: vi.fn() },
  },
}));

const SAMPLE_PATCH = [
  'diff --git a/src/demo.ts b/src/demo.ts',
  '--- a/src/demo.ts',
  '+++ b/src/demo.ts',
  '@@ -1,2 +1,2 @@',
  '-const x = 1;',
  '+const x = 2;',
  ' export { x };',
  '',
].join('\n');

describe('HunkDiffViewer', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders unified diff and dispatches single-hunk stage & discard patches', () => {
    const onApplyHunk = vi.fn();
    render(
      <HunkDiffViewer filePath='src/demo.ts' patch={SAMPLE_PATCH} hunkMode='unstaged' onApplyHunk={onApplyHunk} />
    );

    expect(screen.getByTestId('sourcegit-hunk-diff-viewer')).toBeInTheDocument();
    expect(screen.getByText('const x = 2;')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sourcegit-stage-hunk'));
    expect(onApplyHunk).toHaveBeenCalledTimes(1);
    expect(onApplyHunk.mock.calls[0][1]).toBe('stage');
    expect(onApplyHunk.mock.calls[0][0]).toContain('@@ -1,2 +1,2 @@');

    fireEvent.click(screen.getByTestId('sourcegit-discard-hunk'));
    expect(onApplyHunk).toHaveBeenCalledTimes(2);
    expect(onApplyHunk.mock.calls[1][1]).toBe('discard');
  });

  it('shows unstage hunk action in staged mode and binary state when binary=true', () => {
    const onApplyHunk = vi.fn();
    const { rerender } = render(
      <HunkDiffViewer filePath='src/demo.ts' patch={SAMPLE_PATCH} hunkMode='staged' onApplyHunk={onApplyHunk} />
    );

    fireEvent.click(screen.getByTestId('sourcegit-unstage-hunk'));
    expect(onApplyHunk).toHaveBeenCalledWith(expect.stringContaining('+const x = 2;'), 'unstage');

    rerender(<HunkDiffViewer filePath='img.png' patch='' binary hunkMode='readonly' />);
    expect(screen.getByText('sourceGit.diff.binary')).toBeInTheDocument();
  });
});

describe('CompactGitPanel', () => {
  beforeEach(() => {
    resetSourceGitNavStoreForTest();
    mocks.openPreview.mockReset();
    mocks.toggleMaximized.mockReset();
    mocks.workingTreeStatus.mockResolvedValue({
      head: 'a'.repeat(40),
      branch: 'main',
      upstream: 'origin/main',
      ahead: 1,
      behind: 0,
      detached: false,
      operation: null,
      staged: [],
      unstaged: [
        {
          path: 'src/app.ts',
          xy: ' M',
          indexStatus: '',
          worktreeStatus: 'M',
          conflicted: false,
          untracked: false,
        },
      ],
      conflicted: [],
    });
    mocks.refs.mockResolvedValue([
      {
        fullName: 'refs/heads/main',
        name: 'main',
        type: 'local',
        hash: 'a'.repeat(40),
        current: true,
        ahead: 1,
        behind: 0,
      },
    ]);
    mocks.operate.mockResolvedValue({
      state: 'complete',
      output: '',
      data: { remotes: [], stashes: [], worktrees: [] },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('opens full SourceGit in maximized Preview when clicking expand button', async () => {
    render(<CompactGitPanel projectId='p1' repoPaths={{ pe1: 'e:/repo' }} conversationId='conv-1' />);

    expect(await screen.findByText('src/app.ts')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sourcegit-expand-full'));

    await waitFor(() => {
      expect(mocks.openPreview).toHaveBeenCalledWith(
        expect.any(String),
        'source-git',
        expect.objectContaining({
          sourceGit: expect.objectContaining({
            projectId: 'p1',
            conversationId: 'conv-1',
          }),
        })
      );
      expect(mocks.toggleMaximized).toHaveBeenCalledTimes(1);
    });
  });

  it('clicking a changed file opens maximized SourceGit with fileDiff navigation, and AI Commit opens Woody mode', async () => {
    let latestRequest: ReturnType<typeof useSourceGitNav>['pendingRequest'] = null;
    const NavObserver = () => {
      latestRequest = useSourceGitNav().pendingRequest;
      return null;
    };

    render(
      <>
        <NavObserver />
        <CompactGitPanel projectId='p1' repoPaths={{ pe1: 'e:/repo' }} conversationId='conv-1' />
      </>
    );

    const fileRow = await screen.findByTestId('sourcegit-compact-unstaged-file');
    fireEvent.click(fileRow);

    await waitFor(() => {
      expect(latestRequest).toMatchObject({
        projectId: 'p1',
        repoId: 'r1',
        kind: 'fileDiff',
        filePath: 'src/app.ts',
      });
      expect(mocks.openPreview).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByTestId('sourcegit-compact-woody-commit'));
    await waitFor(() => {
      expect(latestRequest).toMatchObject({
        projectId: 'p1',
        repoId: 'r1',
        kind: 'openView',
        view: 'changes',
        commitMode: 'woody',
      });
    });
  });
});
