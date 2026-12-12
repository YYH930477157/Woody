/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useSyncExternalStore } from 'react';

export type ArchitectureWorkbenchTab = 'health' | 'flow' | 'deps' | 'symbols';

export type ArchitectureNavRequest = {
  nonce: number;
  repoPath?: string;
  tab?: ArchitectureWorkbenchTab;
  symbol?: string;
  file?: string;
};

export type ArchitectureWorkbenchHostState = {
  inWorkbench: boolean;
  hideRightExplorer: boolean;
  workbenchRepoPath: string | null;
};

type StoreSnapshot = {
  nav: ArchitectureNavRequest;
  host: ArchitectureWorkbenchHostState;
};

let snapshot: StoreSnapshot = {
  nav: { nonce: 0 },
  host: {
    inWorkbench: false,
    hideRightExplorer: false,
    workbenchRepoPath: null,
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

/** Register whether a WorkbenchPage currently hosts the full-width Architecture tab. */
export function setArchitectureWorkbenchHost(next: Partial<ArchitectureWorkbenchHostState>): void {
  const merged: ArchitectureWorkbenchHostState = {
    ...snapshot.host,
    ...next,
  };
  if (
    merged.inWorkbench === snapshot.host.inWorkbench &&
    merged.hideRightExplorer === snapshot.host.hideRightExplorer &&
    merged.workbenchRepoPath === snapshot.host.workbenchRepoPath
  ) {
    return;
  }
  snapshot = { ...snapshot, host: merged };
  emit();
}

/** Request opening the wide Architecture Workbench (optionally focused on a tab, file, or symbol). */
export function requestArchitectureNavigation(input: Omit<ArchitectureNavRequest, 'nonce'>): void {
  snapshot = {
    ...snapshot,
    nav: {
      ...input,
      nonce: snapshot.nav.nonce + 1,
    },
  };
  emit();
}

export function getArchitectureHostSnapshot(): ArchitectureWorkbenchHostState {
  return snapshot.host;
}

export function useArchitectureNav(): ArchitectureNavRequest {
  return useSyncExternalStore(
    subscribe,
    () => snapshot.nav,
    () => snapshot.nav
  );
}

export function useArchitectureHost(): ArchitectureWorkbenchHostState {
  return useSyncExternalStore(
    subscribe,
    () => snapshot.host,
    () => snapshot.host
  );
}
