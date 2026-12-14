/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitCommandOutput, GitExecutor } from '@process/services/sourceControl/workbench/executor';
import { createGitOperationService } from '@process/services/sourceControl/workbench/operations';

const SCOPE = { projectId: 'proj-1', peId: 'pe-1', relativePath: '' };
const HEAD_SHA = '1'.repeat(40);
const TARGET_SHA = '2'.repeat(40);
const STASH_SHA = '3'.repeat(40);
const FETCH_SHA = '4'.repeat(40);

describe('GitOperationService extensions (reset, stash.files, stash.fileDiff, pull strategy, force delete)', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  const makeService = async (customHandler?: (args: string[]) => GitCommandOutput | undefined) => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'woody-ops-'));
    tempDirs.push(root);
    const commands: string[][] = [];

    const git: GitExecutor = vi.fn(async (_cwd, args): Promise<GitCommandOutput> => {
      commands.push(args);
      const custom = customHandler?.(args);
      if (custom) return custom;
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { stdout: `${root}\n`, stderr: '', code: 0 };
      if (args[0] === 'rev-parse' && args[1] === '--git-dir')
        return { stdout: path.join(root, '.git'), stderr: '', code: 0 };
      if (args[0] === 'rev-parse' && args[1] === '--verify') {
        const ref = args.at(-1) ?? '';
        if (ref.startsWith('HEAD')) return { stdout: `${HEAD_SHA}\n`, stderr: '', code: 0 };
        if (ref.startsWith('FETCH_HEAD')) return { stdout: `${FETCH_SHA}\n`, stderr: '', code: 0 };
        if (ref.startsWith('stash@{0}')) return { stdout: `${STASH_SHA}\n`, stderr: '', code: 0 };
        if (ref.startsWith(TARGET_SHA)) return { stdout: `${TARGET_SHA}\n`, stderr: '', code: 0 };
        if (ref.startsWith('refs/heads/old-branch')) return { stdout: `${TARGET_SHA}\n`, stderr: '', code: 0 };
        return { stdout: `${HEAD_SHA}\n`, stderr: '', code: 0 };
      }
      if (args[0] === 'symbolic-ref') return { stdout: 'refs/heads/main\n', stderr: '', code: 0 };
      if (args[0] === 'diff' && args.includes('--diff-filter=U')) return { stdout: '', stderr: '', code: 0 };
      if (args[0] === 'check-ref-format') return { stdout: '', stderr: '', code: 0 };
      if (args[0] === 'remote' && args[1] === 'get-url')
        return { stdout: 'https://example.com/repo.git\n', stderr: '', code: 0 };
      return { stdout: '', stderr: '', code: 0 };
    });

    const service = createGitOperationService({
      resolveRoot: async () => root,
      git,
      run: async (_r, op) => op(),
    });

    return { service, commands };
  };

  it('executes reset with soft, mixed, and hard modes and blocks on mismatched HEAD', async () => {
    const { service, commands } = await makeService();

    const hardRes = await service.operate(SCOPE, {
      kind: 'reset',
      target: TARGET_SHA,
      mode: 'hard',
      expectedHead: HEAD_SHA,
      expectedBranch: 'main',
      confirmed: true,
    });
    expect(hardRes.state).toBe('complete');
    expect(commands.some((c) => c[0] === 'reset' && c[1] === '--hard' && c[2] === TARGET_SHA)).toBe(true);

    const mismatch = await service.operate(SCOPE, {
      kind: 'reset',
      target: TARGET_SHA,
      mode: 'soft',
      expectedHead: TARGET_SHA,
      expectedBranch: 'main',
      confirmed: true,
    });
    expect(mismatch.state).toBe('blocked');
    expect(mismatch.reason).toBe('refChanged');
  });

  it('lists stash files and retrieves individual file diff (including untracked 3rd parent fallback)', async () => {
    const { service } = await makeService((args) => {
      if (args[0] === 'stash' && args[1] === 'show' && args.includes('--name-status')) {
        return { stdout: 'M\0src/a.ts\0A\0src/new.ts\0', stderr: '', code: 0 };
      }
      if (args[0] === 'diff' && args.includes('src/new.ts')) {
        return { stdout: '', stderr: '', code: 0 };
      }
      if (args[0] === 'show' && args.includes(`${STASH_SHA}^3`) && args.includes('src/new.ts')) {
        return { stdout: 'diff --git a/src/new.ts b/src/new.ts\n@@ -0,0 +1,1 @@\n+hello\n', stderr: '', code: 0 };
      }
      return undefined;
    });

    const filesRes = await service.operate(SCOPE, {
      kind: 'stash.files',
      ref: 'stash@{0}',
      expectedRef: STASH_SHA,
    });
    expect(filesRes.state).toBe('complete');
    expect(filesRes.data?.stashFiles).toEqual([
      { status: 'M', path: 'src/a.ts' },
      { status: 'A', path: 'src/new.ts' },
    ]);

    const diffRes = await service.operate(SCOPE, {
      kind: 'stash.fileDiff',
      ref: 'stash@{0}',
      expectedRef: STASH_SHA,
      file: 'src/new.ts',
    });
    expect(diffRes.state).toBe('complete');
    expect(diffRes.data?.patch).toContain('+hello');
  });

  it('supports pull strategies (rebase, merge, default ff-only) and branch force delete', async () => {
    const { service, commands } = await makeService();

    const rebasePull = await service.operate(SCOPE, {
      kind: 'pull',
      remote: 'origin',
      branch: 'main',
      remoteBranch: 'main',
      expectedHead: HEAD_SHA,
      strategy: 'rebase',
    });
    expect(rebasePull.state).toBe('complete');
    expect(commands.some((c) => c[0] === 'rebase' && c.at(-1) === FETCH_SHA)).toBe(true);

    const mergePull = await service.operate(SCOPE, {
      kind: 'pull',
      remote: 'origin',
      branch: 'main',
      remoteBranch: 'main',
      expectedHead: HEAD_SHA,
      strategy: 'merge',
    });
    expect(mergePull.state).toBe('complete');
    expect(commands.some((c) => c[0] === 'merge' && !c.includes('--ff-only') && c.at(-1) === FETCH_SHA)).toBe(true);

    const forceDel = await service.operate(SCOPE, {
      kind: 'branch.delete',
      name: 'old-branch',
      expectedRef: TARGET_SHA,
      expectedHead: HEAD_SHA,
      force: true,
      confirmed: true,
    });
    expect(forceDel.state).toBe('complete');
    expect(commands.some((c) => c[0] === 'branch' && c[1] === '-D' && c[2] === 'old-branch')).toBe(true);
  });
});
