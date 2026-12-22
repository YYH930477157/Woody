/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import '@arco-design/web-react/lib/_util/react-19-adapter';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CompactGitPanel,
  GitDiffWorkbench,
  requestGitDiffNavigation,
  resetGitDiffNavStoreForTest,
} from '@/renderer/pages/gitDiff';
import { FileInspectorView } from '@/renderer/pages/gitDiff/views/FileInspectorView';
import { CommitsView } from '@/renderer/pages/gitDiff/views/CommitsView';

const HEAD_SHA = 'a'.repeat(40);
const PARENT_SHA = 'b'.repeat(40);

const api = vi.hoisted(() => ({
  runtime: vi.fn(),
  workingTreeStatus: vi.fn(),
  workingTreeDocument: vi.fn(),
  workingTreeDiff: vi.fn(),
  workingTreeSelectiveCommit: vi.fn(),
  workingTreeUndo: vi.fn(),
  workingTreeCompareBranch: vi.fn(),
  externalDiffCodeStatus: vi.fn(),
  externalDiffCodeOpen: vi.fn(),
  refs: vi.fn(),
  history: vi.fn(),
  details: vi.fn(),
  diff: vi.fn(),
  fileHistory: vi.fn(),
  blame: vi.fn(),
  operate: vi.fn(),
  openPreview: vi.fn(),
  toggleMaximized: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => true,
}));

vi.mock('@renderer/pages/conversation/Preview', () => ({
  usePreviewContext: () => ({
    openPreview: api.openPreview,
    isMaximized: false,
    toggleMaximized: api.toggleMaximized,
  }),
}));

vi.mock('@renderer/pages/conversation/SourceControl/scmTransport', () => ({
  initScmRuntime: vi.fn(),
}));

const scmMock = vi.hoisted(() => ({
  statusSeq: 1,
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
}));

vi.mock('@renderer/pages/conversation/SourceControl/scmStore', () => ({
  openScmProject: vi.fn(),
  setSelectedRepo: vi.fn(),
  refreshRepo: vi.fn(),
  useScm: () => ({
    projectId: 'proj-1',
    repositories: scmMock.repositories,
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
    conversation: {
      get: { invoke: vi.fn(async () => null) },
    },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  gitWorkbench: {
    operationProgress: { on: () => () => {} },
    runtime: { invoke: (...args: unknown[]) => api.runtime(...args) },
    workingTreeStatus: { invoke: (...args: unknown[]) => api.workingTreeStatus(...args) },
    workingTreeDocument: { invoke: (...args: unknown[]) => api.workingTreeDocument(...args) },
    workingTreeDiff: { invoke: (...args: unknown[]) => api.workingTreeDiff(...args) },
    workingTreeStage: { invoke: vi.fn(async () => {}) },
    workingTreeUnstage: { invoke: vi.fn(async () => {}) },
    workingTreeDiscard: { invoke: vi.fn(async () => {}) },
    workingTreeApplyHunk: { invoke: vi.fn(async () => {}) },
    workingTreeCommit: { invoke: vi.fn(async () => ({ hash: HEAD_SHA, output: '' })) },
    workingTreeSelectiveCommit: { invoke: (...args: unknown[]) => api.workingTreeSelectiveCommit(...args) },
    workingTreeUndo: { invoke: (...args: unknown[]) => api.workingTreeUndo(...args) },
    workingTreeWriteFile: { invoke: vi.fn(async () => ({ sha256: 'e'.repeat(64) })) },
    workingTreeCompareBranch: { invoke: (...args: unknown[]) => api.workingTreeCompareBranch(...args) },
    externalDiffCodeStatus: { invoke: (...args: unknown[]) => api.externalDiffCodeStatus(...args) },
    externalDiffCodeOpen: { invoke: (...args: unknown[]) => api.externalDiffCodeOpen(...args) },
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

describe('GitDiffWorkbench & CompactGitPanel integration', () => {
  beforeEach(() => {
    resetGitDiffNavStoreForTest();
    scmMock.statusSeq = 1;
    api.runtime.mockResolvedValue({ available: true, capabilities: { updateRefs: true, memoryHistoryEdit: true } });
    api.externalDiffCodeStatus.mockResolvedValue({ installed: true, executable: 'DiffCode.exe' });
    api.externalDiffCodeOpen.mockResolvedValue({ opened: true });
    api.workingTreeSelectiveCommit.mockResolvedValue({ hash: HEAD_SHA, output: '' });
    api.workingTreeUndo.mockResolvedValue({ undone: true, label: 'src/index.ts' });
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
          additions: 4,
          deletions: 1,
        },
      ],
      conflicted: [],
      canUndo: {
        id: 'undo-1',
        kind: 'discard',
        label: 'src/index.ts',
        fileCount: 1,
        createdAt: Date.now(),
      },
    });
    api.workingTreeDocument.mockResolvedValue({
      file: 'src/index.ts',
      oldContent: 'const v = 1;\n',
      newContent: 'const v = 2;\n',
      oldExists: true,
      newExists: true,
      binary: false,
      isImage: false,
      truncated: false,
      editable: true,
      lineEnding: 'lf',
      newSha256: '1'.repeat(64),
    });
    api.workingTreeDiff.mockResolvedValue({ patch: '', binary: false });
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
          subject: 'feat: introduce DiffCode workbench',
        },
      ],
      hasMore: false,
      nextSkip: 1,
    });
    api.details.mockResolvedValue({ hash: HEAD_SHA, body: 'feat: introduce DiffCode workbench', files: [] });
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

  it('opens directly in Changes view, triggers Undo & external DiffCode, navigates views, and consumes Blame jumps', async () => {
    render(<GitDiffWorkbench projectId='proj-1' repoPaths={{ 'pe-1': 'e:/repo' }} />);

    // Default view is Changes + DiffCanvas!
    expect(await screen.findByTestId('gitdiff-working-copy-view')).toBeInTheDocument();
    expect(screen.getByTestId('gitdiff-commit-box')).toBeInTheDocument();

    // Trigger 1-click Undo button
    const undoBtn = await screen.findByTestId('gitdiff-btn-undo');
    fireEvent.click(undoBtn);
    await waitFor(() => expect(api.workingTreeUndo).toHaveBeenCalledTimes(1));

    // Launch external native DiffCode
    fireEvent.click(screen.getByTestId('gitdiff-btn-open-external'));
    await waitFor(() =>
      expect(api.externalDiffCodeOpen).toHaveBeenCalledWith({ scope: expect.any(Object), openDownloadIfMissing: false })
    );

    // Switch to Commit Log view
    fireEvent.click(screen.getByTestId('gitdiff-nav-commits'));
    expect(await screen.findByTestId(`gitdiff-commit-row-${HEAD_SHA.slice(0, 7)}`)).toHaveTextContent(
      'feat: introduce DiffCode workbench'
    );

    // Switch to Stashes & History
    fireEvent.click(screen.getByTestId('gitdiff-nav-stashes'));
    expect(await screen.findByTestId('gitdiff-stashes-view')).toBeInTheDocument();

    // Consume Explorer right-click Blame jump
    act(() => {
      requestGitDiffNavigation({
        projectId: 'proj-1',
        repoId: 'repo-1',
        peId: 'pe-1',
        kind: 'fileBlame',
        filePath: 'src/index.ts',
      });
    });
    expect(await screen.findByTestId('gitdiff-file-blame-view')).toBeInTheDocument();
    expect(screen.getByTestId('gitdiff-inspector-path')).toHaveTextContent('src/index.ts');
  });

  it('keeps pull failure banner visible across subsequent SCM status refreshes until closed', async () => {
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

    const { rerender } = render(<GitDiffWorkbench projectId='proj-1' repoPaths={{ 'pe-1': 'e:/repo' }} />);
    await waitFor(() => expect(screen.getByTestId('gitdiff-btn-pull')).not.toBeDisabled());

    fireEvent.click(screen.getByTestId('gitdiff-btn-pull'));
    fireEvent.click(await screen.findByRole('button', { name: 'gitDiff.syncDialog.pullTitle' }));

    expect(await screen.findByTestId('gitdiff-operation-outcome')).toHaveTextContent(
      'fatal: Not possible to fast-forward, aborting.'
    );

    scmMock.statusSeq = 2;
    rerender(<GitDiffWorkbench projectId='proj-1' repoPaths={{ 'pe-1': 'e:/repo' }} />);
    expect(screen.getByTestId('gitdiff-operation-outcome')).toHaveTextContent(
      'fatal: Not possible to fast-forward, aborting.'
    );
  });

  it('invokes a message-only amend when every file is unchecked', async () => {
    render(<GitDiffWorkbench projectId='proj-1' repoPaths={{ 'pe-1': 'e:/repo' }} />);
    fireEvent.change(await screen.findByTestId('gitdiff-commit-message'), { target: { value: 'new subject' } });
    await waitFor(() => expect(screen.getByTestId('gitdiff-btn-commit')).toBeEnabled());
    fireEvent.click(screen.getByTestId('gitdiff-direct-checkbox-0'));
    expect(screen.getByTestId('gitdiff-btn-commit')).toBeDisabled();
    fireEvent.click(screen.getByText('gitDiff.commitBox.amend'));
    fireEvent.click(screen.getByTestId('gitdiff-btn-commit'));
    await waitFor(() =>
      expect(api.workingTreeSelectiveCommit).toHaveBeenCalledWith({
        scope: expect.any(Object),
        request: { message: 'new subject', amend: true, expectedHead: HEAD_SHA, files: [] },
      })
    );
  });

  it('supports direct tick-to-commit and maximized Preview expansion in CompactGitPanel', async () => {
    render(<CompactGitPanel projectId='proj-1' repoPaths={{ 'pe-1': 'e:/repo' }} conversationId='conv-1' />);

    expect(await screen.findByText('src/index.ts')).toBeInTheDocument();

    const input = screen.getByPlaceholderText('gitDiff.commitBox.messagePlaceholder');
    fireEvent.change(input, { target: { value: 'fix: quick direct commit' } });
    fireEvent.click(screen.getByRole('button', { name: /gitDiff\.commitBox\.commit/ }));

    await waitFor(() => {
      expect(api.workingTreeSelectiveCommit).toHaveBeenCalledWith({
        scope: expect.any(Object),
        request: expect.objectContaining({
          message: 'fix: quick direct commit',
          files: [{ path: 'src/index.ts' }],
        }),
      });
    });

    fireEvent.click(screen.getByTestId('gitdiff-expand-full'));
    expect(api.openPreview).toHaveBeenCalledWith(
      expect.any(String),
      'source-git',
      expect.objectContaining({ title: 'Git Diff · AionUI2' })
    );
  });
});

describe('FileInspectorView & CommitsView historical lookups', () => {
  const scope = { projectId: 'proj-1', peId: 'pe-1', relativePath: '' };

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('searches blame content with match navigation and outside-loaded-page banner in CommitsView', async () => {
    api.blame.mockResolvedValue([
      {
        line: 1,
        hash: PARENT_SHA,
        committed: true,
        author: 'Alice',
        authorTime: 1700000000,
        content: 'const timeout = 1;',
      },
      { line: 2, hash: HEAD_SHA, committed: true, author: 'Bob', authorTime: 1700000100, content: 'return timeout;' },
    ]);
    api.details.mockResolvedValue({
      hash: PARENT_SHA,
      body: 'fix: historical commit',
      files: [{ path: 'src/a.ts', status: 'M' }],
    });

    const { unmount } = render(
      <FileInspectorView
        scope={scope}
        filePath='src/a.ts'
        mode='fileBlame'
        onModeChange={() => {}}
        onBack={() => {}}
        onLocateCommit={() => {}}
        onOpenWorkingDiff={() => {}}
      />
    );

    await screen.findByTestId('gitdiff-blame-commit-1');
    fireEvent.change(screen.getByTestId('gitdiff-inspector-search-input'), { target: { value: 'timeout' } });
    expect(screen.getByTestId('gitdiff-inspector-match-count')).toHaveTextContent('1 / 2');
    unmount();

    api.history.mockResolvedValue({
      commits: [
        {
          hash: HEAD_SHA,
          parents: [],
          authorName: 'Bob',
          authorEmail: 'b@x.io',
          authorDate: 1700000200,
          committerName: 'Bob',
          committerEmail: 'b@x.io',
          commitDate: 1700000200,
          refs: ['HEAD'],
          subject: 'latest',
        },
      ],
      hasMore: true,
      nextSkip: 1,
    });
    api.workingTreeDocument.mockResolvedValue({
      file: 'src/a.ts',
      oldContent: 'a\n',
      newContent: 'b\n',
      oldExists: true,
      newExists: true,
      binary: false,
      isImage: false,
      truncated: false,
      editable: false,
      lineEnding: 'lf',
    });

    render(
      <CommitsView
        scope={scope}
        revision={1}
        head={HEAD_SHA}
        branch='main'
        workingChangesCount={0}
        conflictCount={0}
        canRewrite
        searchVisible={false}
        highlightCommitHash={PARENT_SHA}
        onClearRef={() => {}}
        onOpenWorkingCopy={() => {}}
        onInspectFile={() => {}}
        onOpenCreateBranch={() => {}}
        onOpenCreateTag={() => {}}
        onOpenReset={() => {}}
        onOpenReword={() => {}}
        onRunCommitOperation={async () => {}}
      />
    );

    expect(await screen.findByTestId('gitdiff-outside-loaded-banner')).toBeInTheDocument();
  });
});
