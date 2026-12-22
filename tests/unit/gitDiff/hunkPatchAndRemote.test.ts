/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TFunction } from 'i18next';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildHunkPatch, buildSplitDiffRows, parseUnifiedDiff } from '@/common/git/hunkPatch';
import type { GitRemote } from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';
import { explainOutcome, outcomeText } from '@renderer/pages/conversation/SourceControl/Workbench/operationOutcome';
import {
  explorerContextMenuSections,
  resolveNodeGitRepo,
  type ExplorerGitRepoRef,
} from '@/renderer/pages/conversation/explorer/explorerModel';
import {
  defaultRemoteName,
  defaultTarget,
  remoteBranchesOf,
  splitUpstream,
} from '@/renderer/pages/gitDiff/shared/remoteTarget';
import {
  consumeGitDiffNavigation,
  getWorkbenchExplorerHost,
  requestGitDiffNavigation,
  resetGitDiffNavStoreForTest,
  setWorkbenchExplorerHost,
} from '@/renderer/pages/gitDiff/store';

const SAMPLE_MULTI_HUNK = [
  'diff --git a/src/app.ts b/src/app.ts',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1,3 +1,4 @@',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 20;',
  '+const c = 30;',
  '',
].join('\n');

describe('hunkPatch & remoteTarget', () => {
  it('parses unified diffs, builds single-hunk patches, and rejects empty or invalid paths', () => {
    const parsed = parseUnifiedDiff(SAMPLE_MULTI_HUNK);
    expect(parsed.hunks).toHaveLength(1);
    expect(buildSplitDiffRows(parsed.hunks[0])).toHaveLength(3);
    expect(buildHunkPatch('src/app.ts', parsed.hunks[0])).toContain('+const c = 30;');

    expect(() => buildHunkPatch('', parsed.hunks[0])).toThrow('Invalid file path');
  });

  it('resolves longest-prefix upstream targets and returns null when detached or without remotes', () => {
    const remotes: GitRemote[] = [
      { name: 'origin', fetchUrl: 'https://x/o.git', pushUrl: 'https://x/o.git' },
      { name: 'team/a', fetchUrl: 'https://x/ta.git', pushUrl: 'https://x/ta.git' },
    ];
    expect(defaultRemoteName(remotes)).toBe('origin');
    expect(splitUpstream('team/a/feat/x', remotes)).toEqual({ remote: 'team/a', branch: 'feat/x' });
    expect(splitUpstream('missing/x', remotes)).toBeNull();

    const refs: GitWorkbenchRef[] = [
      {
        fullName: 'refs/remotes/origin/dev',
        name: 'origin/dev',
        type: 'remote',
        hash: '1'.repeat(40),
        current: false,
        ahead: 0,
        behind: 0,
      },
    ];
    expect(remoteBranchesOf(refs, 'origin')).toEqual(['dev']);
    expect(defaultTarget({ branch: 'dev', upstream: null }, remotes)).toEqual({
      remote: 'origin',
      remoteBranch: 'dev',
      hasUpstream: false,
    });
    expect(defaultTarget({ branch: null, upstream: null }, remotes)).toBeNull();
  });
});

describe('operationOutcome, gitDiffNavStore & explorerModel', () => {
  const t = ((key: string) => key) as unknown as TFunction;

  beforeEach(() => {
    resetGitDiffNavStoreForTest();
  });

  it('formats explained outcomes and falls back to raw output for unknown reasons', () => {
    expect(explainOutcome({ state: 'error', reason: 'pushRejected', output: 'rejected' }, t).details).toBe('rejected');
    expect(outcomeText({ state: 'error', reason: 'unknown', output: 'fatal: fail' }, t)).toBe('fatal: fail');
  });

  it('publishes/consumes navigation requests by id and resolves deepest nested Git repository', () => {
    const req = requestGitDiffNavigation({ projectId: 'p1', kind: 'fileBlame', filePath: 'src/a.ts' });
    consumeGitDiffNavigation(999);
    expect(req.id).toBe(1);
    consumeGitDiffNavigation(req.id);

    setWorkbenchExplorerHost({ inWorkbench: true, hideRightExplorer: true, workbenchProjectId: 'p1' });
    expect(getWorkbenchExplorerHost().hideRightExplorer).toBe(true);

    const repos: ExplorerGitRepoRef[] = [
      { repo_id: 'r-root', provider_id: 'git', root: { pe_id: 'pe-1', relative_path: '' } },
      { repo_id: 'r-sub', provider_id: 'git', root: { pe_id: 'pe-1', relative_path: 'packages/sub' } },
    ];
    expect(resolveNodeGitRepo('pe-1', 'packages/sub/index.ts', repos)?.repoId).toBe('r-sub');
    expect(resolveNodeGitRepo('pe-9', 'index.ts', repos)).toBeNull();

    expect(
      explorerContextMenuSections({
        addToChat: true,
        revealInFolder: true,
        copyRelativePath: true,
        copyAbsolutePath: true,
        newFile: false,
        newDir: false,
        rename: false,
        delete: false,
        remove: false,
        gitFileDiff: true,
      })
    ).toContainEqual(['gitFileDiff']);
  });
});
