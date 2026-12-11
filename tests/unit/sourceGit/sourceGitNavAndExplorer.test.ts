/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  explorerContextMenuSections,
  resolveNodeGitRepo,
  type ExplorerGitRepoRef,
  type ExplorerMenuCaps,
} from '@/renderer/pages/conversation/explorer/explorerModel';
import {
  consumeSourceGitNavigation,
  getWorkbenchExplorerHost,
  requestSourceGitNavigation,
  resetSourceGitNavStoreForTest,
  setWorkbenchExplorerHost,
} from '@/renderer/pages/sourceGit/store';

const BASE_CAPS: ExplorerMenuCaps = {
  addToChat: true,
  revealInFolder: true,
  copyRelativePath: true,
  copyAbsolutePath: true,
  newFile: false,
  newDir: false,
  rename: true,
  delete: true,
  remove: false,
};

describe('Explorer Git context menu & repo resolution', () => {
  it('inserts SourceGit menu section between addToChat and path utilities only when enabled', () => {
    expect(
      explorerContextMenuSections({
        ...BASE_CAPS,
        gitFileLog: true,
        gitFileBlame: true,
        gitFileDiff: true,
      })
    ).toEqual([
      ['addToChat'],
      ['gitFileLog', 'gitFileBlame', 'gitFileDiff'],
      ['revealInFolder', 'copyRelativePath', 'copyAbsolutePath'],
      ['rename', 'delete'],
    ]);

    expect(explorerContextMenuSections({ ...BASE_CAPS, gitFolderLog: true })).toEqual([
      ['addToChat'],
      ['gitFolderLog'],
      ['revealInFolder', 'copyRelativePath', 'copyAbsolutePath'],
      ['rename', 'delete'],
    ]);
  });

  it('resolves deepest matching Git repository and avoids sibling prefix collisions', () => {
    const repos: ExplorerGitRepoRef[] = [
      { repo_id: 'r-root', provider_id: 'git', root: { pe_id: 'pe-1', relative_path: '' } },
      { repo_id: 'r-sub', provider_id: 'git', root: { pe_id: 'pe-1', relative_path: 'packages/sub' } },
      { repo_id: 'r-other', provider_id: 'svn', root: { pe_id: 'pe-2', relative_path: '' } },
    ];

    expect(resolveNodeGitRepo('pe-1', 'src/index.ts', repos)).toEqual({
      repoId: 'r-root',
      peId: 'pe-1',
      repoRelativePath: 'src/index.ts',
    });

    // Deepest nested repository wins.
    expect(resolveNodeGitRepo('pe-1', 'packages/sub/lib/a.ts', repos)).toEqual({
      repoId: 'r-sub',
      peId: 'pe-1',
      repoRelativePath: 'lib/a.ts',
    });

    // Sibling folder with matching prefix must NOT match packages/sub.
    expect(resolveNodeGitRepo('pe-1', 'packages/sub2/file.ts', repos)).toEqual({
      repoId: 'r-root',
      peId: 'pe-1',
      repoRelativePath: 'packages/sub2/file.ts',
    });

    // Non-git provider or unbound pe returns null.
    expect(resolveNodeGitRepo('pe-2', 'file.ts', repos)).toBeNull();
    expect(resolveNodeGitRepo('pe-9', 'file.ts', repos)).toBeNull();
  });
});

describe('sourceGitNavStore', () => {
  beforeEach(() => {
    resetSourceGitNavStoreForTest();
  });

  it('publishes and consumes navigation requests by id', () => {
    const req = requestSourceGitNavigation({
      projectId: 'p1',
      repoId: 'r1',
      peId: 'pe1',
      kind: 'fileBlame',
      filePath: 'src/main.ts',
    });
    expect(req.id).toBe(1);

    // Consuming a stale id does not clear the newer request.
    consumeSourceGitNavigation(999);
    const req2 = requestSourceGitNavigation({
      projectId: 'p1',
      kind: 'folderLog',
      folderPath: 'src',
    });
    expect(req2.id).toBe(2);
    consumeSourceGitNavigation(req2.id);
  });

  it('tracks WorkbenchPage explorer host visibility flags', () => {
    expect(getWorkbenchExplorerHost()).toEqual({
      inWorkbench: false,
      hideRightExplorer: false,
      workbenchProjectId: null,
    });

    setWorkbenchExplorerHost({
      inWorkbench: true,
      hideRightExplorer: true,
      workbenchProjectId: 'p1',
    });
    expect(getWorkbenchExplorerHost()).toEqual({
      inWorkbench: true,
      hideRightExplorer: true,
      workbenchProjectId: 'p1',
    });
  });
});
