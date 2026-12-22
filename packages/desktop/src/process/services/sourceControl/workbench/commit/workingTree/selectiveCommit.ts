/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFile, stat } from 'node:fs/promises';
import { createTemporaryGitIndex } from '../../../gitIndexWorkspace';
import type { GitSelectiveCommitRequest, GitWorkingCommitResult } from '@/common/types/sourceControl/workingTreeTypes';
import { forUserOperation, type GitExecutor } from '../../executor';
import { OperationBlocked, safeOutput } from '../../operations/engine';
import { assertSafeWorktreeTarget } from './documents';
import type { WorkingTreeUndoStack } from './undoStack';

function isNotFoundError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

async function detectIndexFileMode(
  root: string,
  git: GitExecutor,
  relativeFile: string,
  hasHead: boolean
): Promise<string> {
  if (hasHead) {
    const ls = await git(root, ['ls-tree', 'HEAD', '--', relativeFile], true);
    if (ls.code === 0 && ls.stdout.trim()) {
      const mode = ls.stdout.trim().split(/\s+/)[0];
      if (mode === '100755' || mode === '100644') return mode;
    }
  }
  try {
    const absolute = await assertSafeWorktreeTarget(root, relativeFile);
    const info = await stat(absolute);
    if (process.platform !== 'win32' && (info.mode & 0o111) !== 0) {
      return '100755';
    }
  } catch {
    // Fall back to standard file mode.
  }
  return '100644';
}

async function preserveWorktreeLineEndings(root: string, relativeFile: string, content: string): Promise<string> {
  try {
    const absolute = await assertSafeWorktreeTarget(root, relativeFile);
    const buf = await readFile(absolute);
    if (!buf.includes(0)) {
      const raw = buf.toString('utf8');
      const crlfCount = raw.match(/\r\n/g)?.length ?? 0;
      const lfCount = raw.match(/(?<!\r)\n/g)?.length ?? 0;
      if (crlfCount > 0 && crlfCount >= lfCount) {
        return content.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n');
      }
    }
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
  }
  return content;
}

/**
 * Commit selected files, hunks, or individual lines via an isolated private `GIT_INDEX_FILE`
 * without ever modifying or stashing working-tree files on disk.
 */
export async function commitSelectiveWorkingTree(
  root: string,
  git: GitExecutor,
  request: GitSelectiveCommitRequest,
  undoStack?: WorkingTreeUndoStack
): Promise<GitWorkingCommitResult> {
  const headRes = await git(root, ['rev-parse', '--verify', 'HEAD'], true);
  const currentHead = headRes.code === 0 ? headRes.stdout.trim() : null;

  if (request.expectedHead !== undefined && request.expectedHead !== currentHead) {
    throw new OperationBlocked('HEAD changed; refresh before committing', 'refChanged');
  }
  if (request.amend && !currentHead) {
    throw new OperationBlocked('Cannot amend without an existing commit', 'invalidInput');
  }

  const tempIndex = await createTemporaryGitIndex(root);
  const touchedPaths = new Set<string>();

  try {
    if (currentHead) {
      await git(root, ['read-tree', currentHead], false, { env: tempIndex.env });
    }

    for (const item of request.files) {
      const normalizedPath = item.path.replaceAll('\\', '/');
      touchedPaths.add(normalizedPath);

      if (item.oldPath && item.oldPath !== item.path) {
        const normalizedOld = item.oldPath.replaceAll('\\', '/');
        touchedPaths.add(normalizedOld);
        // eslint-disable-next-line no-await-in-loop
        await forUserOperation(git)(root, ['rm', '--cached', '-f', '--ignore-unmatch', '--', normalizedOld], false, {
          env: tempIndex.env,
        });
      }

      if (item.deleted) {
        // eslint-disable-next-line no-await-in-loop
        await forUserOperation(git)(root, ['rm', '--cached', '-f', '--ignore-unmatch', '--', normalizedPath], false, {
          env: tempIndex.env,
        });
        continue;
      }

      if (item.resolvedContent !== undefined) {
        // eslint-disable-next-line no-await-in-loop
        const mode = await detectIndexFileMode(root, git, normalizedPath, Boolean(currentHead));
        // eslint-disable-next-line no-await-in-loop
        const encoded = await preserveWorktreeLineEndings(root, normalizedPath, item.resolvedContent);
        // eslint-disable-next-line no-await-in-loop
        const hashed = await forUserOperation(git)(
          root,
          ['hash-object', '-w', '--stdin', '--path', normalizedPath],
          false,
          {
            env: tempIndex.env,
            input: Buffer.from(encoded, 'utf8'),
          }
        );
        const blobSha = hashed.stdout.trim();
        // eslint-disable-next-line no-await-in-loop
        await forUserOperation(git)(
          root,
          ['update-index', '--add', '--cacheinfo', `${mode},${blobSha},${normalizedPath}`],
          false,
          { env: tempIndex.env }
        );
        continue;
      }

      // Whole-file selection from working tree: handle both existing and deleted files cleanly.
      let existsOnDisk = false;
      try {
        // eslint-disable-next-line no-await-in-loop
        const abs = await assertSafeWorktreeTarget(root, normalizedPath);
        // eslint-disable-next-line no-await-in-loop
        await stat(abs);
        existsOnDisk = true;
      } catch (error) {
        if (!isNotFoundError(error)) throw error;
      }

      if (existsOnDisk) {
        // eslint-disable-next-line no-await-in-loop
        await forUserOperation(git)(root, ['add', '-A', '--', normalizedPath], false, { env: tempIndex.env });
      } else {
        // eslint-disable-next-line no-await-in-loop
        await forUserOperation(git)(
          root,
          ['rm', '--cached', '-r', '-f', '--ignore-unmatch', '--', normalizedPath],
          false,
          { env: tempIndex.env }
        );
      }
    }

    const commitArgs = ['commit', '-F', '-'];
    if (request.amend) commitArgs.push('--amend');

    const res = await forUserOperation(git)(root, commitArgs, false, {
      env: tempIndex.env,
      input: Buffer.from(request.message, 'utf8'),
    });

    const afterHeadRes = await git(root, ['rev-parse', '--verify', 'HEAD'], true);
    const newHead = afterHeadRes.code === 0 ? afterHeadRes.stdout.trim() : '';

    // Synchronize the real `.git/index` entries for committed paths with the new HEAD so
    // any unselected hunks/lines remaining on disk show up cleanly as unstaged working-tree edits.
    if (newHead && touchedPaths.size > 0) {
      await forUserOperation(git)(root, ['reset', '-q', newHead, '--', ...touchedPaths], true);
    }

    if (!request.amend && currentHead && newHead && undoStack) {
      const subject = request.message.trim().split(/\r?\n/)[0]?.slice(0, 72) || 'commit';
      undoStack.recordCommit(root, subject, request.files.length, newHead, currentHead);
    }

    return {
      hash: newHead,
      output: safeOutput(res.stdout || res.stderr),
    };
  } finally {
    await tempIndex.cleanup();
  }
}
