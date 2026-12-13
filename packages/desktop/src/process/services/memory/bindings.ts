import fs from 'node:fs/promises';
import path from 'node:path';
import type { MemoryEntry } from '@/common/types/memory';
import type { CodebaseMemoryStatus } from '@/common/types/codebaseMemory/types';

export type CodeStatus = (workspace: string) => Promise<CodebaseMemoryStatus>;
const normalize = (value: string) => value.trim().replace(/\\/g, '/').toLowerCase();

/** Explain explicit code bindings using only a current project graph. */
export async function impactedModules(entry: MemoryEntry, workspace: string, status?: CodeStatus) {
  if (!entry.links || !status) return [];
  const graph = await status(workspace).catch((): undefined => undefined);
  if (!graph?.config.enabled || graph.phase !== 'succeeded' || graph.architecture?.error) return [];
  const keys = new Set(
    entry.links
      .split(/[,，\n]/)
      .map(normalize)
      .filter(Boolean)
      .slice(0, 16)
  );
  return (graph.architecture?.modules ?? [])
    .filter((mod) =>
      [mod.id, ...mod.files, ...mod.functions, ...mod.experts].some((value) => keys.has(normalize(value)))
    )
    .map(({ id, experts }) => ({ id, experts }));
}

/** Match explicit paths, symbols and the related module or expert from the current code graph. */
export async function linkedNotes(
  entries: MemoryEntry[],
  workspace: string,
  text: string,
  status?: CodeStatus
): Promise<MemoryEntry[]> {
  if (!entries.some((e) => e.links)) return entries;
  const graph = await status?.(workspace).catch((): undefined => undefined);
  const modules =
    graph?.config.enabled && graph.phase === 'succeeded' && !graph.architecture?.error
      ? (graph.architecture?.modules ?? [])
      : [];
  const words = new Set(normalize(text).match(/[a-z0-9_./-]+/g) ?? []);
  const linked = new Set<string>();
  for (const mod of modules) {
    const keys = [mod.id, ...mod.experts, ...mod.files, ...mod.functions].map(normalize);
    if (keys.some((key) => words.has(key))) for (const key of keys) linked.add(key);
  }
  const root = path.resolve(workspace);
  const stamps = new Map<string, Promise<number>>();
  const stamp = (file: string) => {
    const value =
      stamps.get(file) ??
      fs
        .stat(file)
        .then((s) => s.mtimeMs)
        .catch(() => Infinity);
    stamps.set(file, value);
    return value;
  };
  return Promise.all(
    entries.map(async (entry) => {
      if (!entry.links) return entry;
      const keys = entry.links
        .split(/[,，\n]/)
        .map((k) => k.trim())
        .filter(Boolean)
        .slice(0, 16);
      const files = keys.filter((k) => /\.[a-z0-9]+$/i.test(k));
      const relevant = keys.some((k) => words.has(normalize(k)) || linked.has(normalize(k)));
      const times = await Promise.all(
        files.map((key) => {
          const full = path.resolve(root, key.replace(/\\/g, '/'));
          const relative = path.relative(root, full);
          return relative.startsWith('..') || path.isAbsolute(relative) ? Infinity : stamp(full);
        })
      );
      return {
        ...entry,
        linked: relevant,
        stale: times.some((time) => time > entry.updatedAt) || graph?.phase === 'stale',
      };
    })
  );
}
