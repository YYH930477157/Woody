/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import '@arco-design/web-react/lib/_util/react-19-adapter';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { resetReviewSessionsForTest } from '@/renderer/pages/gitDiff/store/useReviewSession';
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
  write: vi.fn(),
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
    workingTreeWriteFile: { invoke: (...args: unknown[]) => api.write(...args) },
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

const workbench = () => <GitDiffWorkbench projectId='proj-1' repoPaths={{ 'pe-1': 'e:/repo' }} />;
const byId = (name: string) => screen.getByTestId(`gitdiff-${name}`);
const writeMessage = () => fireEvent.change(byId('commit-message'), { target: { value: 'fix: selected changes' } });

describe('GitDiffWorkbench & CompactGitPanel integration', () => {
  beforeEach(() => {
    resetReviewSessionsForTest();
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

  const prepareFiles = async () => {
    const status = await api.workingTreeStatus();
    const doc = await api.workingTreeDocument();
    const files = [status.unstaged[0], { ...status.unstaged[0], path: 'src/other.ts' }];
    api.workingTreeStatus.mockResolvedValue({ ...status, unstaged: files });
    api.workingTreeDocument.mockImplementation(async ({ request }) => ({
      ...doc,
      file: request.file,
      oldContent: 'old\nmiddle\nend\n',
      newContent: 'new\nmiddle\nchanged\n',
    }));
    return { files, status };
  };

  it('retains partial selections after visiting history and sends only selected lines through the sidebar', async () => {
    await prepareFiles();
    render(workbench());
    await screen.findByTestId('gitdiff-hunk-checkbox-1');
    fireEvent.click(byId('direct-checkbox-0'));
    expect(byId('hunk-checkbox-0').querySelector('input')).not.toBeChecked();
    fireEvent.click(byId('hunk-checkbox-1'));
    fireEvent.click(byId('direct-checkbox-1'));
    writeMessage();
    fireEvent.click(byId('nav-commits'));
    await screen.findByTestId('gitdiff-commit-row-aaaaaaa');
    fireEvent.click(byId('nav-changes'));
    await screen.findByTestId('gitdiff-hunk-checkbox-1');
    expect(byId('commit-message')).toHaveValue('fix: selected changes');
    expect(byId('hunk-checkbox-0').querySelector('input')).not.toBeChecked();
    expect(byId('hunk-checkbox-1').querySelector('input')).toBeChecked();
    fireEvent.click(byId('preview-commit'));
    expect(await screen.findByText('gitDiff.commitBox.partial')).toBeInTheDocument();
    cleanup();
    render(<CompactGitPanel projectId='proj-1' repoPaths={{ 'pe-1': 'e:/repo' }} />);
    await screen.findByText('src/index.ts');
    fireEvent.click(screen.getByRole('button', { name: /gitDiff\.commitBox\.commit/ }));
    await waitFor(() =>
      expect(api.workingTreeSelectiveCommit).toHaveBeenCalledWith(
        expect.objectContaining({
          request: expect.objectContaining({
            message: 'fix: selected changes',
            files: [
              { path: 'src/index.ts', expectedSha256: '1'.repeat(64), resolvedContent: 'old\nmiddle\nchanged\n' },
            ],
          }),
        })
      )
    );
  });

  it('keeps focus after an explorer jump and leaves new changes out of a filtered selection', async () => {
    const { status, files } = await prepareFiles();
    const { rerender } = render(workbench());
    await screen.findByTestId('gitdiff-hunk-checkbox-0');
    act(() => {
      requestGitDiffNavigation({
        projectId: 'proj-1',
        repoId: 'repo-1',
        peId: 'pe-1',
        kind: 'fileDiff',
        filePath: 'src/index.ts',
      });
    });
    fireEvent.click(await screen.findByText('gitDiff.workingCopy.markReviewed', { exact: false }));
    fireEvent.keyDown(byId('working-copy-view'), { key: 'n', altKey: true });
    await waitFor(() => expect(byId('canvas')).toHaveTextContent('src/other.ts'));
    const filter = screen.getByPlaceholderText('gitDiff.workingCopy.filterPath');
    fireEvent.change(filter, { target: { value: 'index' } });
    expect(screen.getAllByTestId('gitdiff-direct-file')).toHaveLength(1);
    fireEvent.click(byId('select-all-direct'));
    fireEvent.change(filter, { target: { value: '' } });
    api.workingTreeStatus.mockResolvedValue({ ...status, unstaged: [...files, { ...files[0], path: 'src/third.ts' }] });
    scmMock.statusSeq++;
    rerender(workbench());
    await screen.findByTestId('gitdiff-direct-checkbox-2');
    expect(byId('canvas')).toHaveTextContent('src/other.ts');
    expect(screen.getByText('gitDiff.workingCopy.newChange')).toBeInTheDocument();
    writeMessage();
    fireEvent.click(byId('btn-commit'));
    await waitFor(() =>
      expect(api.workingTreeSelectiveCommit).toHaveBeenCalledWith(
        expect.objectContaining({
          request: expect.objectContaining({ files: [{ path: 'src/other.ts' }] }),
        })
      )
    );
  });

  it('disables commit and push without a remote while allowing local commits', async () => {
    api.operate.mockResolvedValue({ state: 'complete', data: { remotes: [], stashes: [], worktrees: [] } });
    render(workbench());
    await screen.findByTestId('gitdiff-hunk-checkbox-0');
    writeMessage();
    expect(byId('btn-commit-push')).toBeDisabled();
    expect(byId('btn-commit')).toBeEnabled();
  });

  it('offers a push-only retry after a successful local commit and rejected push', async () => {
    api.operate.mockImplementation(async ({ request }) => {
      if (request.kind === 'push') return { state: 'error', output: 'remote rejected' };
      return { state: 'complete', data: { head: HEAD_SHA, remotes: [{ name: 'origin' }], stashes: [], worktrees: [] } };
    });
    render(workbench());
    await screen.findByTestId('gitdiff-hunk-checkbox-0');
    writeMessage();
    fireEvent.click(byId('btn-commit-push'));
    expect(await screen.findByText('gitDiff.commitBox.committedOnly')).toBeInTheDocument();
    fireEvent.click(screen.getByText('conversation.explorer.scm.commit.retryPush'));
    expect(await screen.findByRole('button', { name: 'gitDiff.syncDialog.pushTitle' })).toBeInTheDocument();
    expect(api.workingTreeSelectiveCommit).toHaveBeenCalledTimes(1);
  });

  it('waits for the editor and stops a commit if saving fails', async () => {
    let rejectSave: (error: Error) => void;
    api.write.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectSave = reject;
      })
    );
    render(workbench());
    fireEvent.click(await screen.findByTestId('gitdiff-toggle-edit'));
    writeMessage();
    fireEvent.change(byId('editor-textarea'), { target: { value: 'latest' } });
    fireEvent.click(byId('btn-commit'));
    expect(api.write).toHaveBeenCalled();
    expect(api.workingTreeSelectiveCommit).not.toHaveBeenCalled();
    await act(async () => {
      rejectSave(new Error('save refused'));
    });
    expect(byId('commit-message')).toHaveValue('fix: selected changes');
    expect(api.workingTreeSelectiveCommit).not.toHaveBeenCalled();
    api.write.mockResolvedValueOnce({ sha256: 'e'.repeat(64) });
    fireEvent.click(byId('btn-commit'));
    await waitFor(() => expect(api.workingTreeSelectiveCommit).toHaveBeenCalledTimes(1));
  });

  it('keeps the sidebar draft on expansion and crosses to the last change with Shift+F7', async () => {
    await prepareFiles();
    render(<CompactGitPanel projectId='proj-1' repoPaths={{ 'pe-1': 'e:/repo' }} />);
    const files = await screen.findAllByTestId('gitdiff-compact-changed-file');
    fireEvent.click(files[1].querySelector('input')!);
    fireEvent.change(screen.getByPlaceholderText('gitDiff.commitBox.messagePlaceholder'), {
      target: { value: 'fix: from sidebar' },
    });
    fireEvent.click(byId('expand-full'));
    render(workbench());
    await screen.findByTestId('gitdiff-hunk-checkbox-1');
    expect(byId('commit-message')).toHaveValue('fix: from sidebar');
    expect(byId('direct-checkbox-1').querySelector('input')).not.toBeChecked();
    fireEvent.keyDown(window, { key: 'F7', shiftKey: true });
    await waitFor(() => expect(byId('canvas')).toHaveTextContent('src/other.ts'));
    await waitFor(() => expect(byId('change-counter')).toHaveTextContent('2/2'));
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
