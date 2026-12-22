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
import type { GitFileDocument } from '@/common/types/sourceControl/workingTreeTypes';
import { DiffCanvas } from '@/renderer/pages/gitDiff/components/DiffCanvas';
import { ChangesView } from '@/renderer/pages/gitDiff/views/ChangesView';

const mocks = vi.hoisted(() => ({
  workingTreeDocument: vi.fn(),
  workingTreeDiff: vi.fn(),
  workingTreeCompareBranch: vi.fn(),
  workflowDraft: vi.fn(),
  workflowPrepare: vi.fn(),
  getProjectConfig: vi.fn(),
  getConversation: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@renderer/pages/conversation/SourceControl/Workbench/Merge/ConflictEditor', () => ({
  ConflictEditor: () => <div data-testid='mock-conflict-editor' />,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    staticScan: {
      getProjectConfig: { invoke: (...args: unknown[]) => mocks.getProjectConfig(...args) },
      saveCommitChecks: { invoke: async () => ({}) },
      getMachineConfig: { invoke: async () => ({ tools: {} }) },
    },
    sourceControl: {
      workflowDraft: { invoke: (...args: unknown[]) => mocks.workflowDraft(...args) },
      workflowPrepare: { invoke: (...args: unknown[]) => mocks.workflowPrepare(...args) },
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
    workingTreeDocument: { invoke: (...args: unknown[]) => mocks.workingTreeDocument(...args) },
    workingTreeDiff: { invoke: (...args: unknown[]) => mocks.workingTreeDiff(...args) },
    workingTreeCompareBranch: { invoke: (...args: unknown[]) => mocks.workingTreeCompareBranch(...args) },
    details: { invoke: vi.fn() },
  },
}));

const FULL_DOC: GitFileDocument = {
  file: 'src/service.ts',
  oldContent:
    [
      'const header = 1;',
      ...Array.from({ length: 12 }, (_, i) => `const keep${i} = ${i};`),
      'const a = 1;',
      'const b = 2;',
    ].join('\n') + '\n',
  newContent:
    [
      'const header = 2;',
      ...Array.from({ length: 12 }, (_, i) => `const keep${i} = ${i};`),
      'const a = 10;',
      'const b = 20;',
    ].join('\n') + '\n',
  oldExists: true,
  newExists: true,
  binary: false,
  isImage: false,
  truncated: false,
  editable: true,
  lineEnding: 'lf',
  newSha256: 'a'.repeat(64),
};

describe('DiffCanvas (word diff, folded lines, partial line checkboxes, in-place editor, image & binary states)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders intraline word spans, unfolds collapsed unchanged lines, and saves in-place working-tree edits', async () => {
    const onSaveWorkingContent = vi.fn(async () => {});
    const onToggleLineKeys = vi.fn();

    render(
      <DiffCanvas
        filePath='src/service.ts'
        document={FULL_DOC}
        partialCommitEnabled
        onToggleLineKeys={onToggleLineKeys}
        onSaveWorkingContent={onSaveWorkingContent}
      />
    );

    expect(screen.getByTestId('gitdiff-canvas')).toBeInTheDocument();
    expect(screen.getAllByTestId('gitdiff-word-span').length).toBeGreaterThan(0);
    expect(screen.getByTestId('gitdiff-overview-ruler')).toBeInTheDocument();

    // Unfold the collapsed unchanged gap ("⋯ N unchanged lines")
    const foldedRow = screen.getByTestId('gitdiff-folded-row');
    fireEvent.click(foldedRow);
    expect(screen.queryByTestId('gitdiff-folded-row')).not.toBeInTheDocument();

    // Toggle chunk checkbox
    fireEvent.click(screen.getByTestId('gitdiff-hunk-checkbox-0'));
    expect(onToggleLineKeys).toHaveBeenCalledWith(['del:0', 'add:0'], false);

    // Switch to In-Place Editor and save
    fireEvent.click(screen.getByTestId('gitdiff-toggle-edit'));
    const textarea = screen.getByTestId('gitdiff-editor-textarea');
    fireEvent.change(textarea, { target: { value: 'const updated = true;\n' } });
    fireEvent.click(screen.getByTestId('gitdiff-save-edit'));

    await waitFor(() => {
      expect(onSaveWorkingContent).toHaveBeenCalledWith('const updated = true;\n');
    });
  });

  it('renders image comparison cards, error banner, and binary empty state cleanly', () => {
    const { rerender } = render(
      <DiffCanvas
        filePath='logo.png'
        document={{
          ...FULL_DOC,
          file: 'logo.png',
          binary: true,
          isImage: true,
          oldImageDataUrl: 'data:image/png;base64,AAAA',
          newImageDataUrl: 'data:image/png;base64,BBBB',
        }}
      />
    );
    expect(screen.getByTestId('gitdiff-image-compare')).toBeInTheDocument();

    rerender(<DiffCanvas filePath='broken.ts' error='Permission denied' />);
    expect(screen.getByText('Permission denied')).toBeInTheDocument();

    rerender(<DiffCanvas filePath='archive.bin' binary />);
    expect(screen.getByText('gitDiff.diff.binary')).toBeInTheDocument();
  });

  it('finds text inside a folded gap and restores folding when search closes', () => {
    render(<DiffCanvas document={FULL_DOC} />);
    expect(screen.getByTestId('gitdiff-folded-row')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
    const input = screen.getByPlaceholderText('gitDiff.diff.findPlaceholder');
    fireEvent.change(input, { target: { value: 'keep6' } });
    expect(screen.getByTestId('gitdiff-inline-search')).toHaveTextContent('1/2');
    expect(screen.queryByTestId('gitdiff-folded-row')).toBeNull();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByTestId('gitdiff-folded-row')).toBeInTheDocument();
  });

  it('keeps truncated previews read-only in both direct and staging modes', () => {
    render(
      <DiffCanvas
        document={{ ...FULL_DOC, truncated: true }}
        partialCommitEnabled
        hunkMode='unstaged'
        onSaveWorkingContent={vi.fn()}
        onApplyHunk={vi.fn()}
        onToggleLineKeys={vi.fn()}
        onRollbackChunkContent={vi.fn()}
      />
    );
    expect(screen.getByText('gitDiff.diff.truncated')).toBeInTheDocument();
    expect(
      screen.queryAllByTestId(/gitdiff-(toggle-edit|hunk-checkbox|row-checkbox|stage-hunk|discard-hunk)/)
    ).toHaveLength(0);
  });

  it('serializes newer input behind an in-flight save without replacing the draft', async () => {
    let release: () => void;
    const first = new Promise<void>((resolve) => {
      release = resolve;
    });
    const save = vi.fn(async (_text: string) => {}).mockReturnValueOnce(first);
    render(<DiffCanvas document={FULL_DOC} onSaveWorkingContent={save} />);
    fireEvent.click(screen.getByTestId('gitdiff-toggle-edit'));
    const editor = screen.getByTestId('gitdiff-editor-textarea');
    fireEvent.change(editor, { target: { value: 'first' } });
    fireEvent.click(screen.getByTestId('gitdiff-save-edit'));
    fireEvent.change(editor, { target: { value: 'latest' } });
    fireEvent.keyDown(editor, { key: 's', ctrlKey: true });
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
    });
    expect(save.mock.calls).toEqual([['first'], ['latest']]);
    expect(editor).toHaveValue('latest');
  });

  it('flushes pending edits to the original file on navigation', async () => {
    const save = vi.fn(async () => {});
    const other = vi.fn(async () => {});
    const { rerender } = render(<DiffCanvas document={FULL_DOC} onSaveWorkingContent={save} />);
    fireEvent.click(screen.getByTestId('gitdiff-toggle-edit'));
    fireEvent.change(screen.getByTestId('gitdiff-editor-textarea'), { target: { value: 'draft' } });
    rerender(<DiffCanvas document={{ ...FULL_DOC, file: 'other.ts' }} onSaveWorkingContent={other} />);
    await waitFor(() => expect(save).toHaveBeenCalledWith('draft'));
    expect(other).not.toHaveBeenCalled();
  });
});

describe('ChangesView (direct partial line commit, staging mode, and Woody 5-field AI draft)', () => {
  const scope = { projectId: 'p1', peId: 'pe1', relativePath: '' };
  const makeFile = (path: string, staged = false) => ({
    path,
    xy: staged ? 'M ' : ' M',
    indexStatus: (staged ? 'M' : '') as 'M' | '',
    worktreeStatus: (staged ? '' : 'M') as 'M' | '',
    conflicted: false,
    untracked: false,
    additions: 2,
    deletions: 2,
  });

  beforeEach(() => {
    resetReviewSessionsForTest();
    mocks.workingTreeDocument.mockReset().mockResolvedValue({
      file: 'src/a.ts',
      oldContent: 'const a = 1;\nconst b = 2;\n',
      newContent: 'const a = 10;\nconst b = 20;\n',
      oldExists: true,
      newExists: true,
      binary: false,
      isImage: false,
      truncated: false,
      editable: true,
      lineEnding: 'lf',
      newSha256: '1'.repeat(64),
    });
    mocks.getProjectConfig.mockReset().mockResolvedValue({
      commitChecks: { scanners: [], compile: false, autoRepair: false },
    });
    mocks.getConversation.mockReset().mockResolvedValue({
      id: 'conv-1',
      name: 'Agent',
      type: 'aionrs',
      model: { use_model: 'claude-sonnet-4' },
      extra: { workspace: 'e:/repo' },
    });
    mocks.workflowDraft.mockReset().mockResolvedValue({
      id: 'draft-1',
      state: 'draft_ready',
      repoPath: 'e:/repo',
      branch: 'main',
      selectedPaths: ['src/a.ts'],
      diagnostics: [],
      messageFields: {
        reason: 'fix bug',
        scope: 'core',
        solution: '1. fix a\n2. fix b',
        impact: 'none',
        tests: '1. unit test',
      },
    });
    mocks.workflowPrepare.mockReset().mockResolvedValue({ id: 'review', state: 'confirmation', diagnostics: [] });
  });

  afterEach(() => {
    cleanup();
  });

  it('commits partial resolved file content in Direct mode when a diff row is unticked', async () => {
    const onDirectSelectiveCommit = vi.fn(async () => {});

    render(
      <ChangesView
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
          unstaged: [makeFile('src/a.ts'), makeFile('src/b.ts')],
          staged: [],
          conflicted: [],
        }}
        compareBaseRef={null}
        revision={1}
        busy={false}
        onStage={vi.fn(async () => {})}
        onUnstage={vi.fn(async () => {})}
        onDiscard={vi.fn(async () => {})}
        onApplyHunk={vi.fn(async () => {})}
        onDirectSelectiveCommit={onDirectSelectiveCommit}
        onStandardCommit={vi.fn(async () => {})}
        onWriteWorkingFile={vi.fn(async () => ({ sha256: '2'.repeat(64) }))}
        onRefresh={vi.fn(async () => {})}
        onInspectFile={vi.fn()}
      />
    );

    // Wait for full document diff rows to load, then untick row 2 (`del:1` & `add:1`)
    const secondRowCheckbox = await screen.findByTestId('gitdiff-row-checkbox-del:1_add:1');
    fireEvent.click(secondRowCheckbox);

    // Untick second file (`src/b.ts`) altogether
    fireEvent.click(screen.getByTestId('gitdiff-direct-checkbox-1'));

    fireEvent.change(screen.getByTestId('gitdiff-commit-message'), { target: { value: 'feat: partial commit' } });
    fireEvent.click(screen.getByTestId('gitdiff-btn-commit'));

    await waitFor(() => {
      expect(onDirectSelectiveCommit).toHaveBeenCalledWith(
        'feat: partial commit',
        [
          {
            path: 'src/a.ts',
            expectedSha256: '1'.repeat(64),
            resolvedContent: 'const a = 10;\nconst b = 2;\n',
          },
        ],
        false,
        false
      );
    });
  });

  it('supports Woody Checked Commit 5-field AI drafting on selected files', async () => {
    render(
      <ChangesView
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
          unstaged: [makeFile('src/a.ts')],
          staged: [],
          conflicted: [],
        }}
        compareBaseRef={null}
        revision={1}
        busy={false}
        initialCommitMode='woody'
        onStage={vi.fn(async () => {})}
        onUnstage={vi.fn(async () => {})}
        onDiscard={vi.fn(async () => {})}
        onApplyHunk={vi.fn(async () => {})}
        onDirectSelectiveCommit={vi.fn(async () => {})}
        onStandardCommit={vi.fn(async () => {})}
        onWriteWorkingFile={vi.fn(async () => ({ sha256: '2'.repeat(64) }))}
        onRefresh={vi.fn(async () => {})}
        onInspectFile={vi.fn()}
      />
    );

    expect(await screen.findByTestId('gitdiff-woody-draft-model')).toBeInTheDocument();
    fireEvent.click(screen.getByText('conversation.explorer.scm.commit.generate'));
    await waitFor(() => {
      const textarea = screen.getByTestId('gitdiff-commit-message') as HTMLTextAreaElement;
      expect(textarea.value).toContain('【修改原因】: fix bug');
      expect(textarea.value).toContain('1. fix a\n2. fix b');
    });
    fireEvent.click(await screen.findByTestId('gitdiff-row-checkbox-del:1_add:1'));
    fireEvent.click(screen.getByText('conversation.explorer.scm.commit.continueCommit'));
    await waitFor(() =>
      expect(mocks.workflowPrepare).toHaveBeenCalledWith(
        expect.objectContaining({
          partialFiles: [
            { path: 'src/a.ts', expectedSha256: '1'.repeat(64), resolvedContent: 'const a = 10;\nconst b = 2;\n' },
          ],
        })
      )
    );
    expect(await screen.findByText('conversation.explorer.scm.commit.commitOnly')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('gitdiff-row-checkbox-del:1_add:1'));
    expect(screen.queryByText('conversation.explorer.scm.commit.commitOnly')).not.toBeInTheDocument();
  });
});
