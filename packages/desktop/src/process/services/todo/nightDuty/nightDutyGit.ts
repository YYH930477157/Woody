/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The Git and file calls of night duty, made with Woody's Git runtime. */

import fs from 'fs';
import path from 'path';
import type { GitExecutor } from '@process/services/sourceControl/workbench/executor';
import type { TeamWorktreeService } from '@process/services/sourceControl/workbench/operations/teamWorktree';
import type { NightDutyGit } from './nightDutyService';

type Run = <T>(root: string, operation: () => Promise<T>) => Promise<T>;

/**
 * Paths of `git status --porcelain=v1 -z`. A staged rename lists its old path after the new
 * one; both are kept, so committing them takes the deletion too.
 */
export function parseStatusPaths(stdout: string): string[] {
  const parts = stdout.split('\0');
  const files: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    files.push(entry.slice(3));
    if ((entry[0] === 'R' || entry[0] === 'C') && parts[i + 1]) {
      if (entry[0] === 'R') files.push(parts[i + 1]);
      i++;
    }
  }
  return files;
}

/** Hooks may run on commit; they get more than the quick-read limit. */
const COMMIT_TIMEOUT_MS = 10 * 60 * 1000;

export function createNightDutyGit(options: {
  /** Literal pathspecs, for the paths night duty passes. */
  git: GitExecutor;
  run: Run;
  teamWorktree: TeamWorktreeService;
}): NightDutyGit {
  const { git, run, teamWorktree } = options;
  return {
    async topLevel(folder) {
      try {
        const result = await git(folder, ['rev-parse', '--show-toplevel'], true);
        return result.code === 0 ? path.normalize(result.stdout.trim()) : null;
      } catch {
        return null;
      }
    },
    async mainRoot(root) {
      const result = await git(root, ['worktree', 'list', '--porcelain'], true);
      const line = result.stdout.split(/\r?\n/).find((l) => l.startsWith('worktree '));
      return line ? path.normalize(line.slice('worktree '.length).trim()) : null;
    },
    describe: (root) => teamWorktree.describe(root),
    update: (root, abortOnConflict) => teamWorktree.update(root, abortOnConflict),
    create: (folder, name) => teamWorktree.create(folder, name),
    discard: (worktree) => teamWorktree.discard(worktree),
    async changed(root, files) {
      if (files && files.length === 0) return [];
      const args = ['status', '--porcelain=v1', '-z', '--untracked-files=all'];
      if (files) args.push('--', ...files);
      return parseStatusPaths((await git(root, args)).stdout);
    },
    commit: (root, files, message) =>
      run(root, async () => {
        await git(root, ['add', '-A', '--', ...files]);
        await git(root, ['commit', '-q', '-m', message, '--', ...files], false, { timeoutMs: COMMIT_TIMEOUT_MS });
        return (await git(root, ['rev-parse', 'HEAD'])).stdout.trim();
      }),
    async ignore(root, name) {
      const common = (await git(root, ['rev-parse', '--git-common-dir'])).stdout.trim();
      const exclude = path.join(path.resolve(root, common), 'info', 'exclude');
      let current = '';
      try {
        current = await fs.promises.readFile(exclude, 'utf8');
      } catch {
        /* no exclude file yet */
      }
      if (current.split(/\r?\n/).some((line) => line.trim() === name || line.trim() === `/${name}`)) return;
      await fs.promises.mkdir(path.dirname(exclude), { recursive: true });
      const separator = current && !current.endsWith('\n') ? '\n' : '';
      await fs.promises.appendFile(exclude, `${separator}${name}\n`, 'utf8');
    },
  };
}

/**
 * A folder link: a junction on Windows (no admin rights needed), a symlink elsewhere. The target
 * folder is made when it does not exist yet.
 */
export async function linkFolder(target: string, link: string): Promise<void> {
  await fs.promises.mkdir(target, { recursive: true });
  await fs.promises.symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
}

/** Removes a folder link without touching what it points to. */
export async function unlinkFolder(link: string): Promise<void> {
  const stat = await fs.promises.lstat(link);
  if (!stat.isSymbolicLink()) throw new Error(`${link} is not a link`);
  try {
    await fs.promises.unlink(link);
  } catch {
    await fs.promises.rmdir(link);
  }
}
