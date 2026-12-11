/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useSyncExternalStore } from 'react';

export type SourceGitViewKind = 'commits' | 'changes' | 'stashes' | 'fileInspector';

export type SourceGitNavRequest =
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
      view: Exclude<SourceGitViewKind, 'fileInspector'>;
      commitHash?: string;
      commitMode?: 'standard' | 'woody';
    };

export type WorkbenchExplorerHostState = {
  /** True while a WorkbenchPage (/team/:id) is mounted for the active project. */
  inWorkbench: boolean;
  /** True while WorkbenchPage is displaying the embedded SourceGit changes tab (hides right Explorer). */
  hideRightExplorer: boolean;
  /** Active project id associated with the mounted WorkbenchPage, if any. */
  workbenchProjectId: string | null;
};

export type SourceGitNavSnapshot = {
  pendingRequest: SourceGitNavRequest | null;
  host: WorkbenchExplorerHostState;
};

let nextRequestId = 1;
let snapshot: SourceGitNavSnapshot = {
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

function getSnapshot(): SourceGitNavSnapshot {
  return snapshot;
}

/**
 * Dispatch a cross-panel SourceGit navigation request (e.g., from Explorer right-click menu
 * or Overview card). Listeners in WorkbenchPage / SourceGitWorkbench switch view and consume it.
 */
export function requestSourceGitNavigation(
  payload:
    | Omit<Extract<SourceGitNavRequest, { kind: 'fileLog' | 'fileBlame' | 'fileDiff' }>, 'id'>
    | Omit<Extract<SourceGitNavRequest, { kind: 'folderLog' }>, 'id'>
    | Omit<Extract<SourceGitNavRequest, { kind: 'openView' }>, 'id'>
): SourceGitNavRequest {
  const request: SourceGitNavRequest = { ...payload, id: nextRequestId++ } as SourceGitNavRequest;
  snapshot = { ...snapshot, pendingRequest: request };
  emit();
  return request;
}

/** Acknowledge and clear a consumed navigation request if its id still matches. */
export function consumeSourceGitNavigation(requestId: number): void {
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

/** Read the current host state synchronously (for handlers like Explorer right-click). */
export function getWorkbenchExplorerHost(): WorkbenchExplorerHostState {
  return snapshot.host;
}

/** Reset store state between unit tests. */
export function resetSourceGitNavStoreForTest(): void {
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

/** React hook subscribing to cross-panel SourceGit navigation and workbench host state. */
export function useSourceGitNav(): SourceGitNavSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
