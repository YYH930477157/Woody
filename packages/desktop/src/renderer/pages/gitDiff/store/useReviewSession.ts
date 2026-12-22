/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type { GitPartialFile, GitWorkingTreeStatus } from '@/common/types/sourceControl/workingTreeTypes';
import type { ChangeEntryItem } from '../components/ChangesTree/treeModel';

export type LineSelection = { keys: Set<string>; additions: number; deletions: number };

type Review = {
  message: string;
  strategy: 'direct' | 'staging';
  mode: 'standard' | 'woody';
  focused?: string;
  head?: string | null;
  manual: boolean;
  known: Set<string>;
  added: Set<string>;
  checked: Set<string>;
  reviewed: Map<string, string>;
  partials: Map<string, GitPartialFile>;
  excluded: Map<string, LineSelection>;
};

type Save = () => Promise<boolean>;

function createSession() {
  let state: Review = {
    message: '',
    strategy: 'direct',
    mode: 'standard',
    manual: false,
    known: new Set(),
    added: new Set(),
    checked: new Set(),
    reviewed: new Map(),
    partials: new Map(),
    excluded: new Map(),
  };
  const listeners = new Set<() => void>();
  const pending = new Set<Save>();
  const update = (patch: Partial<Review>) => {
    state = { ...state, ...patch };
    for (const notify of listeners) notify();
  };
  const select = (checked: Set<string>, reset: readonly string[] = []) => {
    const partials = new Map(state.partials);
    const excluded = new Map(state.excluded);
    const added = new Set(state.added);
    for (const path of reset) {
      partials.delete(path);
      excluded.delete(path);
      added.delete(path);
    }
    for (const path of partials.keys()) {
      if (!checked.has(path)) {
        partials.delete(path);
        excluded.delete(path);
      }
    }
    update({ manual: true, checked, partials, excluded, added });
  };
  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    read: () => state,
    update,
    select,
    setMessage: (value: string | ((prev: string) => string)) =>
      update({ message: typeof value === 'string' ? value : value(state.message) }),
    trackSave(save: Save, dirty: boolean) {
      if (dirty) pending.add(save);
      else pending.delete(save);
    },
    async flush() {
      const results = await Promise.all([...pending].map((save) => save()));
      return results.every(Boolean) && pending.size === 0;
    },
    complete(paths: string[]) {
      const checked = new Set(state.checked);
      for (const path of paths) checked.delete(path);
      update({
        message: '',
        checked,
        partials: new Map(),
        excluded: new Map(),
        manual: checked.size > 0 || state.known.size > paths.length,
      });
    },
    reconcile(entries: ChangeEntryItem[], head: string | null) {
      const known = new Set(entries.map((entry) => entry.path));
      const checked = new Set<string>();
      const added = new Set<string>();
      const headChanged = state.head !== undefined && state.head !== head;
      for (const path of known) {
        if (headChanged && state.partials.has(path)) continue;
        if (!state.manual || state.checked.has(path)) checked.add(path);
        if (state.manual && (!state.known.has(path) || state.added.has(path))) added.add(path);
      }
      const retain = <T>(items: Map<string, T>) =>
        new Map([...items].filter(([path]) => !headChanged && known.has(path)));
      update({
        known,
        head,
        checked,
        added,
        manual: state.manual && known.size > 0,
        partials: retain(state.partials),
        excluded: retain(state.excluded),
        reviewed: retain(state.reviewed),
      });
    },
  };
}

// Drafts may contain source code. Keep them in renderer memory only.
const sessions = new Map<string, ReturnType<typeof createSession>>();

/** Share a repository's selection and draft across the sidebar and workbench. */
export function useReviewSession(
  scope?: GitWorkbenchScope,
  entries?: ChangeEntryItem[],
  tree?: GitWorkingTreeStatus | null
) {
  const key = JSON.stringify([scope?.projectId, scope?.peId, scope?.relativePath]);
  const session = useMemo(() => {
    const current = sessions.get(key) ?? createSession();
    sessions.set(key, current);
    return current;
  }, [key]);
  const review = useSyncExternalStore(session.subscribe, session.read);
  useEffect(() => {
    if (tree && entries) session.reconcile(entries, tree.head);
  }, [session, entries, tree]);
  return { session, review };
}

/** Isolate independent workbench tests. */
export function resetReviewSessionsForTest() {
  sessions.clear();
}
