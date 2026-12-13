import { useCallback, useEffect, useRef, useState } from 'react';
import { ipcBridge } from '@/common';
import type {
  MemoryDistillResult,
  MemoryEntry,
  MemoryHistory,
  MemoryInput,
  MemoryProject,
  MemorySettings,
  RevisionDecision,
} from '@/common/types/memory';

const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** One workspace's memories, the search over them, and the memory settings. */
export function useMemoryPanel(
  workspace: string | undefined,
  visible: boolean,
  refreshToken: number,
  conversationId?: string
) {
  const [project, setProject] = useState<MemoryProject>();
  const [settings, setSettings] = useState<MemorySettings>();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MemoryEntry[]>();
  const [busy, setBusy] = useState<
    'save' | 'remove' | 'distill' | 'settings' | 'open' | 'sync' | 'history' | 'review'
  >();
  const [history, setHistory] = useState<MemoryHistory>();
  const [error, setError] = useState<string>();
  const [distilled, setDistilled] = useState<MemoryDistillResult>();
  const request = useRef(0);

  const load = useCallback(async () => {
    if (!workspace) return;
    const id = ++request.current;
    try {
      const [next, nextSettings] = await Promise.all([
        ipcBridge.memory.list.invoke({ workspace, conversationId }),
        ipcBridge.memory.getSettings.invoke(),
      ]);
      if (id !== request.current) return;
      setProject(next);
      setSettings(nextSettings);
      setError(undefined);
    } catch (cause) {
      if (id === request.current) setError(errorMessage(cause));
    }
  }, [workspace, conversationId]);

  useEffect(() => {
    if (visible) void load();
  }, [load, visible, refreshToken]);

  useEffect(() => {
    if (!visible || !workspace || !window.electronAPI) return;
    return ipcBridge.memory.changed.on((event) => {
      if (event.workspace === workspace) void load();
    });
  }, [load, visible, workspace]);

  useEffect(() => {
    if (!workspace || !query.trim()) {
      setResults(undefined);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      ipcBridge.memory.search
        .invoke({ workspace, query, conversationId })
        .then((found) => current && setResults(found))
        .catch((cause: unknown) => current && setError(errorMessage(cause)));
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [workspace, query, project, conversationId]);

  useEffect(() => {
    if (!visible || project?.semantic !== 'syncing') return;
    const timer = setTimeout(() => void load(), 1500);
    return () => clearTimeout(timer);
  }, [visible, project, load]);
  const run = async <T>(action: NonNullable<typeof busy>, work: () => Promise<T>): Promise<T | undefined> => {
    if (busy) return undefined;
    setBusy(action);
    setError(undefined);
    try {
      return await work();
    } catch (cause) {
      setError(errorMessage(cause));
      return undefined;
    } finally {
      setBusy(undefined);
    }
  };

  return {
    project,
    settings,
    query,
    setQuery,
    entries: results ?? project?.entries ?? [],
    searching: Boolean(query.trim()),
    busy,
    error,
    distilled,
    history,
    closeHistory: () => setHistory(undefined),
    showHistory: (entry: MemoryEntry) =>
      run('history', async () => {
        if (!workspace || !entry.version) return;
        setHistory(
          await ipcBridge.memory.history.invoke({ workspace, conversationId, file: entry.file, version: entry.version })
        );
      }),
    review: (
      entry: MemoryEntry,
      decision: Omit<RevisionDecision, 'workspace' | 'conversationId' | 'file' | 'version'>
    ) =>
      run('review', async () => {
        if (!workspace || !entry.version) return;
        await ipcBridge.memory.review.invoke({
          workspace,
          conversationId,
          file: entry.file,
          version: entry.version,
          ...decision,
        });
        setHistory(undefined);
        await load();
      }),
    reload: load,
    save: (input: MemoryInput) =>
      run('save', async () => {
        if (!workspace) return undefined;
        const saved = await ipcBridge.memory.save.invoke({ workspace, input });
        await load();
        return saved;
      }),
    remove: (file: string, version?: string) =>
      run('remove', async () => {
        if (!workspace) return;
        await ipcBridge.memory.remove.invoke({ workspace, file, version });
        await load();
        return true;
      }),
    distill: () =>
      run('distill', async () => {
        if (!conversationId) return;
        setDistilled(undefined);
        const result = await ipcBridge.memory.distill.invoke({ conversationId });
        setDistilled(result);
        await load();
      }),
    refresh: () =>
      run('sync', async () => {
        if (workspace) await ipcBridge.memory.refresh.invoke({ workspace });
        await load();
      }),
    importLegacy: (file: string, version: string) =>
      run('save', async () => {
        if (workspace) await ipcBridge.memory.importLegacy.invoke({ workspace, file, version });
        await load();
      }),
    importAllLegacy: () =>
      run('save', async () => {
        if (!workspace) return undefined;
        const result = await ipcBridge.memory.importAllLegacy.invoke({ workspace });
        await load();
        return result;
      }),
    updateSettings: (next: MemorySettings) =>
      run('settings', async () => {
        setSettings(await ipcBridge.memory.setSettings.invoke(next));
        await load();
      }),
    openFolder: () =>
      run('open', async () => {
        if (workspace) await ipcBridge.memory.openFolder.invoke({ workspace });
      }),
  };
}
