/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { IProvider } from '@/common/config/storage';
import type { DocLibraryEmbedding, DocLibraryState } from '@/common/types/todo/docLibrary';
import { CAPABILITY_PATTERNS } from '@/common/utils/modelCapabilities';

/** Reading and vector work report progress; poll while it runs. */
const BUSY_REFRESH_MS = 2_000;
/** Agents add documents while the user watches. */
const IDLE_REFRESH_MS = 20_000;

export const DOC_LIBRARY_MODEL_KEY = 'doc-library/model';
export const docLibraryKey = (team_id: string) => `doc-library/${team_id}`;

/** A team's document library, refreshed quickly while documents are read or embedded. */
export function useDocLibrary(team_id: string) {
  const { data, mutate, isLoading, error } = useSWR<DocLibraryState | null>(
    docLibraryKey(team_id),
    () => ipcBridge.docLibrary.state.invoke({ team_id }),
    {
      refreshInterval: (latest) =>
        latest?.busy || latest?.docs.some((doc) => doc.status === 'embedding' || doc.status === 'stale')
          ? BUSY_REFRESH_MS
          : IDLE_REFRESH_MS,
    }
  );
  return { state: data, loading: isLoading, failed: Boolean(error), refresh: mutate };
}

/** The embedding model chosen for every library. */
export function useDocLibraryModel() {
  const { data, mutate } = useSWR<DocLibraryEmbedding | null>(DOC_LIBRARY_MODEL_KEY, () =>
    ipcBridge.docLibrary.model.get.invoke()
  );
  return { model: data, refresh: mutate };
}

/** Models that look like embedding models, by the names the model settings use. */
export const isEmbeddingModelName = (model: string): boolean => CAPABILITY_PATTERNS.embedding.test(model);

/** A provider's models with embedding models first, as the picker lists them. */
export function embeddingFirst(provider: Pick<IProvider, 'models'> | undefined): string[] {
  const models = provider?.models ?? [];
  return [...models.filter(isEmbeddingModelName), ...models.filter((model) => !isEmbeddingModelName(model))];
}

/** The configured model providers. */
export function useProviders() {
  const { data } = useSWR<IProvider[]>('doc-library/providers', () => ipcBridge.mode.listProviders.invoke());
  return data ?? [];
}
