import { createHash } from 'node:crypto';
import type { Memory } from 'mem0ai/oss';
import type { MemoryEntry } from '@/common/types/memory';
import type { EmbeddingEndpoint } from './docLibrary/embedder';
import { projectId } from './paths';

export type SemanticIndex = {
  sync(workspace: string, entries: MemoryEntry[]): Promise<void>;
  search(workspace: string, query: string, entries: MemoryEntry[]): Promise<Map<string, number>>;
};

/** A rebuildable Mem0 index. Only IDs of current local notes may be returned to the caller. */
export function createSemanticIndex(
  endpoint: () => Promise<EmbeddingEndpoint | null>,
  env: NodeJS.ProcessEnv = process.env
): SemanticIndex {
  let cached: { key: string; memory: Promise<Memory> } | undefined;
  async function connect() {
    const model = await endpoint();
    if (!model?.model || !model.base_url) throw new Error('memory.noEmbedding');
    const url = env.AION_MEMORY_QDRANT_URL || 'http://127.0.0.1:6333';
    const key = createHash('sha256')
      .update(JSON.stringify([model, url, env.AION_MEMORY_QDRANT_KEY]))
      .digest('hex');
    if (cached?.key === key) return cached.memory;
    // Panel sync and the first chat search can arrive together for an empty collection.
    const memory = initialize(model, url).catch((error: unknown) => {
      if (cached?.memory === memory) cached = undefined;
      throw error;
    });
    cached = { key, memory };
    return memory;
  }
  async function initialize(model: EmbeddingEndpoint, url: string): Promise<Memory> {
    const baseURL = model.base_url.replace(/\/+$/, '').replace(/\/embeddings$/i, '');
    if (!['http:', 'https:'].includes(new URL(baseURL).protocol)) throw new Error('memory.noEmbedding');
    const namespace = createHash('sha256')
      .update(JSON.stringify([baseURL, model.model]))
      .digest('hex')
      .slice(0, 20);
    process.env.MEM0_TELEMETRY = 'false';
    const { Memory } = await import('mem0ai/oss');
    const { QdrantClient } = await import('@qdrant/js-client-rest');
    const client = new QdrantClient({ url, apiKey: env.AION_MEMORY_QDRANT_KEY, timeout: 4000 });
    await client.getCollections();
    return new Memory({
      embedder: { provider: 'openai', config: { baseURL, model: model.model, apiKey: model.api_key || 'local' } },
      // Already distilled by the conversation's own model. Never ask a second model to rewrite these notes.
      llm: { provider: 'openai', config: { baseURL, apiKey: 'unused' } },
      disableHistory: true,
      vectorStore: { provider: 'qdrant', config: { collectionName: 'woody_memory_' + namespace, client } },
    });
  }
  const pending = new Map<string, Promise<void>>();
  return {
    sync(workspace, entries) {
      const scope = projectId(workspace);
      const previous = pending.get(scope) ?? Promise.resolve();
      const next = previous
        .catch(() => {})
        .then(async () => {
          const memory = await connect();
          const { results } = await memory.getAll({
            filters: { user_id: scope },
            topK: Math.max(entries.length + 100, 1000),
          });
          const missing = new Map(entries.map((entry) => [entry.file, entry]));
          for (const item of results) {
            const file = item.metadata?.file;
            if (item.metadata?.project !== scope || typeof file !== 'string') continue;
            if (missing.has(file) && missing.get(file)?.version === item.metadata?.revision) missing.delete(file);
            // eslint-disable-next-line no-await-in-loop
            else await memory.delete(item.id);
          }
          for (const entry of missing.values()) {
            // eslint-disable-next-line no-await-in-loop
            await memory.add([entry.name, entry.description, entry.body].join('\n'), {
              userId: scope,
              infer: false,
              metadata: { project: scope, file: entry.file, revision: entry.version },
            });
          }
        })
        .finally(() => {
          if (pending.get(scope) === next) pending.delete(scope);
        });
      pending.set(scope, next);
      return next;
    },
    async search(workspace, query, entries) {
      const scope = projectId(workspace);
      const memory = await connect();
      const { results } = await memory.search(query, { filters: { user_id: scope }, threshold: 0.35, topK: 12 });
      const local = new Map(entries.map((entry) => [entry.file, entry.version]));
      const scores = new Map<string, number>();
      for (const { metadata, score } of results) {
        const file = metadata?.file;
        if (
          typeof file === 'string' &&
          metadata?.project === scope &&
          local.has(file) &&
          local.get(file) === metadata.revision &&
          typeof score === 'number'
        )
          scores.set(file, score);
      }
      return scores;
    },
  };
}
