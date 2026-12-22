/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
import type {
  GitExternalDiffCodeStatus,
  GitSelectiveCommitFile,
  GitWorkingTreeStatus,
  GitWriteWorkingFileRequest,
  GitWriteWorkingFileResult,
} from '@/common/types/sourceControl/workingTreeTypes';
import { refreshRepo } from '@renderer/pages/conversation/SourceControl/scmStore';

export type GitDiffRepoSnapshot = {
  workingTree: GitWorkingTreeStatus | null;
  refs: GitWorkbenchRef[];
  remotes: GitRemote[];
  stashes: GitStash[];
  worktrees: GitWorktree[];
  externalDiffCode: GitExternalDiffCodeStatus;
  loading: boolean;
  error?: string;
  revision: number;
};

export type GitDiffRepoController = GitDiffRepoSnapshot & {
  busy: boolean;
  progress: GitOperationProgress | null;
  lastOutcome: GitOperationOutcome | null;
  clearOutcome: () => void;
  refresh: () => Promise<void>;
  runOperation: (request: GitOperationRequest, options?: { cancellable?: boolean }) => Promise<GitOperationOutcome>;
  cancelActiveOperation: () => Promise<void>;
  stageFiles: (paths: string[]) => Promise<void>;
  unstageFiles: (paths: string[]) => Promise<void>;
  discardFiles: (paths: string[], untrackedPaths?: string[], allowWithoutUndo?: boolean) => Promise<void>;
  applyHunk: (file: string, patch: string, mode: 'stage' | 'unstage' | 'discard') => Promise<void>;
  commitWorkingTree: (message: string, amend?: boolean) => Promise<string>;
  selectiveCommitWorkingTree: (message: string, files: GitSelectiveCommitFile[], amend?: boolean) => Promise<string>;
  undoLastAction: () => Promise<{ undone: boolean; label?: string }>;
  writeWorkingFile: (request: GitWriteWorkingFileRequest) => Promise<GitWriteWorkingFileResult>;
  openExternalDiffCode: (openDownloadIfMissing?: boolean) => Promise<{ opened: boolean; downloadUrl?: string }>;
};

const EMPTY_SNAPSHOT: GitDiffRepoSnapshot = {
  workingTree: null,
  refs: [],
  remotes: [],
  stashes: [],
  worktrees: [],
  externalDiffCode: { installed: false },
  loading: false,
  revision: 0,
};

const toErrorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Central state & IPC controller for a single Git repository scope inside the Git Diff workbench.
 * Supports read-only status/refs polling, private-index selective partial commits, undoable rollbacks,
 * conflict-safe in-place working-tree edits, and launching external native DiffCode.
 */
export function useGitDiffRepo(
  scope: GitWorkbenchScope | undefined,
  repoId: string | undefined,
  externalTrigger?: unknown
): GitDiffRepoController {
  const { t } = useTranslation();
  const [state, setState] = useState<GitDiffRepoSnapshot>(EMPTY_SNAPSHOT);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<GitOperationProgress | null>(null);
  const [lastOutcome, setLastOutcome] = useState<GitOperationOutcome | null>(null);

  const scopeKey = scope ? `${scope.projectId}:${scope.peId}:${scope.relativePath}` : '';
  const loadedScope = useRef(scopeKey);
  const activeOpIdRef = useRef<string | null>(null);
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    return gitWorkbench.operationProgress.on((event) => {
      if (event.operationId && event.operationId === activeOpIdRef.current) {
        setProgress({ phase: event.phase, percent: event.percent });
      }
    });
  }, []);

  useEffect(() => {
    const checkStatus = gitWorkbench.externalDiffCodeStatus?.invoke;
    if (!checkStatus) return;
    void checkStatus()
      .then((res) => {
        if (mountedRef.current && res) {
          setState((prev) => ({ ...prev, externalDiffCode: res }));
        }
      })
      .catch(() => {});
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
      loadedScope.current = scopeKey;
      setState((prev) => ({
        ...prev,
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
        ? `gd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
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
    async <T>(task: () => Promise<T>): Promise<T> => {
      if (!scope) {
        throw new Error('No active repository');
      }
      setBusy(true);
      try {
        const res = await task();
        await syncScmAndRefresh();
        return res;
      } catch (error) {
        const message = toErrorMessage(error);
        if (message.endsWith('gitDiff.workingCopy.noUndo'))
          throw new Error('gitDiff.workingCopy.noUndo', { cause: error });
        const known = [
          'gitDiff.toolbar.undoChanged',
          'gitDiff.commitBox.selectionChanged',
          'gitDiff.commitBox.operationInProgress',
        ] as const;
        const key = known.find((candidate) => message.endsWith(candidate));
        const output = key ? t(key) : message;
        if (mountedRef.current) setLastOutcome({ state: 'error', output });
        throw key ? new Error(output) : error;
      } finally {
        if (mountedRef.current) setBusy(false);
      }
    },
    [scopeKey, syncScmAndRefresh, t]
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
    async (paths: string[], untrackedPaths?: string[], allowWithoutUndo?: boolean) => {
      if (!scope || (paths.length === 0 && (untrackedPaths?.length ?? 0) === 0)) return;
      await runWorkingTreeMutation(() =>
        gitWorkbench.workingTreeDiscard.invoke({ scope, request: { paths, untrackedPaths, allowWithoutUndo } })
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
      if (!scope) throw new Error(t('gitDiff.commitBox.selectionChanged'));
      return runWorkingTreeMutation(async () => {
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
        return result.hash;
      });
    },
    [scopeKey, state.workingTree?.head, runWorkingTreeMutation, t]
  );

  const selectiveCommitWorkingTree = useCallback(
    async (message: string, files: GitSelectiveCommitFile[], amend = false) => {
      if (!scope || (!amend && files.length === 0)) throw new Error(t('gitDiff.commitBox.selectionChanged'));
      return runWorkingTreeMutation(async () => {
        const result = await gitWorkbench.workingTreeSelectiveCommit.invoke({
          scope,
          request: {
            message,
            amend,
            expectedHead: state.workingTree?.head ?? null,
            files,
          },
        });
        if (!result.hash) throw new Error(t('gitDiff.commitBox.selectionChanged'));
        if (mountedRef.current) {
          setLastOutcome({ state: 'complete', output: result.output });
        }
        return result.hash;
      });
    },
    [scopeKey, state.workingTree?.head, runWorkingTreeMutation, t]
  );

  const undoLastAction = useCallback(async () => {
    if (!scope || !gitWorkbench.workingTreeUndo) return { undone: false };
    return await runWorkingTreeMutation(() => gitWorkbench.workingTreeUndo.invoke({ scope }));
  }, [scopeKey, runWorkingTreeMutation]);

  const writeWorkingFile = useCallback(
    async (request: GitWriteWorkingFileRequest): Promise<GitWriteWorkingFileResult> => {
      if (!scope) throw new Error('No active repository');
      const res = await gitWorkbench.workingTreeWriteFile.invoke({ scope, request });
      await syncScmAndRefresh();
      return res;
    },
    [scopeKey, syncScmAndRefresh]
  );

  const openExternalDiffCode = useCallback(
    async (openDownloadIfMissing = false): Promise<{ opened: boolean; downloadUrl?: string }> => {
      if (!scope || !gitWorkbench.externalDiffCodeOpen) return { opened: false };
      return await gitWorkbench.externalDiffCodeOpen.invoke({ scope, openDownloadIfMissing });
    },
    [scopeKey]
  );

  const clearOutcome = useCallback(() => setLastOutcome(null), []);

  return {
    ...(loadedScope.current === scopeKey ? state : EMPTY_SNAPSHOT),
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
    selectiveCommitWorkingTree,
    undoLastAction,
    writeWorkingFile,
    openExternalDiffCode,
  };
}
