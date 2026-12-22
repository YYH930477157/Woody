/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { GitUndoSummary } from '@/common/types/sourceControl/workingTreeTypes';
import { forUserOperation, type GitExecutor } from '../../executor';
import { OperationBlocked } from '../../operations/engine';
import { assertSafeWorktreeTarget } from './documents';

export type FileUndoSnapshot = {
  relativePath: string;
  existed: boolean;
  bytes?: Buffer;
  mode?: number;
  /** null denotes an absent file after discard. */
  expectedSha256: string | null;
};

type UndoEntry =
  | {
      id: string;
      kind: 'discard' | 'discardHunk';
      label: string;
      createdAt: number;
      files: FileUndoSnapshot[];
    }
  | {
      id: string;
      kind: 'commit';
      label: string;
      createdAt: number;
      fileCount: number;
      newHead: string;
      previousHead: string;
    };

const MAX_UNDO_ENTRIES_PER_REPO = 20;
export const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024;

function normalizeRepoKey(root: string): string {
  const normalized = path.resolve(root).replaceAll('\\', '/');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/** Fingerprint the result of a discard so Undo cannot silently replace later work. */
export async function fileFingerprint(target: string): Promise<string | null> {
  try {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(target)) hash.update(chunk);
    return hash.digest('hex');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function toSummary(entry: UndoEntry): GitUndoSummary {
  return {
    id: entry.id,
    kind: entry.kind,
    label: entry.label,
    fileCount: entry.kind === 'commit' ? entry.fileCount : entry.files.length,
    createdAt: entry.createdAt,
  };
}

/**
 * Bounded per-repository undo stack supporting 1-click rollback recovery (discarded files,
 * discarded hunks, deleted untracked files, and fresh non-merge commits).
 */
export function createWorkingTreeUndoStack() {
  const stacks = new Map<string, UndoEntry[]>();
  let nextId = 1;

  const pushEntry = (root: string, entry: UndoEntry): void => {
    const key = normalizeRepoKey(root);
    const list = stacks.get(key) ?? [];
    list.push(entry);
    while (list.length > MAX_UNDO_ENTRIES_PER_REPO) {
      list.shift();
    }
    stacks.set(key, list);
  };

  return {
    recordSnapshots(root: string, kind: 'discard' | 'discardHunk', label: string, files: FileUndoSnapshot[]): void {
      if (files.length === 0) return;
      const totalBytes = files.reduce((sum, f) => sum + (f.bytes?.byteLength ?? 0), 0);
      if (totalBytes > MAX_SNAPSHOT_BYTES) return;
      pushEntry(root, {
        id: `undo-${nextId++}`,
        kind,
        label,
        createdAt: Date.now(),
        files,
      });
    },

    recordCommit(root: string, label: string, fileCount: number, newHead: string, previousHead: string): void {
      if (!newHead || !previousHead || newHead === previousHead) return;
      pushEntry(root, {
        id: `undo-${nextId++}`,
        kind: 'commit',
        label,
        createdAt: Date.now(),
        fileCount,
        newHead,
        previousHead,
      });
    },

    peek(root: string): GitUndoSummary | null {
      const list = stacks.get(normalizeRepoKey(root));
      const top = list?.at(-1);
      return top ? toSummary(top) : null;
    },

    clear(root: string): void {
      stacks.delete(normalizeRepoKey(root));
    },

    async undo(root: string, git: GitExecutor): Promise<{ undone: boolean; label?: string }> {
      const key = normalizeRepoKey(root);
      const list = stacks.get(key);
      const top = list?.at(-1);
      if (!list || !top) {
        return { undone: false };
      }

      if (top.kind === 'commit') {
        const headRes = await git(root, ['rev-parse', '--verify', 'HEAD'], true);
        const currentHead = headRes.code === 0 ? headRes.stdout.trim() : null;
        if (currentHead !== top.newHead) {
          list.pop();
          throw new OperationBlocked('HEAD has moved since that commit; cannot undo automatically', 'refChanged');
        }
        await forUserOperation(git)(root, ['reset', '--soft', top.previousHead]);
        list.pop();
        return { undone: true, label: top.label };
      }

      // Check the entire batch before restoring even the first file.
      const targets: string[] = [];
      for (const snap of top.files) {
        // eslint-disable-next-line no-await-in-loop
        const target = await assertSafeWorktreeTarget(root, snap.relativePath);
        // eslint-disable-next-line no-await-in-loop
        if ((await fileFingerprint(target)) !== snap.expectedSha256) {
          throw new OperationBlocked('gitDiff.toolbar.undoChanged', 'refChanged');
        }
        targets.push(target);
      }
      for (const [index, snap] of top.files.entries()) {
        const target = targets[index];
        if (snap.existed && snap.bytes !== undefined) {
          // eslint-disable-next-line no-await-in-loop
          await mkdir(path.dirname(target), { recursive: true });
          // eslint-disable-next-line no-await-in-loop
          await writeFile(target, snap.bytes, snap.mode ? { mode: snap.mode } : undefined);
        } else if (!snap.existed) {
          // eslint-disable-next-line no-await-in-loop
          await rm(target, { force: true });
        }
      }
      list.pop();
      return { undone: true, label: top.label };
    },
  };
}

export type WorkingTreeUndoStack = ReturnType<typeof createWorkingTreeUndoStack>;
