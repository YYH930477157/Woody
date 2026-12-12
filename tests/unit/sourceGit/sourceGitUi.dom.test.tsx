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
import { FileInspectorView } from '@/renderer/pages/sourceGit/views/FileInspectorView';
import { CommitsView } from '@/renderer/pages/sourceGit/views/CommitsView';
import { WorkingCopyView } from '@/renderer/pages/sourceGit/views/WorkingCopyView';
import { resetSourceGitNavStoreForTest, useSourceGitNav } from '@/renderer/pages/sourceGit/store';

const mocks = vi.hoisted(() => ({
  openPreview: vi.fn(),
  toggleMaximized: vi.fn(),
  isMaximized: false,
  workingTreeStatus: vi.fn(),
  workingTreeDiff: vi.fn(),
  refs: vi.fn(),
  operate: vi.fn(),
  blame: vi.fn(),
  details: vi.fn(),
  diff: vi.fn(),
  history: vi.fn(),
  fileHistory: vi.fn(),
  workflowDraft: vi.fn(),
  getProjectConfig: vi.fn(),
  getConversation: vi.fn(),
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

vi.mock('@/common', () => ({
  ipcBridge: {
    staticScan: {
      getProjectConfig: { invoke: (...args: unknown[]) => mocks.getProjectConfig(...args) },
      saveCommitChecks: { invoke: vi.fn() },
      getMachineConfig: { invoke: vi.fn() },
    },
    sourceControl: {
      workflowDraft: { invoke: (...args: unknown[]) => mocks.workflowDraft(...args) },
      workflowPrepare: { invoke: vi.fn() },
      workflowCommit: { invoke: vi.fn() },
      workflowRetryPush: { invoke: vi.fn() },
      workflowProgress: { on: () => () => {} },
    },
    conversation: {
      get: { invoke: (...args: unknown[]) => mocks.getConversation(...args) },
    },
  },
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  gitWorkbench: {
    operationProgress: { on: () => () => {} },
    workingTreeStatus: { invoke: (...args: unknown[]) => mocks.workingTreeStatus(...args) },
    workingTreeDiff: { invoke: (...args: unknown[]) => mocks.workingTreeDiff(...args) },
    refs: { invoke: (...args: unknown[]) => mocks.refs(...args) },
    operate: { invoke: (...args: unknown[]) => mocks.operate(...args) },
    blame: { invoke: (...args: unknown[]) => mocks.blame(...args) },
    details: { invoke: (...args: unknown[]) => mocks.details(...args) },
    diff: { invoke: (...args: unknown[]) => mocks.diff(...args) },
    history: { invoke: (...args: unknown[]) => mocks.history(...args) },
    fileHistory: { invoke: (...args: unknown[]) => mocks.fileHistory(...args) },
    readRevision: { invoke: vi.fn() },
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

describe('FileInspectorView blame tooltip & CommitsView commit jump', () => {
  const scope = { projectId: 'p1', peId: 'pe1', relativePath: '' };
  const oldHash = 'b'.repeat(40);
  const headHash = 'a'.repeat(40);

  beforeEach(() => {
    mocks.blame.mockReset();
    mocks.details.mockReset();
    mocks.diff.mockReset();
    mocks.history.mockReset();
    mocks.fileHistory.mockReset().mockResolvedValue({ commits: [], hasMore: false, nextSkip: 0 });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows commit message details on hovering blame commit ID and jumps on left-click', async () => {
    const onLocateCommit = vi.fn();
    mocks.blame.mockResolvedValue([
      {
        line: 1,
        hash: oldHash,
        committed: true,
        author: 'Alice',
        authorTime: 1700000000,
        summary: 'fix: handle meter timeout',
        content: 'int timeout = 10;',
      },
    ]);
    mocks.details.mockResolvedValue({
      hash: oldHash,
      body: 'fix: handle meter timeout\n\nDetailed root cause explanation.',
      files: [{ path: 'src/meter.c', status: 'M' }],
    });

    render(
      <FileInspectorView
        scope={scope}
        filePath='src/meter.c'
        mode='fileBlame'
        onModeChange={() => {}}
        onBack={() => {}}
        onLocateCommit={onLocateCommit}
        onOpenWorkingDiff={() => {}}
      />
    );

    const commitBtn = await screen.findByTestId('sourcegit-blame-commit-1');
    fireEvent.mouseEnter(commitBtn);

    await waitFor(() => {
      expect(mocks.details).toHaveBeenCalledWith({ scope, hash: oldHash });
    });
    await waitFor(() => {
      expect(screen.getByTestId('sourcegit-blame-tooltip')).toHaveTextContent('Detailed root cause explanation.');
    });

    fireEvent.click(commitBtn);
    expect(onLocateCommit).toHaveBeenCalledWith(oldHash);
  });

  it('preserves highlightCommitHash and loads commit detail even when the commit is outside page 1', async () => {
    mocks.history.mockResolvedValue({
      commits: [
        {
          hash: headHash,
          parents: [],
          authorName: 'Bob',
          authorEmail: 'bob@example.com',
          authorDate: 1700000200,
          committerName: 'Bob',
          committerEmail: 'bob@example.com',
          commitDate: 1700000200,
          refs: ['HEAD', 'main'],
          subject: 'feat: latest head commit',
        },
      ],
      hasMore: true,
      nextSkip: 1,
      snapshot: 'snap-1',
    });
    mocks.details.mockResolvedValue({
      hash: oldHash,
      body: 'fix: deep historical commit\n\nFull historical message',
      files: [{ path: 'src/legacy.c', status: 'M' }],
      commit: {
        hash: oldHash,
        parents: [],
        authorName: 'Alice',
        authorEmail: 'alice@example.com',
        authorDate: 1700000000,
        committerName: 'Alice',
        committerEmail: 'alice@example.com',
        commitDate: 1700000000,
        refs: [],
        subject: 'fix: deep historical commit',
      },
    });
    mocks.diff.mockResolvedValue({ patch: SAMPLE_PATCH, binary: false, truncated: false });

    render(
      <CommitsView
        scope={scope}
        revision={1}
        head={headHash}
        branch='main'
        workingChangesCount={0}
        conflictCount={0}
        canRewrite
        searchVisible={false}
        highlightCommitHash={oldHash}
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

    await waitFor(() => {
      expect(mocks.details).toHaveBeenCalledWith({ scope, hash: oldHash });
    });
    expect(await screen.findByTestId('sourcegit-commit-detail-sha')).toHaveTextContent(oldHash.slice(0, 10));
    expect(await screen.findByTestId('sourcegit-outside-loaded-banner')).toBeInTheDocument();
    expect((await screen.findAllByText('src/legacy.c')).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByText('sourceGit.commits.filterToCommit'));
    await waitFor(() => {
      expect(mocks.history).toHaveBeenLastCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({ text: oldHash }),
        })
      );
    });
  });

  it('searches blame file content with match navigation, case sensitivity, and matches-only filtering', async () => {
    mocks.blame.mockResolvedValue([
      {
        line: 1,
        hash: oldHash,
        committed: true,
        author: 'Alice',
        authorTime: 1700000000,
        summary: 'init',
        content: 'const timeoutMs = 100;',
      },
      {
        line: 2,
        hash: oldHash,
        committed: true,
        author: 'Alice',
        authorTime: 1700000000,
        summary: 'init',
        content: 'const unrelated = 200;',
      },
      {
        line: 3,
        hash: headHash,
        committed: true,
        author: 'Bob',
        authorTime: 1700000100,
        summary: 'update',
        content: 'return TIMEOUT_MAX + timeoutMs;',
      },
    ]);

    render(
      <FileInspectorView
        scope={scope}
        filePath='src/meter.c'
        mode='fileBlame'
        onModeChange={() => {}}
        onBack={() => {}}
        onLocateCommit={() => {}}
        onOpenWorkingDiff={() => {}}
      />
    );

    await screen.findByTestId('sourcegit-blame-commit-1');

    const input = screen.getByTestId('sourcegit-inspector-search-input');
    fireEvent.change(input, { target: { value: 'timeout' } });

    expect(screen.getByTestId('sourcegit-inspector-match-count')).toHaveTextContent('1 / 3');
    expect(screen.getAllByTestId('sourcegit-search-active-match')).toHaveLength(1);
    expect(screen.getAllByTestId('sourcegit-search-match')).toHaveLength(2);

    fireEvent.click(screen.getByTestId('sourcegit-inspector-search-next'));
    expect(screen.getByTestId('sourcegit-inspector-match-count')).toHaveTextContent('2 / 3');

    fireEvent.click(screen.getByTestId('sourcegit-inspector-search-case'));
    expect(screen.getByTestId('sourcegit-inspector-match-count')).toHaveTextContent('1 / 2');

    fireEvent.click(screen.getByTestId('sourcegit-inspector-blame-filter-matches'));
    expect(screen.queryByText('const unrelated = 200;')).not.toBeInTheDocument();
    expect(screen.getByTestId('sourcegit-blame-commit-1')).toBeInTheDocument();
    expect(screen.getByTestId('sourcegit-blame-commit-3')).toBeInTheDocument();
  });

  it('searches diff content in file history and supports filtering commits by content (-S)', async () => {
    mocks.fileHistory.mockResolvedValue({
      commits: [
        {
          hash: headHash,
          parents: [],
          authorName: 'Bob',
          authorEmail: 'bob@example.com',
          authorDate: 1700000200,
          committerName: 'Bob',
          committerEmail: 'bob@example.com',
          commitDate: 1700000200,
          refs: ['HEAD', 'main'],
          subject: 'feat: update demo constant',
        },
      ],
      hasMore: false,
      nextSkip: 1,
    });
    mocks.diff.mockResolvedValue({ patch: SAMPLE_PATCH, binary: false, truncated: false });

    render(
      <FileInspectorView
        scope={scope}
        filePath='src/demo.ts'
        mode='fileLog'
        onModeChange={() => {}}
        onBack={() => {}}
        onLocateCommit={() => {}}
        onOpenWorkingDiff={() => {}}
      />
    );

    expect(await screen.findByText('feat: update demo constant')).toBeInTheDocument();
    expect(await screen.findByText('const x = 2;')).toBeInTheDocument();

    const input = screen.getByTestId('sourcegit-inspector-search-input');
    fireEvent.change(input, { target: { value: 'const x' } });

    await waitFor(() => {
      expect(screen.getByTestId('sourcegit-inspector-match-count')).toHaveTextContent('1 / 2');
    });
    fireEvent.click(screen.getByTestId('sourcegit-inspector-search-next'));
    expect(screen.getByTestId('sourcegit-inspector-match-count')).toHaveTextContent('2 / 2');

    fireEvent.click(screen.getByTestId('sourcegit-inspector-log-filter-history'));
    await waitFor(() => {
      expect(mocks.fileHistory).toHaveBeenLastCalledWith({
        scope,
        query: expect.objectContaining({
          path: 'src/demo.ts',
          contentText: 'const x',
          caseSensitive: false,
        }),
      });
    });
  });
});

describe('WorkingCopyView multi-file selection & WoodyCommitBox multi-paragraph fields', () => {
  const scope = { projectId: 'p1', peId: 'pe1', relativePath: '' };
  const makeFile = (path: string, staged: boolean) => ({
    path,
    xy: staged ? 'M ' : ' M',
    indexStatus: staged ? 'M' : '',
    worktreeStatus: staged ? '' : 'M',
    conflicted: false,
    untracked: false,
  });

  beforeEach(() => {
    mocks.workingTreeDiff.mockReset().mockResolvedValue({ patch: SAMPLE_PATCH, binary: false, truncated: false });
    mocks.workflowDraft.mockReset();
    mocks.getProjectConfig.mockReset().mockResolvedValue({
      commitChecks: { scanners: [], compile: false, autoRepair: false },
    });
    mocks.getConversation.mockReset().mockResolvedValue({
      id: 'conv-1',
      name: '电表总管',
      type: 'aionrs',
      model: { use_model: 'claude-sonnet-4' },
      extra: { workspace: 'e:/repo' },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('stages or unstages only checked files and targets checked unstaged files in Woody Checked Commit', async () => {
    const onStage = vi.fn().mockResolvedValue(undefined);
    const onUnstage = vi.fn().mockResolvedValue(undefined);
    mocks.workflowDraft.mockResolvedValue({
      id: 'draft-1',
      state: 'draft_ready',
      repoPath: 'e:/repo',
      branch: 'main',
      selectedPaths: ['src/a.c', 'src/c.c'],
      diagnostics: [],
      messageFields: {
        reason: '【BUG[x]】修复费率存储',
        scope: '【费率】',
        solution: '1. 费率结构体新增校验字\n2. 补充越界保护',
        impact: '【EEPROM】费率结构体新增校验字',
        tests: '1. 烧录表计验证费率切换正常\n2. 掉电抄读EE正常',
      },
    });

    const { rerender } = render(
      <WorkingCopyView
        scope={scope}
        repoId='r1'
        repoPath='e:/repo'
        conversationId='conv-1'
        workingTree={{
          head: 'a'.repeat(40),
          branch: 'main',
          upstream: 'origin/main',
          ahead: 0,
          behind: 0,
          detached: false,
          operation: null,
          unstaged: [makeFile('src/a.c', false), makeFile('src/b.c', false), makeFile('src/c.c', false)],
          staged: [],
          conflicted: [],
        }}
        revision={1}
        busy={false}
        initialCommitMode='woody'
        onStage={onStage}
        onUnstage={onUnstage}
        onDiscard={vi.fn().mockResolvedValue(undefined)}
        onApplyHunk={vi.fn().mockResolvedValue(undefined)}
        onStandardCommit={vi.fn().mockResolvedValue(undefined)}
        onRefresh={vi.fn().mockResolvedValue(undefined)}
        onInspectFile={vi.fn()}
      />
    );

    // Check first and third unstaged files (skip second).
    fireEvent.click(screen.getByTestId('sourcegit-unstaged-checkbox-0'));
    fireEvent.click(screen.getByTestId('sourcegit-unstaged-checkbox-2'));

    expect(screen.getByTestId('sourcegit-stage-selected')).toBeInTheDocument();
    expect(screen.getByTestId('sourcegit-woody-target-scope')).toHaveTextContent('sourceGit.commitBox.targetChecked');
    expect(await screen.findByTestId('sourcegit-woody-draft-model')).toBeInTheDocument();

    // Generate Woody draft -> should send ONLY the 2 checked files and render multi-line TextAreas.
    fireEvent.click(screen.getByText('conversation.explorer.scm.commit.generate'));
    await waitFor(() => {
      expect(mocks.workflowDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          selectedPaths: ['src/a.c', 'src/c.c'],
        })
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId('sourcegit-woody-field-solution')).toHaveValue(
        '1. 费率结构体新增校验字\n2. 补充越界保护'
      );
      expect(screen.getByTestId('sourcegit-woody-field-tests')).toHaveValue(
        '1. 烧录表计验证费率切换正常\n2. 掉电抄读EE正常'
      );
    });

    // Stage only the 2 checked files.
    fireEvent.click(screen.getByTestId('sourcegit-stage-selected'));
    expect(onStage).toHaveBeenCalledWith(['src/a.c', 'src/c.c']);

    // Verify selective unstaging on staged files too.
    rerender(
      <WorkingCopyView
        scope={scope}
        repoId='r1'
        repoPath='e:/repo'
        conversationId='conv-1'
        workingTree={{
          head: 'a'.repeat(40),
          branch: 'main',
          upstream: 'origin/main',
          ahead: 0,
          behind: 0,
          detached: false,
          operation: null,
          unstaged: [makeFile('src/b.c', false)],
          staged: [makeFile('src/a.c', true), makeFile('src/c.c', true)],
          conflicted: [],
        }}
        revision={2}
        busy={false}
        initialCommitMode='woody'
        onStage={onStage}
        onUnstage={onUnstage}
        onDiscard={vi.fn().mockResolvedValue(undefined)}
        onApplyHunk={vi.fn().mockResolvedValue(undefined)}
        onStandardCommit={vi.fn().mockResolvedValue(undefined)}
        onRefresh={vi.fn().mockResolvedValue(undefined)}
        onInspectFile={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId('sourcegit-staged-checkbox-1'));
    fireEvent.click(screen.getByTestId('sourcegit-unstage-selected'));
    expect(onUnstage).toHaveBeenCalledWith(['src/c.c']);
  });
});
