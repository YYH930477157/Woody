/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitCommandOutput, GitExecutor } from '@process/services/sourceControl/workbench/executor';
import { createGitWorkingTreeService } from '@process/services/sourceControl/workbench/commit/workingTree';
import {
  buildUntrackedFilePatch,
  parsePorcelainV2Status,
} from '@process/services/sourceControl/workbench/commit/workingTree/parsers';

const SCOPE = { projectId: 'proj-1', peId: 'pe-1', relativePath: '' };
const HEAD_SHA = 'a'.repeat(40);
const NEW_HEAD_SHA = 'b'.repeat(40);

describe('parsePorcelainV2Status & buildUntrackedFilePatch', () => {
  it('parses branch headers, staged/unstaged, renames, conflicts, and untracked entries', () => {
    const porcelain = [
      `# branch.oid ${HEAD_SHA}`,
      '# branch.head feat/sourcegit',
      '# branch.upstream origin/feat/sourcegit',
      '# branch.ab +2 -1',
      '1 MM N... 100644 100644 100644 h1 h2 src/dual.ts',
      '1 .M N... 100644 100644 100644 h1 h2 src/unstaged.ts',
      '1 A. N... 000000 100644 100644 h0 h2 src/staged.ts',
      '2 R. N... 100644 100644 100644 h1 h2 R100 src/newName.ts',
      'src/oldName.ts',
      'u UU N... 100644 100644 100644 100644 h1 h2 h3 src/conflict.ts',
      '? notes/todo.md',
      '',
    ].join('\0');

    const status = parsePorcelainV2Status(porcelain, 'merge');
    expect(status.head).toBe(HEAD_SHA);
    expect(status.branch).toBe('feat/sourcegit');
    expect(status.upstream).toBe('origin/feat/sourcegit');
    expect(status.ahead).toBe(2);
    expect(status.behind).toBe(1);
    expect(status.detached).toBe(false);
    expect(status.operation).toBe('merge');

    expect(status.staged.map((f) => [f.path, f.indexStatus, f.oldPath])).toEqual([
      ['src/dual.ts', 'M', undefined],
      ['src/staged.ts', 'A', undefined],
      ['src/newName.ts', 'R', 'src/oldName.ts'],
    ]);
    expect(status.unstaged.map((f) => [f.path, f.worktreeStatus, f.untracked])).toEqual([
      ['src/dual.ts', 'M', false],
      ['src/unstaged.ts', 'M', false],
      ['notes/todo.md', '?', true],
    ]);
    expect(status.conflicted.map((f) => f.path)).toEqual(['src/conflict.ts']);
  });

  it('handles detached HEAD and unborn initial branch', () => {
    const detached = parsePorcelainV2Status(`# branch.oid ${HEAD_SHA}\0# branch.head (detached)\0`, null);
    expect(detached.detached).toBe(true);
    expect(detached.branch).toBeNull();
    expect(detached.head).toBe(HEAD_SHA);

    const unborn = parsePorcelainV2Status('# branch.oid (initial)\0# branch.head main\0', null);
    expect(unborn.head).toBeNull();
    expect(unborn.branch).toBe('main');
  });

  it('builds synthetic patches for untracked text files with and without trailing newline', () => {
    const normal = buildUntrackedFilePatch('a/b.ts', 'one\ntwo\n');
    expect(normal).toContain('@@ -0,0 +1,2 @@\n+one\n+two\n');
    expect(normal).not.toContain('No newline');

    const noEof = buildUntrackedFilePatch('a/b.ts', 'single');
    expect(noEof).toContain('@@ -0,0 +1,1 @@\n+single\n\\ No newline at end of file\n');

    const empty = buildUntrackedFilePatch('empty.txt', '');
    expect(empty).toContain('new file mode 100644');
    expect(empty).not.toContain('@@');
  });
});

describe('createGitWorkingTreeService', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  const makeTempRepo = async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'woody-wt-'));
    tempDirs.push(dir);
    return dir;
  };

  it('routes stage, unstage, applyHunk, and commit with proper Git args and stdin', async () => {
    const root = await makeTempRepo();
    const calls: Array<{ args: string[]; input?: string }> = [];
    let headNow = HEAD_SHA;

    const git: GitExecutor = vi.fn(async (_cwd, args, _allowFailure, options): Promise<GitCommandOutput> => {
      calls.push({ args, input: options?.input?.toString('utf8') });
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { stdout: `${root}\n`, stderr: '', code: 0 };
      if (args[0] === 'rev-parse' && args[1] === '--verify' && args[2] === 'HEAD') {
        return { stdout: `${headNow}\n`, stderr: '', code: 0 };
      }
      if (args[0] === 'commit') {
        headNow = NEW_HEAD_SHA;
        return { stdout: '[main bbbbbbb] feat: test\n', stderr: '', code: 0 };
      }
      return { stdout: '', stderr: '', code: 0 };
    });

    const service = createGitWorkingTreeService({
      resolveRoot: async () => root,
      git,
      run: async (_r, op) => op(),
    });

    await service.stage(SCOPE, { paths: ['src/a.ts'] });
    expect(calls.at(-1)?.args).toEqual(['add', '-A', '--', 'src/a.ts']);

    await service.unstage(SCOPE, { paths: ['src/a.ts'] });
    expect(calls.at(-1)?.args).toEqual(['reset', '-q', 'HEAD', '--', 'src/a.ts']);

    const patch = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-a\n+b\n';
    await service.applyHunk(SCOPE, { file: 'a.ts', patch, mode: 'stage' });
    expect(calls.at(-1)).toEqual({
      args: ['apply', '--unidiff-zero', '--whitespace=nowarn', '--cached'],
      input: patch,
    });

    await service.applyHunk(SCOPE, { file: 'a.ts', patch, mode: 'unstage' });
    expect(calls.at(-1)?.args).toEqual(['apply', '--unidiff-zero', '--whitespace=nowarn', '--cached', '--reverse']);

    await service.applyHunk(SCOPE, { file: 'a.ts', patch, mode: 'discard' });
    expect(calls.at(-1)?.args).toEqual(['apply', '--unidiff-zero', '--whitespace=nowarn', '--reverse']);

    const res = await service.commit(SCOPE, { message: 'feat: test', expectedHead: HEAD_SHA });
    expect(res.hash).toBe(NEW_HEAD_SHA);
    expect(calls.some((c) => c.args[0] === 'commit' && c.input === 'feat: test')).toBe(true);
  });

  it('reads untracked text and detects binary untracked files while rejecting path traversal', async () => {
    const root = await makeTempRepo();
    await writeFile(path.join(root, 'hello.txt'), 'hello world\n', 'utf8');
    await writeFile(path.join(root, 'bin.dat'), Buffer.from([0, 1, 2, 3]));

    const git: GitExecutor = vi.fn(async (_cwd, args): Promise<GitCommandOutput> => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { stdout: `${root}\n`, stderr: '', code: 0 };
      return { stdout: '', stderr: '', code: 0 };
    });

    const service = createGitWorkingTreeService({
      resolveRoot: async () => root,
      git,
      run: async (_r, op) => op(),
    });

    const textDiff = await service.fileDiff(SCOPE, { file: 'hello.txt', staged: false, untracked: true });
    expect(textDiff.binary).toBe(false);
    expect(textDiff.patch).toContain('+hello world');

    const binDiff = await service.fileDiff(SCOPE, { file: 'bin.dat', staged: false, untracked: true });
    expect(binDiff.binary).toBe(true);

    await expect(service.fileDiff(SCOPE, { file: '../escape.txt', staged: false, untracked: true })).rejects.toThrow();
  });

  it('blocks commit when expectedHead mismatches or amending on unborn repository', async () => {
    const root = await makeTempRepo();
    let unborn = false;

    const git: GitExecutor = vi.fn(async (_cwd, args): Promise<GitCommandOutput> => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { stdout: `${root}\n`, stderr: '', code: 0 };
      if (args[0] === 'rev-parse' && args[1] === '--verify' && args[2] === 'HEAD') {
        return unborn ? { stdout: '', stderr: 'fatal', code: 128 } : { stdout: `${HEAD_SHA}\n`, stderr: '', code: 0 };
      }
      return { stdout: '', stderr: '', code: 0 };
    });

    const service = createGitWorkingTreeService({
      resolveRoot: async () => root,
      git,
      run: async (_r, op) => op(),
    });

    await expect(service.commit(SCOPE, { message: 'msg', expectedHead: NEW_HEAD_SHA })).rejects.toThrow('HEAD changed');

    unborn = true;
    await expect(service.commit(SCOPE, { message: 'msg', amend: true, expectedHead: null })).rejects.toThrow(
      'Cannot amend'
    );
  });

  it('refuses to discard an untracked nested repository and leaves sibling untracked files intact', async () => {
    const root = await makeTempRepo();
    await mkdir(path.join(root, 'nested', '.git'), { recursive: true });
    await writeFile(path.join(root, 'nested', 'keep.txt'), 'nested repo content\n', 'utf8');
    await writeFile(path.join(root, 'sibling.txt'), 'sibling content\n', 'utf8');

    const git: GitExecutor = vi.fn(async (_cwd, args): Promise<GitCommandOutput> => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { stdout: `${root}\n`, stderr: '', code: 0 };
      return { stdout: '', stderr: '', code: 0 };
    });

    const service = createGitWorkingTreeService({
      resolveRoot: async () => root,
      git,
      run: async (_r, op) => op(),
    });

    await expect(service.discard(SCOPE, { paths: [], untrackedPaths: ['sibling.txt', 'nested/'] })).rejects.toThrow(
      'Untracked folders such as nested repositories cannot be discarded here'
    );

    await expect(access(path.join(root, 'nested', '.git'))).resolves.toBeUndefined();
    await expect(access(path.join(root, 'nested', 'keep.txt'))).resolves.toBeUndefined();
    await expect(access(path.join(root, 'sibling.txt'))).resolves.toBeUndefined();
  });

  it('rejects repository root references in untrackedPaths', async () => {
    const root = await makeTempRepo();
    const git: GitExecutor = vi.fn(async (_cwd, args): Promise<GitCommandOutput> => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { stdout: `${root}\n`, stderr: '', code: 0 };
      return { stdout: '', stderr: '', code: 0 };
    });

    const service = createGitWorkingTreeService({
      resolveRoot: async () => root,
      git,
      run: async (_r, op) => op(),
    });

    await expect(service.discard(SCOPE, { paths: [], untrackedPaths: ['.'] })).rejects.toThrow();
    await expect(service.discard(SCOPE, { paths: [], untrackedPaths: ['./'] })).rejects.toThrow();
    await expect(service.discard(SCOPE, { paths: [], untrackedPaths: ['./.'] })).rejects.toThrow();
    await expect(access(root)).resolves.toBeUndefined();
  });

  it('delegates untracked file discard to the injected trash handler without deleting directly', async () => {
    const root = await makeTempRepo();
    const filePath = path.join(root, 'scratch.txt');
    await writeFile(filePath, 'temporary\n', 'utf8');
    const trash = vi.fn(async (_target: string) => {});

    const git: GitExecutor = vi.fn(async (_cwd, args): Promise<GitCommandOutput> => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { stdout: `${root}\n`, stderr: '', code: 0 };
      return { stdout: '', stderr: '', code: 0 };
    });

    const service = createGitWorkingTreeService({
      resolveRoot: async () => root,
      git,
      run: async (_r, op) => op(),
      trash,
    });

    await service.discard(SCOPE, { paths: [], untrackedPaths: ['scratch.txt'] });

    expect(trash).toHaveBeenCalledTimes(1);
    expect(trash).toHaveBeenCalledWith(filePath);
    await expect(access(filePath)).resolves.toBeUndefined();
  });
});
