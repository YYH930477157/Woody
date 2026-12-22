/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { lstat, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { GitCommitDiff, GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type {
  GitBranchCompareResult,
  GitExternalDiffCodeStatus,
  GitFileDocument,
  GitFileDocumentRequest,
  GitHunkApplyRequest,
  GitSelectiveCommitRequest,
  GitWorkingCommitRequest,
  GitWorkingCommitResult,
  GitWorkingDiffRequest,
  GitWorkingDiscardRequest,
  GitWorkingPathsRequest,
  GitWorkingTreeStatus,
  GitWriteWorkingFileRequest,
  GitWriteWorkingFileResult,
} from '@/common/types/sourceControl/workingTreeTypes';
import { createGitExecutor, forUserOperation, type GitExecutor } from '../../executor';
import { createWorkbenchRootResolver, type GitWorkbenchOptions } from '../../service';
import { repositoryCoordinator } from '../../coordinator';
import { inspectOperation, OperationBlocked, safeOutput } from '../../operations/engine';
import { scopeSchema } from '../../validation';
import {
  assertSafeWorktreeTarget,
  compareWorkingTreeWithBranch,
  readWorkingFileDocument,
  writeWorkingTreeFile,
} from './documents';
import { detectExternalDiffCode, launchExternalDiffCode } from './externalDiffCode';
import { buildUntrackedFilePatch, parseNumstatZ, parsePorcelainV2Status } from './parsers';
import { commitSelectiveWorkingTree } from './selectiveCommit';
import {
  createWorkingTreeUndoStack,
  fileFingerprint,
  type FileUndoSnapshot,
  MAX_SNAPSHOT_BYTES,
  type WorkingTreeUndoStack,
} from './undoStack';
import {
  branchCompareRequestSchema,
  fileDocumentRequestSchema,
  hunkApplyRequestSchema,
  selectiveCommitRequestSchema,
  workingCommitRequestSchema,
  workingDiffRequestSchema,
  workingDiscardRequestSchema,
  workingPathsRequestSchema,
  writeWorkingFileRequestSchema,
} from './validation';
import type { RepositoryRun } from '../../operations';

const MAX_UNTRACKED_DIFF_BYTES = 256 * 1024;
const MAX_SINGLE_UNDO_FILE_BYTES = 4 * 1024 * 1024;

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

type BeforeDiscard = Omit<FileUndoSnapshot, 'expectedSha256'>;

async function captureUndoSnapshot(root: string, relativeFile: string): Promise<BeforeDiscard | null> {
  const target = assertInsideRoot(root, relativeFile);
  try {
    const info = await lstat(target);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_SINGLE_UNDO_FILE_BYTES) {
      return null;
    }
    const bytes = await readFile(target);
    return {
      relativePath: relativeFile.replaceAll('\\', '/'),
      existed: true,
      bytes,
      mode: info.mode,
    };
  } catch (error) {
    if (isNotFoundError(error)) {
      return {
        relativePath: relativeFile.replaceAll('\\', '/'),
        existed: false,
      };
    }
    return null;
  }
}

/**
 * Main-process working tree service supporting the embedded Git Diff workbench:
 * - Read-only porcelain v2 status enriched with per-file numstat (`+add` / `-del`)
 * - Full-context diff documents, in-place working-tree editing with SHA-256 conflict detection
 * - Private-index selective file/hunk/line commits (`GIT_INDEX_FILE`)
 * - Undoable rollback (files, hunks, untracked deletions, and fresh commits)
 * - Branch comparison (`merge-base`) and external native DiffCode launching
 */
export function createGitWorkingTreeService(
  options: GitWorkbenchOptions & {
    run?: RepositoryRun;
    git?: GitExecutor;
    trash?: (target: string) => Promise<void>;
    openExternalUrl?: (url: string) => Promise<void>;
    undoStack?: WorkingTreeUndoStack;
  }
) {
  const git = options.git ?? createGitExecutor(options.gitPath, true);
  const rootFor = createWorkbenchRootResolver(options, git);
  const run = options.run ?? repositoryCoordinator.run;
  const trash = options.trash ?? ((target: string) => rm(target, { force: true }));
  const undoStack = options.undoStack ?? createWorkingTreeUndoStack();

  const recordDiscard = async (
    root: string,
    kind: 'discard' | 'discardHunk',
    label: string,
    snapshots: BeforeDiscard[],
    removed: ReadonlySet<string> = new Set()
  ) => {
    const files: FileUndoSnapshot[] = [];
    for (const snap of snapshots) {
      if (removed.has(snap.relativePath)) {
        // A file recreated while other paths were going to the trash is already a later edit.
        files.push({ ...snap, expectedSha256: null });
        continue;
      }
      // eslint-disable-next-line no-await-in-loop
      const target = await assertSafeWorktreeTarget(root, snap.relativePath);
      // eslint-disable-next-line no-await-in-loop
      const expectedSha256 = await fileFingerprint(target);
      files.push({ ...snap, expectedSha256 });
    }
    undoStack.recordSnapshots(root, kind, label, files);
  };

  const hasHead = async (root: string): Promise<string | null> => {
    const res = await git(root, ['rev-parse', '--verify', 'HEAD'], true);
    return res.code === 0 ? res.stdout.trim() : null;
  };

  return {
    async status(scope: GitWorkbenchScope): Promise<GitWorkingTreeStatus> {
      scopeSchema.parse(scope);
      const root = await rootFor(scope);
      const [porcelain, operation, unstagedNumstatRes, stagedNumstatRes] = await Promise.all([
        git(root, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all']),
        inspectOperation(root, git),
        git(root, ['diff', '--numstat', '-z', '--'], true),
        git(root, ['diff', '--cached', '--numstat', '-z', '--'], true),
      ]);
      const parsed = parsePorcelainV2Status(porcelain.stdout, operation);
      const unstagedStats = unstagedNumstatRes.code === 0 ? parseNumstatZ(unstagedNumstatRes.stdout) : new Map();
      const stagedStats = stagedNumstatRes.code === 0 ? parseNumstatZ(stagedNumstatRes.stdout) : new Map();

      for (const item of parsed.unstaged) {
        const statInfo = unstagedStats.get(item.path);
        if (statInfo) {
          if (statInfo.additions !== undefined) item.additions = statInfo.additions;
          if (statInfo.deletions !== undefined) item.deletions = statInfo.deletions;
          if (statInfo.binary) item.binary = true;
        }
      }
      for (const item of parsed.staged) {
        const statInfo = stagedStats.get(item.path);
        if (statInfo) {
          if (statInfo.additions !== undefined) item.additions = statInfo.additions;
          if (statInfo.deletions !== undefined) item.deletions = statInfo.deletions;
          if (statInfo.binary) item.binary = true;
        }
      }

      parsed.canUndo = undoStack.peek(root);
      return parsed;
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

    async fileDocument(scope: GitWorkbenchScope, request: GitFileDocumentRequest): Promise<GitFileDocument> {
      scopeSchema.parse(scope);
      const input = fileDocumentRequestSchema.parse(request);
      const root = await rootFor(scope);
      return readWorkingFileDocument(root, git, input);
    },

    async writeFile(scope: GitWorkbenchScope, request: GitWriteWorkingFileRequest): Promise<GitWriteWorkingFileResult> {
      scopeSchema.parse(scope);
      const input = writeWorkingFileRequestSchema.parse(request);
      const root = await rootFor(scope);
      return await run(root, async () => {
        if (!input.discardHunk) return writeWorkingTreeFile(root, input);
        await assertSafeWorktreeTarget(root, input.file);
        const snap = await captureUndoSnapshot(root, input.file);
        if (!snap?.existed) throw new OperationBlocked('gitDiff.toolbar.undoChanged', 'refChanged');
        const result = await writeWorkingTreeFile(root, input);
        undoStack.recordSnapshots(root, 'discardHunk', input.file, [{ ...snap, expectedSha256: result.sha256 }]);
        return result;
      });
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
        const untrackedTargets: Array<{ rel: string; target: string }> = [];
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
          untrackedTargets.push({ rel: relPath, target });
        }

        const snapshots: BeforeDiscard[] = [];
        let bytes = 0;
        for (const relPath of [...input.paths, ...untrackedTargets.map((item) => item.rel)]) {
          // eslint-disable-next-line no-await-in-loop
          const snap = await captureUndoSnapshot(root, relPath);
          bytes += snap?.bytes?.byteLength ?? 0;
          if (!snap || bytes > MAX_SNAPSHOT_BYTES) {
            if (!input.allowWithoutUndo) throw new OperationBlocked('gitDiff.workingCopy.noUndo', 'invalidInput');
            break;
          }
          snapshots.push(snap);
        }

        if (input.paths.length > 0) {
          await forUserOperation(git)(root, ['checkout', '--', ...input.paths]);
        }
        for (const item of untrackedTargets) {
          // eslint-disable-next-line no-await-in-loop
          await trash(item.target);
        }

        const total = input.paths.length + untrackedTargets.length;
        const label = total === 1 ? (input.paths[0] ?? untrackedTargets[0]?.rel ?? 'file') : `${total} files`;
        if (snapshots.length === total) {
          const removed = new Set(untrackedTargets.map(({ rel }) => rel.replaceAll('\\', '/')));
          await recordDiscard(root, 'discard', label, snapshots, removed);
        } else {
          undoStack.clear(root);
        }
      });
    },

    async applyHunk(scope: GitWorkbenchScope, request: GitHunkApplyRequest): Promise<void> {
      scopeSchema.parse(scope);
      const input = hunkApplyRequestSchema.parse(request);
      const root = await rootFor(scope);
      await run(root, async () => {
        const preDiscardSnap = input.mode === 'discard' ? await captureUndoSnapshot(root, input.file) : null;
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
        if (preDiscardSnap) {
          await recordDiscard(root, 'discardHunk', input.file, [preDiscardSnap]);
        }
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
        if (!input.amend && currentHead && newHead) {
          const subject = input.message.trim().split(/\r?\n/)[0]?.slice(0, 72) || 'commit';
          undoStack.recordCommit(root, subject, 1, newHead, currentHead);
        }
        return {
          hash: newHead,
          output: safeOutput(res.stdout || res.stderr),
        };
      });
    },

    async selectiveCommit(
      scope: GitWorkbenchScope,
      request: GitSelectiveCommitRequest
    ): Promise<GitWorkingCommitResult> {
      scopeSchema.parse(scope);
      const input = selectiveCommitRequestSchema.parse(request);
      const root = await rootFor(scope);
      return await run(root, () => commitSelectiveWorkingTree(root, git, input, undoStack));
    },

    async undo(scope: GitWorkbenchScope): Promise<{ undone: boolean; label?: string }> {
      scopeSchema.parse(scope);
      const root = await rootFor(scope);
      return await run(root, () => undoStack.undo(root, git));
    },

    async compareBranch(scope: GitWorkbenchScope, request: { baseRef: string }): Promise<GitBranchCompareResult> {
      scopeSchema.parse(scope);
      const input = branchCompareRequestSchema.parse(request);
      const root = await rootFor(scope);
      return compareWorkingTreeWithBranch(root, git, input.baseRef);
    },

    async externalDiffCodeStatus(): Promise<GitExternalDiffCodeStatus> {
      return detectExternalDiffCode();
    },

    async openExternalDiffCode(
      scope: GitWorkbenchScope,
      openDownloadIfMissing = false
    ): Promise<{ opened: boolean; downloadUrl?: string }> {
      scopeSchema.parse(scope);
      const root = await rootFor(scope);
      return launchExternalDiffCode(root, {
        openExternalUrl: options.openExternalUrl,
        openDownloadIfMissing,
      });
    },
  };
}
