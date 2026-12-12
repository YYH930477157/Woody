/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type {
  GitOperationOutcome,
  GitOperationProgress,
  GitOperationRequest,
  GitRemote,
  GitStash,
  GitWorktree,
} from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef, GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type { GitWorkingTreeStatus } from '@/common/types/sourceControl/workingTreeTypes';
import { refreshRepo } from '@renderer/pages/conversation/SourceControl/scmStore';

export type SourceGitRepoSnapshot = {
  workingTree: GitWorkingTreeStatus | null;
  refs: GitWorkbenchRef[];
  remotes: GitRemote[];
  stashes: GitStash[];
  worktrees: GitWorktree[];
  loading: boolean;
  error?: string;
  revision: number;
};

export type SourceGitRepoController = SourceGitRepoSnapshot & {
  busy: boolean;
  progress: GitOperationProgress | null;
  lastOutcome: GitOperationOutcome | null;
  clearOutcome: () => void;
  refresh: () => Promise<void>;
  runOperation: (request: GitOperationRequest, options?: { cancellable?: boolean }) => Promise<GitOperationOutcome>;
  cancelActiveOperation: () => Promise<void>;
  stageFiles: (paths: string[]) => Promise<void>;
  unstageFiles: (paths: string[]) => Promise<void>;
  discardFiles: (paths: string[], untrackedPaths?: string[]) => Promise<void>;
  applyHunk: (file: string, patch: string, mode: 'stage' | 'unstage' | 'discard') => Promise<void>;
  commitWorkingTree: (message: string, amend?: boolean) => Promise<void>;
};

const EMPTY_SNAPSHOT: SourceGitRepoSnapshot = {
  workingTree: null,
  refs: [],
  remotes: [],
  stashes: [],
  worktrees: [],
  loading: false,
  revision: 0,
};

const toErrorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Central state & IPC controller for a single Git repository scope inside SourceGit.
 * Coordinates working tree status, refs, remotes, stashes, worktrees, progress-tracked operations,
 * and automatic SCM store refresh after mutations.
 */
export function useSourceGitRepo(
  scope: GitWorkbenchScope | undefined,
  repoId: string | undefined,
  externalTrigger?: unknown
): SourceGitRepoController {
  const [state, setState] = useState<SourceGitRepoSnapshot>(EMPTY_SNAPSHOT);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<GitOperationProgress | null>(null);
  const [lastOutcome, setLastOutcome] = useState<GitOperationOutcome | null>(null);

  const scopeKey = scope ? `${scope.projectId}:${scope.peId}:${scope.relativePath}` : '';
  const activeOpIdRef = useRef<string | null>(null);
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Subscribe to operation progress events (Fetch / Pull / Push).
  useEffect(() => {
    return gitWorkbench.operationProgress.on((event) => {
      if (event.operationId && event.operationId === activeOpIdRef.current) {
        setProgress({ phase: event.phase, percent: event.percent });
      }
    });
  }, []);

  const refresh = useCallback(async () => {
    if (!scope) {
      setState(EMPTY_SNAPSHOT);
      return;
    }
    const seq = ++seqRef.current;
    setState((prev) => ({ ...prev, loading: true, error: undefined }));
    try {
      const [workingTree, refs, remoteRes, stashRes, worktreeRes] = await Promise.all([
        gitWorkbench.workingTreeStatus.invoke({ scope }),
        gitWorkbench.refs.invoke({ scope }),
        gitWorkbench.operate.invoke({ scope, request: { kind: 'remote.list' } }),
        gitWorkbench.operate.invoke({ scope, request: { kind: 'stash.list' } }),
        gitWorkbench.operate.invoke({ scope, request: { kind: 'worktree.list' } }),
      ]);
      if (!mountedRef.current || seq !== seqRef.current) return;
      setState((prev) => ({
        workingTree,
        refs,
        remotes: remoteRes.data?.remotes ?? [],
        stashes: stashRes.data?.stashes ?? [],
        worktrees: worktreeRes.data?.worktrees ?? [],
        loading: false,
        error: undefined,
        revision: prev.revision + 1,
      }));
    } catch (error) {
      if (!mountedRef.current || seq !== seqRef.current) return;
      setState((prev) => ({
        ...prev,
        loading: false,
        error: toErrorMessage(error),
      }));
    }
  }, [scopeKey]);

  // Reset any previous repository's operation banner only when switching repositories;
  // external SCM status refreshes (e.g. from refreshRepo right after Pull/Push) must NOT dismiss errors.
  useEffect(() => {
    setLastOutcome(null);
  }, [scopeKey]);

  useEffect(() => {
    void refresh();
  }, [refresh, externalTrigger]);

  const syncScmAndRefresh = useCallback(async () => {
    if (repoId) {
      void refreshRepo(repoId);
    }
    await refresh();
  }, [repoId, refresh]);

  const runOperation = useCallback(
    async (request: GitOperationRequest, options?: { cancellable?: boolean }): Promise<GitOperationOutcome> => {
      if (!scope) {
        return { state: 'blocked', reason: 'noScope', output: 'No active repository' };
      }
      const operationId = options?.cancellable
        ? `sg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        : undefined;
      if (operationId) activeOpIdRef.current = operationId;
      setBusy(true);
      setProgress(null);
      setLastOutcome(null);
      try {
        const outcome = await gitWorkbench.operate.invoke({ scope, request, operationId });
        if (mountedRef.current) {
          setLastOutcome(outcome);
        }
        await syncScmAndRefresh();
        return outcome;
      } catch (error) {
        const outcome: GitOperationOutcome = {
          state: 'error',
          output: toErrorMessage(error),
        };
        if (mountedRef.current) setLastOutcome(outcome);
        return outcome;
      } finally {
        if (operationId && activeOpIdRef.current === operationId) {
          activeOpIdRef.current = null;
        }
        if (mountedRef.current) {
          setBusy(false);
          setProgress(null);
        }
      }
    },
    [scopeKey, syncScmAndRefresh]
  );

  const cancelActiveOperation = useCallback(async () => {
    if (!scope || !activeOpIdRef.current) return;
    await gitWorkbench.cancel.invoke({ scope, operationId: activeOpIdRef.current });
  }, [scopeKey]);

  const runWorkingTreeMutation = useCallback(
    async (task: () => Promise<void>) => {
      if (!scope) return;
      setBusy(true);
      try {
        await task();
        await syncScmAndRefresh();
      } catch (error) {
        if (mountedRef.current) {
          setLastOutcome({ state: 'error', output: toErrorMessage(error) });
        }
        throw error;
      } finally {
        if (mountedRef.current) setBusy(false);
      }
    },
    [scopeKey, syncScmAndRefresh]
  );

  const stageFiles = useCallback(
    async (paths: string[]) => {
      if (!scope || paths.length === 0) return;
      await runWorkingTreeMutation(() => gitWorkbench.workingTreeStage.invoke({ scope, request: { paths } }));
    },
    [scopeKey, runWorkingTreeMutation]
  );

  const unstageFiles = useCallback(
    async (paths: string[]) => {
      if (!scope || paths.length === 0) return;
      await runWorkingTreeMutation(() => gitWorkbench.workingTreeUnstage.invoke({ scope, request: { paths } }));
    },
    [scopeKey, runWorkingTreeMutation]
  );

  const discardFiles = useCallback(
    async (paths: string[], untrackedPaths?: string[]) => {
      if (!scope || (paths.length === 0 && (untrackedPaths?.length ?? 0) === 0)) return;
      await runWorkingTreeMutation(() =>
        gitWorkbench.workingTreeDiscard.invoke({ scope, request: { paths, untrackedPaths } })
      );
    },
    [scopeKey, runWorkingTreeMutation]
  );

  const applyHunk = useCallback(
    async (file: string, patch: string, mode: 'stage' | 'unstage' | 'discard') => {
      if (!scope) return;
      await runWorkingTreeMutation(() =>
        gitWorkbench.workingTreeApplyHunk.invoke({ scope, request: { file, patch, mode } })
      );
    },
    [scopeKey, runWorkingTreeMutation]
  );

  const commitWorkingTree = useCallback(
    async (message: string, amend = false) => {
      if (!scope) return;
      await runWorkingTreeMutation(async () => {
        const result = await gitWorkbench.workingTreeCommit.invoke({
          scope,
          request: {
            message,
            amend,
            expectedHead: state.workingTree?.head ?? null,
          },
        });
        if (mountedRef.current) {
          setLastOutcome({ state: 'complete', output: result.output });
        }
      });
    },
    [scopeKey, state.workingTree?.head, runWorkingTreeMutation]
  );

  const clearOutcome = useCallback(() => setLastOutcome(null), []);

  return {
    ...state,
    busy,
    progress,
    lastOutcome,
    clearOutcome,
    refresh,
    runOperation,
    cancelActiveOperation,
    stageFiles,
    unstageFiles,
    discardFiles,
    applyHunk,
    commitWorkingTree,
  };
}
