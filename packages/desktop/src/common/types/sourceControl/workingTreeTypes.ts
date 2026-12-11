/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type GitWorkingFileStatus = 'M' | 'A' | 'D' | 'R' | 'C' | 'T' | 'U' | '?';

export type GitWorkingFile = {
  /** Repository-relative path (POSIX `/`-separated). */
  path: string;
  /** Previous path when renamed or copied. */
  oldPath?: string;
  /** Two-character porcelain status code (e.g. `M `, ` M`, `??`, `UU`). */
  xy: string;
  /** Index status code for staged display, or empty when unstaged only. */
  indexStatus: GitWorkingFileStatus | '';
  /** Worktree status code for unstaged display, or empty when staged only. */
  worktreeStatus: GitWorkingFileStatus | '';
  conflicted: boolean;
  untracked: boolean;
};

export type GitActiveOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect' | null;

export type GitWorkingTreeStatus = {
  head: string | null;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  detached: boolean;
  operation: GitActiveOperation;
  staged: GitWorkingFile[];
  unstaged: GitWorkingFile[];
  conflicted: GitWorkingFile[];
};

export type GitWorkingDiffRequest = {
  file: string;
  staged: boolean;
  untracked?: boolean;
};

export type GitWorkingPathsRequest = {
  paths: string[];
};

export type GitWorkingDiscardRequest = {
  paths: string[];
  untrackedPaths?: string[];
};

export type GitHunkApplyMode = 'stage' | 'unstage' | 'discard';

export type GitHunkApplyRequest = {
  file: string;
  patch: string;
  mode: GitHunkApplyMode;
};

export type GitWorkingCommitRequest = {
  message: string;
  amend?: boolean;
  expectedHead?: string | null;
};

export type GitWorkingCommitResult = {
  hash: string;
  output: string;
};

export type GitStashFile = {
  path: string;
  oldPath?: string;
  status: string;
};
