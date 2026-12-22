/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { stat } from 'node:fs/promises';
import { createTemporaryGitIndex } from '../../../gitIndexWorkspace';
import type { GitSelectiveCommitRequest, GitWorkingCommitResult } from '@/common/types/sourceControl/workingTreeTypes';
import { forUserOperation, type GitExecutor } from '../../executor';
import { inspectOperation, OperationBlocked, safeOutput } from '../../operations/engine';
import { assertSafeWorktreeTarget, readWorkingFileDocument } from './documents';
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

/** Stage the reviewed text in a private index only while both sides are still complete. */
export async function stagePartialFile(
  root: string,
  git: GitExecutor,
  env: NodeJS.ProcessEnv,
  item: { path: string; oldPath?: string; resolvedContent: string; expectedSha256?: string | null },
  hasHead: boolean
): Promise<void> {
  const doc = await readWorkingFileDocument(root, git, {
    source: 'worktree',
    againstHead: true,
    file: item.path,
    oldPath: item.oldPath,
  });
  if (
    doc.truncated ||
    doc.binary ||
    (item.expectedSha256 !== undefined && (doc.newSha256 ?? null) !== item.expectedSha256)
  ) {
    throw new OperationBlocked('gitDiff.commitBox.selectionChanged', 'refChanged');
  }
  const mode = await detectIndexFileMode(root, git, item.path, hasHead);
  const text = item.resolvedContent.replaceAll('\r\n', '\n');
  const encoded = doc.lineEnding === 'crlf' ? text.replaceAll('\n', '\r\n') : text;
  const run = forUserOperation(git);
  const hashed = await run(root, ['hash-object', '-w', '--stdin', '--path', item.path], false, {
    env,
    input: Buffer.from(encoded, 'utf8'),
  });
  await run(root, ['update-index', '--add', '--cacheinfo', `${mode},${hashed.stdout.trim()},${item.path}`], false, {
    env,
  });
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
  const [operation, unmerged] = await Promise.all([
    inspectOperation(root, git),
    git(root, ['ls-files', '--unmerged', '-z']),
  ]);
  if (operation || unmerged.stdout) {
    throw new OperationBlocked('gitDiff.commitBox.operationInProgress', 'operationInProgress');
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
        await stagePartialFile(
          root,
          git,
          tempIndex.env,
          { ...item, path: normalizedPath, resolvedContent: item.resolvedContent },
          Boolean(currentHead)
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
