/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Message } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type {
  CodebaseMemoryConfig,
  CodebaseMemoryFileSnippet,
  CodebaseMemoryInspection,
  CodebaseMemoryStatus,
  CodebaseMemorySymbolInspection,
  InspectionRange,
} from '@/common/types/codebaseMemory/types';
import type { ModuleExpertsFile } from '@/common/types/team/moduleExperts';

const errorMessage = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export type ArchitectureBusyAction =
  | 'sync'
  | 'cancel'
  | 'include'
  | 'architecture'
  | 'lens'
  | 'saveExperts'
  | 'repair'
  | 'reset'
  | 'openExperts'
  | 'config';

/**
 * Live state controller for the native Architecture Workbench.
 * Loads status + structured inspection from codebase-memory, polls ONLY while an index
 * job is actively running, and exposes unified sync, coverage, symbol, and expert mutations.
 */
export function useArchitectureInspector(repoPath: string, active: boolean) {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<CodebaseMemoryStatus | null>(null);
  const [inspection, setInspection] = useState<CodebaseMemoryInspection | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<ArchitectureBusyAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const revRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      revRef.current++;
    };
  }, []);

  const loadAll = useCallback(
    async (silent = false) => {
      if (!repoPath) return;
      const rev = ++revRef.current;
      if (!silent) setLoading(true);
      try {
        const nextStatus = await ipcBridge.codebaseMemory.get.invoke({ repoPath });
        if (!mountedRef.current || revRef.current !== rev) return;
        setStatus(nextStatus);
        setError(null);
        const nextInspection = await ipcBridge.codebaseMemory.inspect.invoke({ repoPath });
        if (!mountedRef.current || revRef.current !== rev) return;
        setInspection(nextInspection);
      } catch (cause) {
        if (!mountedRef.current || revRef.current !== rev) return;
        setError(errorMessage(cause));
      } finally {
        if (mountedRef.current && revRef.current === rev) setLoading(false);
      }
    },
    [repoPath]
  );

  useEffect(() => {
    if (active && repoPath) void loadAll(false);
  }, [active, repoPath, loadAll]);

  // Poll status ONLY while an index run is actively running (zero idle polling).
  const isRunning = status?.phase === 'running';
  useEffect(() => {
    if (!active || !repoPath || !isRunning) return undefined;
    const timer = window.setInterval(() => {
      void ipcBridge.codebaseMemory.get
        .invoke({ repoPath })
        .then((next) => {
          if (!mountedRef.current) return;
          setStatus(next);
          if (next.phase !== 'running') {
            void loadAll(true);
          }
        })
        .catch(() => {
          /* transient polling errors are retried on the next tick */
        });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [active, repoPath, isRunning, loadAll]);

  const runAction = useCallback(
    async (kind: ArchitectureBusyAction, work: () => Promise<void>): Promise<boolean> => {
      if (busy) return false;
      setBusy(kind);
      setError(null);
      try {
        await work();
        return true;
      } catch (cause) {
        if (mountedRef.current) setError(errorMessage(cause));
        return false;
      } finally {
        if (mountedRef.current) setBusy(null);
      }
    },
    [busy]
  );

  const updateConfig = useCallback(
    (patch: Partial<CodebaseMemoryConfig>, autoStart = false) =>
      runAction('config', async () => {
        const current: CodebaseMemoryConfig = status?.config ?? { version: 1, enabled: false, mode: 'full' };
        const nextConfig: CodebaseMemoryConfig = { ...current, ...patch, version: 1 };
        const saved = await ipcBridge.codebaseMemory.save.invoke({ repoPath, config: nextConfig });
        if (!mountedRef.current) return;
        setStatus(saved);
        if (autoStart && nextConfig.enabled && saved.available && saved.phase !== 'running') {
          const started = await ipcBridge.codebaseMemory.start.invoke({ repoPath, language: i18n?.language });
          if (mountedRef.current) setStatus(started);
          if (started.phase !== 'running') await loadAll(true);
        } else {
          await loadAll(true);
        }
      }),
    [i18n?.language, loadAll, repoPath, runAction, status?.config]
  );

  const replaceConfig = useCallback(
    (nextConfig: CodebaseMemoryConfig, autoStart = false) =>
      runAction('config', async () => {
        const payload: CodebaseMemoryConfig = { ...nextConfig, version: 1 };
        const saved = await ipcBridge.codebaseMemory.save.invoke({ repoPath, config: payload });
        if (!mountedRef.current) return;
        setStatus(saved);
        if (autoStart && payload.enabled && saved.available && saved.phase !== 'running') {
          const started = await ipcBridge.codebaseMemory.start.invoke({ repoPath, language: i18n?.language });
          if (mountedRef.current) setStatus(started);
          if (started.phase !== 'running') await loadAll(true);
        } else {
          await loadAll(true);
        }
      }),
    [i18n?.language, loadAll, repoPath, runAction]
  );

  const syncIndex = useCallback(
    (bypassPrecheck = false) =>
      runAction('sync', async () => {
        // Ensure enabled before indexing so the user never hits a separate "save first" wall.
        if (status && !status.config.enabled) {
          const enabled = await ipcBridge.codebaseMemory.save.invoke({
            repoPath,
            config: { ...status.config, enabled: true, version: 1 },
          });
          if (mountedRef.current) setStatus(enabled);
        }
        const next = await ipcBridge.codebaseMemory.start.invoke({
          repoPath,
          bypassPrecheck,
          language: i18n?.language,
        });
        if (!mountedRef.current) return;
        setStatus(next);
        if (next.phase !== 'running') await loadAll(true);
      }),
    [i18n?.language, loadAll, repoPath, runAction, status]
  );

  const cancelIndex = useCallback(
    () =>
      runAction('cancel', async () => {
        const next = await ipcBridge.codebaseMemory.cancel.invoke({ repoPath });
        if (mountedRef.current) setStatus(next);
        await loadAll(true);
      }),
    [loadAll, repoPath, runAction]
  );

  const includeFolder = useCallback(
    (folder: string) =>
      runAction('include', async () => {
        const next = await ipcBridge.codebaseMemory.include.invoke({ repoPath, folder });
        if (mountedRef.current) setStatus(next);
        if (next.phase !== 'running') await loadAll(true);
      }),
    [loadAll, repoPath, runAction]
  );

  const regenerateArchitecture = useCallback(
    () =>
      runAction('architecture', async () => {
        const next = await ipcBridge.codebaseMemory.architecture.invoke({ repoPath, language: i18n?.language });
        if (mountedRef.current) setStatus(next);
        await loadAll(true);
      }),
    [i18n?.language, loadAll, repoPath, runAction]
  );

  const openLens = useCallback(
    () =>
      runAction('lens', async () => {
        await ipcBridge.codebaseMemory.openLens.invoke({ repoPath });
      }),
    [repoPath, runAction]
  );

  const saveExpertsFile = useCallback(
    (next: ModuleExpertsFile) =>
      runAction('saveExperts', async () => {
        await ipcBridge.codebaseMemory.saveExperts.invoke({ repoPath, file: next });
        if (status?.phase === 'succeeded' && next.experts.length > 0) {
          await ipcBridge.codebaseMemory.moduleCards
            .invoke({ repoPath, refresh: true, language: i18n?.language })
            .catch((): void => undefined);
        }
        await loadAll(true);
      }),
    [i18n?.language, loadAll, repoPath, runAction, status?.phase]
  );

  const repairExperts = useCallback(
    () =>
      runAction('repair', async () => {
        const repaired = await ipcBridge.codebaseMemory.repairExperts.invoke({ repoPath });
        if (status?.phase === 'succeeded' && repaired?.saved?.experts.length) {
          await ipcBridge.codebaseMemory.moduleCards
            .invoke({ repoPath, refresh: true, language: i18n?.language })
            .catch((): void => undefined);
        }
        await loadAll(true);
        Message.success(
          t('conversation.codebaseMemory.modules.repairExpertsDone', {
            kept: repaired?.saved?.experts.length ?? 0,
            dropped: repaired?.dropped ?? 0,
            backup: repaired?.backup ?? '',
          })
        );
      }),
    [i18n?.language, loadAll, repoPath, runAction, status?.phase, t]
  );

  const resetExperts = useCallback(
    () =>
      runAction('reset', async () => {
        const result = await ipcBridge.codebaseMemory.resetExperts.invoke({ repoPath });
        await loadAll(true);
        if (result?.backup) {
          Message.success(t('conversation.codebaseMemory.modules.resetExpertsDone', { backup: result.backup }));
        }
      }),
    [loadAll, repoPath, runAction, t]
  );

  const openExpertsFile = useCallback(
    () =>
      runAction('openExperts', async () => {
        await ipcBridge.codebaseMemory.openExpertsFile.invoke({ repoPath });
      }),
    [repoPath, runAction]
  );

  const inspectSymbol = useCallback(
    (query: string): Promise<CodebaseMemorySymbolInspection> =>
      ipcBridge.codebaseMemory.inspectSymbol.invoke({ repoPath, query }),
    [repoPath]
  );

  const readFileSnippet = useCallback(
    (relativePath: string, highlightRanges?: InspectionRange[]): Promise<CodebaseMemoryFileSnippet> =>
      ipcBridge.codebaseMemory.readFileSnippet.invoke({ repoPath, relativePath, highlightRanges }),
    [repoPath]
  );

  return {
    status,
    inspection,
    loading,
    busy,
    error,
    reload: () => loadAll(false),
    updateConfig,
    replaceConfig,
    syncIndex,
    cancelIndex,
    includeFolder,
    regenerateArchitecture,
    openLens,
    saveExpertsFile,
    repairExperts,
    resetExperts,
    openExpertsFile,
    inspectSymbol,
    readFileSnippet,
  };
}
