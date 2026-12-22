/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useSyncExternalStore } from 'react';

export type GitDiffViewKind = 'changes' | 'commits' | 'stashes' | 'fileInspector';

export type GitDiffNavRequest =
  | {
      id: number;
      projectId: string;
      repoId?: string;
      peId?: string;
      kind: 'fileLog' | 'fileBlame' | 'fileDiff';
      /** Repo-relative path to inspect. */
      filePath: string;
    }
  | {
      id: number;
      projectId: string;
      repoId?: string;
      peId?: string;
      kind: 'folderLog';
      /** Repo-relative folder path filter (empty string for repo root). */
      folderPath: string;
    }
  | {
      id: number;
      projectId: string;
      repoId?: string;
      kind: 'openView';
      view: Exclude<GitDiffViewKind, 'fileInspector'>;
      commitHash?: string;
      commitMode?: 'standard' | 'woody';
    };

export type WorkbenchExplorerHostState = {
  /** True while a WorkbenchPage (/team/:id) is mounted for the active project. */
  inWorkbench: boolean;
  /** True while WorkbenchPage is displaying the embedded Git Diff changes tab (hides right Explorer). */
  hideRightExplorer: boolean;
  /** Active project id associated with the mounted WorkbenchPage, if any. */
  workbenchProjectId: string | null;
};

export type GitDiffNavSnapshot = {
  pendingRequest: GitDiffNavRequest | null;
  host: WorkbenchExplorerHostState;
};

let nextRequestId = 1;
let snapshot: GitDiffNavSnapshot = {
  pendingRequest: null,
  host: {
    inWorkbench: false,
    hideRightExplorer: false,
    workbenchProjectId: null,
  },
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): GitDiffNavSnapshot {
  return snapshot;
}

/**
 * Dispatch a cross-panel Git Diff navigation request (from Explorer context menu or Overview card).
 */
export function requestGitDiffNavigation(
  payload:
    | Omit<Extract<GitDiffNavRequest, { kind: 'fileLog' | 'fileBlame' | 'fileDiff' }>, 'id'>
    | Omit<Extract<GitDiffNavRequest, { kind: 'folderLog' }>, 'id'>
    | Omit<Extract<GitDiffNavRequest, { kind: 'openView' }>, 'id'>
): GitDiffNavRequest {
  const request: GitDiffNavRequest = { ...payload, id: nextRequestId++ } as GitDiffNavRequest;
  snapshot = { ...snapshot, pendingRequest: request };
  emit();
  return request;
}

/** Acknowledge and clear a consumed navigation request if its id still matches. */
export function consumeGitDiffNavigation(requestId: number): void {
  if (snapshot.pendingRequest?.id !== requestId) return;
  snapshot = { ...snapshot, pendingRequest: null };
  emit();
}

/** Update WorkbenchPage host flags so Layout and ExplorerContainer adapt seamlessly. */
export function setWorkbenchExplorerHost(next: WorkbenchExplorerHostState): void {
  const cur = snapshot.host;
  if (
    cur.inWorkbench === next.inWorkbench &&
    cur.hideRightExplorer === next.hideRightExplorer &&
    cur.workbenchProjectId === next.workbenchProjectId
  ) {
    return;
  }
  snapshot = { ...snapshot, host: next };
  emit();
}

/** Read the current host state synchronously. */
export function getWorkbenchExplorerHost(): WorkbenchExplorerHostState {
  return snapshot.host;
}

/** Reset store state between unit tests. */
export function resetGitDiffNavStoreForTest(): void {
  nextRequestId = 1;
  snapshot = {
    pendingRequest: null,
    host: {
      inWorkbench: false,
      hideRightExplorer: false,
      workbenchProjectId: null,
    },
  };
  emit();
}

/** React hook subscribing to cross-panel Git Diff navigation and workbench host state. */
export function useGitDiffNav(): GitDiffNavSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
