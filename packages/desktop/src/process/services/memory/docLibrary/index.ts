/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The document library in the app: the embedding model chosen in the Workbench (one for every
 * library on this computer, kept in the todo data folder), its endpoint and key looked up from the
 * configured model providers in this process only, a team's library found from its workspace, and
 * the `doc_library` tool's answers for agents.
 */

import fs from 'fs';
import path from 'path';
import { httpRequest } from '@/common/adapter/httpBridge';
import type { IProvider } from '@/common/config/storage';
import type { DocLibraryEmbedding, DocLibraryModelTest } from '@/common/types/todo/docLibrary';
import { embedTexts, EmbeddingError, type EmbeddingEndpoint, type FetchLike } from './embedder';
import { createDocLibraryService, type DocLibraryService } from './service';
import { addText, ADD_OUTLINES_MAX, listText, readText, searchText } from './toolText';
import type { ReadResult } from './service';

export type DocLibraryToolRequest = {
  /** What to do; list when left out. */
  op?: 'search' | 'read' | 'add' | 'list';
  workspace?: string;
  query?: string;
  k?: number;
  doc?: string;
  chunk?: number;
  around?: number;
  section?: string;
  path?: string;
};

/** The chosen model, kept as `{ provider_id, model }`; null when none is chosen. */
export function createEmbeddingConfig(file: string) {
  let cached: DocLibraryEmbedding | null | undefined;
  const get = (): DocLibraryEmbedding | null => {
    if (cached !== undefined) return cached;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<DocLibraryEmbedding>;
      cached =
        typeof parsed.provider_id === 'string' && typeof parsed.model === 'string' && parsed.model.trim()
          ? { provider_id: parsed.provider_id, model: parsed.model.trim() }
          : null;
    } catch {
      cached = null;
    }
    return cached;
  };
  const save = async (next: DocLibraryEmbedding | null): Promise<DocLibraryEmbedding | null> => {
    const value =
      next && next.provider_id && next.model.trim()
        ? { provider_id: next.provider_id, model: next.model.trim() }
        : null;
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, `${JSON.stringify(value ?? {}, null, 2)}\n`);
    cached = value;
    return value;
  };
  return { get, save };
}

/** The endpoint and key of a chosen model, from the configured providers. */
export async function resolveEndpoint(
  choice: DocLibraryEmbedding | null,
  providers: () => Promise<IProvider[]>
): Promise<EmbeddingEndpoint | null> {
  if (!choice) return null;
  const provider = (await providers()).find((entry) => entry.id === choice.provider_id);
  if (!provider || !provider.base_url) return null;
  return { base_url: provider.base_url, api_key: provider.api_key, model: choice.model };
}

const backendProviders = async (): Promise<IProvider[]> =>
  (await httpRequest<IProvider[]>('GET', '/api/providers')) ?? [];

const TEST_TIMEOUT_MS = 15_000;

/** Embeds a probe text with a model before it is chosen. */
export async function testEmbeddingModel(
  choice: DocLibraryEmbedding,
  providers: () => Promise<IProvider[]> = backendProviders,
  embed: typeof embedTexts = embedTexts,
  fetchImpl?: FetchLike
): Promise<DocLibraryModelTest> {
  try {
    const endpoint = await resolveEndpoint(choice, providers);
    if (!endpoint) return { ok: false, error: 'provider' };
    const [vector] = await embed(endpoint, ['文档资料库连接测试'], {
      kind: 'passage',
      delays: [500],
      timeoutMs: TEST_TIMEOUT_MS,
      ...(fetchImpl ? { fetchImpl } : {}),
    });
    return vector?.length ? { ok: true, dims: vector.length } : { ok: false, error: 'format' };
  } catch (error) {
    return { ok: false, error: error instanceof EmbeddingError ? `${error.reason}: ${error.message}` : String(error) };
  }
}

/** Answers one `doc_library` call from an agent, as text. */
export async function answerDocLibraryTool(
  service: DocLibraryService,
  request: DocLibraryToolRequest
): Promise<{ text: string; error?: boolean }> {
  const workspace = request.workspace?.trim();
  if (!workspace || !path.isAbsolute(workspace)) {
    return { text: 'This session has no project folder, so it has no document library.', error: true };
  }
  try {
    switch (request.op) {
      case 'search': {
        const query = request.query?.trim();
        if (!query) return { text: 'Give query: the question or words to look for.', error: true };
        return { text: searchText(query, await service.search(workspace, query, request.k)) };
      }
      case 'read': {
        const doc = request.doc?.trim();
        if (!doc) return { text: 'Give doc: the doc id from search or list, or the document title.', error: true };
        return {
          text: readText(
            await service.read(workspace, {
              doc,
              chunk: request.chunk,
              around: request.around,
              section: request.section,
            })
          ),
        };
      }
      case 'add': {
        const target = request.path?.trim();
        if (!target) return { text: 'Give path: a .docx, .xlsx or .pdf file, or a folder of them.', error: true };
        const result = await service.add(workspace, [path.resolve(workspace, target)], 'agent');
        const outlines = new Map<string, ReadResult['outline']>();
        for (const doc of result.added.slice(0, ADD_OUTLINES_MAX)) {
          // oxlint-disable-next-line no-await-in-loop -- at most a few documents
          outlines.set(doc.id, (await service.read(workspace, { doc: doc.id })).outline);
        }
        return { text: addText(result, outlines), error: result.added.length + result.unchanged.length === 0 };
      }
      default:
        return { text: listText(await service.state(workspace)) };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === 'docLibrary.notFound') {
      return { text: 'No such document in the library; doc_library list shows what is there.', error: true };
    }
    console.warn('[DocLibrary] tool call failed:', error);
    return { text: `The document library could not answer: ${message}`, error: true };
  }
}

let app: { service: DocLibraryService; config: ReturnType<typeof createEmbeddingConfig> } | undefined;

/** The app's library service and model choice, made on first use. */
export function getDocLibrary(configFile: string, fetchImpl?: FetchLike) {
  if (!app) {
    const config = createEmbeddingConfig(configFile);
    const service = createDocLibraryService({
      embedding: () => resolveEndpoint(config.get(), backendProviders),
      ...(fetchImpl
        ? {
            embed: (endpoint, texts, options) => embedTexts(endpoint, texts, { fetchImpl, ...options }),
          }
        : {}),
    });
    app = { service, config };
  }
  return app;
}
