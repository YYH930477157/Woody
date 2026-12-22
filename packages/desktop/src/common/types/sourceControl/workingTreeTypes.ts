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
  /** Added line count from numstat when textual. */
  additions?: number;
  /** Deleted line count from numstat when textual. */
  deletions?: number;
  /** True when git numstat marks the file as binary. */
  binary?: boolean;
};

export type GitUndoSummary = {
  id: string;
  kind: 'discard' | 'discardHunk' | 'commit';
  label: string;
  fileCount: number;
  createdAt: number;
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
  canUndo?: GitUndoSummary | null;
};

export type GitWorkingDiffRequest = {
  file: string;
  staged: boolean;
  untracked?: boolean;
};

export type GitFileDocumentSource = 'worktree' | 'staged' | 'compare' | 'commit';

export type GitLineEnding = 'lf' | 'crlf';

export type GitFileDocumentRequest = {
  file: string;
  oldPath?: string;
  source: GitFileDocumentSource;
  /** When true in `worktree` mode, diff directly against HEAD instead of the staging index. */
  againstHead?: boolean;
  /** Base ref or commit hash when source is `compare` or `commit`. */
  baseRef?: string;
  /** Target commit hash when source is `commit`. */
  targetRef?: string;
  untracked?: boolean;
};

export type GitFileDocument = {
  file: string;
  oldPath?: string;
  oldContent: string;
  newContent: string;
  oldExists: boolean;
  newExists: boolean;
  binary: boolean;
  isImage: boolean;
  oldImageDataUrl?: string;
  newImageDataUrl?: string;
  truncated: boolean;
  editable: boolean;
  lineEnding: GitLineEnding;
  /** SHA-256 of the raw working-tree file bytes at read time for conflict-safe saves. */
  newSha256?: string;
};

export type GitWriteWorkingFileRequest = {
  file: string;
  content: string;
  expectedSha256?: string;
  lineEnding?: GitLineEnding;
  discardHunk?: boolean;
};

export type GitWriteWorkingFileResult = {
  sha256: string;
};

export type GitSelectiveCommitFile = {
  path: string;
  oldPath?: string;
  deleted?: boolean;
  /** Resolved file text when committing a partial hunk or line selection without mutating disk. */
  resolvedContent?: string;
  expectedSha256?: string | null;
};

export type GitPartialFile = Required<Pick<GitSelectiveCommitFile, 'path' | 'resolvedContent' | 'expectedSha256'>>;

export type GitSelectiveCommitRequest = {
  message: string;
  amend?: boolean;
  expectedHead?: string | null;
  files: GitSelectiveCommitFile[];
};

export type GitBranchCompareFile = {
  path: string;
  oldPath?: string;
  status: GitWorkingFileStatus;
  untracked: boolean;
  additions?: number;
  deletions?: number;
  binary?: boolean;
};

export type GitBranchCompareResult = {
  baseRef: string;
  mergeBase: string;
  ahead: number;
  behind: number;
  files: GitBranchCompareFile[];
};

export type GitExternalDiffCodeStatus = {
  installed: boolean;
  executable?: string;
};

export type GitWorkingPathsRequest = {
  paths: string[];
};

export type GitWorkingDiscardRequest = {
  paths: string[];
  untrackedPaths?: string[];
  allowWithoutUndo?: boolean;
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
