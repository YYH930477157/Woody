/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { lstat, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { GitCommitDiff, GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type {
  GitHunkApplyRequest,
  GitWorkingCommitRequest,
  GitWorkingCommitResult,
  GitWorkingDiffRequest,
  GitWorkingDiscardRequest,
  GitWorkingPathsRequest,
  GitWorkingTreeStatus,
} from '@/common/types/sourceControl/workingTreeTypes';
import { createGitExecutor, forUserOperation, type GitExecutor } from '../../executor';
import { createWorkbenchRootResolver, type GitWorkbenchOptions } from '../../service';
import { repositoryCoordinator } from '../../coordinator';
import { inspectOperation, OperationBlocked, safeOutput } from '../../operations/engine';
import { scopeSchema } from '../../validation';
import { buildUntrackedFilePatch, parsePorcelainV2Status } from './parsers';
import {
  hunkApplyRequestSchema,
  workingCommitRequestSchema,
  workingDiffRequestSchema,
  workingDiscardRequestSchema,
  workingPathsRequestSchema,
} from './validation';
import type { RepositoryRun } from '../../operations';

const MAX_UNTRACKED_DIFF_BYTES = 256 * 1024;

function isNotFoundError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function assertInsideRoot(root: string, relativeFile: string): string {
  const target = path.resolve(root, relativeFile);
  const rel = path.relative(root, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new OperationBlocked('Path escapes repository root', 'invalidInput');
  }
  return target;
}

/**
 * Main-process working tree service supporting SourceGit Local Changes:
 * structured porcelain v2 status, tracked & untracked file diffs, file staging/unstaging/discarding,
 * hunk-level patch staging/unstaging/discarding via `git apply`, and direct / amend commits.
 */
export function createGitWorkingTreeService(
  options: GitWorkbenchOptions & {
    run?: RepositoryRun;
    git?: GitExecutor;
    trash?: (target: string) => Promise<void>;
  }
) {
  const git = options.git ?? createGitExecutor(options.gitPath, true);
  const rootFor = createWorkbenchRootResolver(options, git);
  const run = options.run ?? repositoryCoordinator.run;
  const trash = options.trash ?? ((target: string) => rm(target, { force: true }));

  const hasHead = async (root: string): Promise<string | null> => {
    const res = await git(root, ['rev-parse', '--verify', 'HEAD'], true);
    return res.code === 0 ? res.stdout.trim() : null;
  };

  return {
    async status(scope: GitWorkbenchScope): Promise<GitWorkingTreeStatus> {
      scopeSchema.parse(scope);
      const root = await rootFor(scope);
      const [porcelain, operation] = await Promise.all([
        git(root, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all']),
        inspectOperation(root, git),
      ]);
      return parsePorcelainV2Status(porcelain.stdout, operation);
    },

    async fileDiff(scope: GitWorkbenchScope, request: GitWorkingDiffRequest): Promise<GitCommitDiff> {
      scopeSchema.parse(scope);
      const input = workingDiffRequestSchema.parse(request);
      const root = await rootFor(scope);

      if (input.untracked && !input.staged) {
        const absolute = assertInsideRoot(root, input.file);
        const info = await stat(absolute);
        const truncated = info.size > MAX_UNTRACKED_DIFF_BYTES;
        const buf = await readFile(absolute);
        const slice = truncated ? buf.subarray(0, MAX_UNTRACKED_DIFF_BYTES) : buf;
        if (slice.includes(0)) {
          return { patch: '', binary: true, truncated };
        }
        return {
          patch: buildUntrackedFilePatch(input.file, slice.toString('utf8')),
          binary: false,
          truncated,
        };
      }

      const args = ['diff', '--no-ext-diff', '--no-textconv', '--unified=3'];
      if (input.staged) args.push('--cached');
      args.push('--', input.file);

      const result = await git(root, args, false, { maxBuffer: 512 * 1024, truncate: true });
      return {
        patch: result.stdout,
        binary: /^Binary files .+ differ$/m.test(result.stdout) || /^GIT binary patch$/m.test(result.stdout),
        truncated: result.truncated ?? false,
      };
    },

    async stage(scope: GitWorkbenchScope, request: GitWorkingPathsRequest): Promise<void> {
      scopeSchema.parse(scope);
      const input = workingPathsRequestSchema.parse(request);
      const root = await rootFor(scope);
      await run(root, async () => {
        await forUserOperation(git)(root, ['add', '-A', '--', ...input.paths]);
      });
    },

    async unstage(scope: GitWorkbenchScope, request: GitWorkingPathsRequest): Promise<void> {
      scopeSchema.parse(scope);
      const input = workingPathsRequestSchema.parse(request);
      const root = await rootFor(scope);
      await run(root, async () => {
        const head = await hasHead(root);
        if (head) {
          await forUserOperation(git)(root, ['reset', '-q', 'HEAD', '--', ...input.paths]);
        } else {
          await forUserOperation(git)(root, ['rm', '--cached', '-r', '-f', '--ignore-unmatch', '--', ...input.paths]);
        }
      });
    },

    async discard(scope: GitWorkbenchScope, request: GitWorkingDiscardRequest): Promise<void> {
      scopeSchema.parse(scope);
      const input = workingDiscardRequestSchema.parse(request);
      const root = await rootFor(scope);
      await run(root, async () => {
        const untrackedTargets: string[] = [];
        for (const relPath of input.untrackedPaths ?? []) {
          const target = assertInsideRoot(root, relPath);
          let info: Awaited<ReturnType<typeof lstat>>;
          try {
            // eslint-disable-next-line no-await-in-loop
            info = await lstat(target);
          } catch (error) {
            if (isNotFoundError(error)) continue;
            throw error;
          }
          if (info.isDirectory() && !info.isSymbolicLink()) {
            throw new OperationBlocked(
              'Untracked folders such as nested repositories cannot be discarded here',
              'invalidInput'
            );
          }
          untrackedTargets.push(target);
        }
        if (input.paths.length > 0) {
          await forUserOperation(git)(root, ['checkout', '--', ...input.paths]);
        }
        for (const target of untrackedTargets) {
          // eslint-disable-next-line no-await-in-loop
          await trash(target);
        }
      });
    },

    async applyHunk(scope: GitWorkbenchScope, request: GitHunkApplyRequest): Promise<void> {
      scopeSchema.parse(scope);
      const input = hunkApplyRequestSchema.parse(request);
      const root = await rootFor(scope);
      await run(root, async () => {
        const args = ['apply', '--unidiff-zero', '--whitespace=nowarn'];
        if (input.mode === 'stage') {
          args.push('--cached');
        } else if (input.mode === 'unstage') {
          args.push('--cached', '--reverse');
        } else {
          args.push('--reverse');
        }
        await forUserOperation(git)(root, args, false, {
          input: Buffer.from(input.patch, 'utf8'),
        });
      });
    },

    async commit(scope: GitWorkbenchScope, request: GitWorkingCommitRequest): Promise<GitWorkingCommitResult> {
      scopeSchema.parse(scope);
      const input = workingCommitRequestSchema.parse(request);
      const root = await rootFor(scope);
      return await run(root, async () => {
        const currentHead = await hasHead(root);
        if (input.expectedHead !== undefined && input.expectedHead !== currentHead) {
          throw new OperationBlocked('HEAD changed; refresh before committing', 'refChanged');
        }
        if (input.amend && !currentHead) {
          throw new OperationBlocked('Cannot amend without an existing commit', 'invalidInput');
        }
        const args = ['commit', '-F', '-'];
        if (input.amend) args.push('--amend');
        const res = await forUserOperation(git)(root, args, false, {
          input: Buffer.from(input.message, 'utf8'),
        });
        const newHead = (await hasHead(root)) ?? '';
        return {
          hash: newHead,
          output: safeOutput(res.stdout || res.stderr),
        };
      });
    },
  };
}
