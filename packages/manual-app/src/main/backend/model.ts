/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The model that reads the code and writes. AionCore calls it and keeps its key encrypted; the
 * program only knows one, under an id of its own.
 */

import type { Request } from '@process/services/memory/hiddenTurn';
import type { ModelInput, ModelKind, ModelSettings } from '../../shared/types';

export const PROVIDER_ID = 'manual-model';
const PROVIDER = `/api/providers/${PROVIDER_ID}`;
const PLATFORMS: Record<ModelKind, string> = { openai: 'custom', anthropic: 'anthropic', gemini: 'gemini' };
/** Gemini has only this one unless the user names another. */
const GEMINI_ADDRESS = 'https://generativelanguage.googleapis.com';

type Provider = { id: string; platform: string; base_url: string; api_key: string; models: string[] };
type Offered = { models?: (string | { id: string; name?: string })[] };
type Checked = { status: string; message?: string };

const kindOf = (platform: string): ModelKind =>
  (Object.entries(PLATFORMS) as [ModelKind, string][]).find(([, name]) => name === platform)?.[0] ?? 'openai';

/** Addresses are often copied with the path of the call at the end. */
export const cleanAddress = (address: string): string =>
  address
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(?:chat\/completions|messages|responses|models)$/i, '');

export function createModel(request: Request, chosen: { model: () => string; setModel: (model: string) => void }) {
  const provider = async (): Promise<Provider | null> =>
    (await request<Provider[]>('GET', '/api/providers')).find(({ id }) => id === PROVIDER_ID) ?? null;
  const addressOf = (kind: ModelKind, address: string): string =>
    cleanAddress(address) || (kind === 'gemini' ? GEMINI_ADDRESS : '');

  const get = async (): Promise<ModelSettings | null> => {
    const saved = await provider();
    if (!saved) return null;
    const { platform, base_url, api_key, models } = saved;
    return { kind: kindOf(platform), address: base_url, model: chosen.model() || (models[0] ?? ''), hasKey: !!api_key };
  };

  return {
    get,
    async offered({ kind, address, key }: Omit<ModelInput, 'model'>): Promise<string[]> {
      const base_url = addressOf(kind, address);
      if (!base_url) throw new Error('noAddress');
      const api_key = key?.trim() || ((await provider())?.api_key ?? '');
      const { models = [] } = await request<Offered>('POST', '/api/providers/fetch-models', {
        platform: PLATFORMS[kind],
        base_url,
        api_key,
        try_fix: true,
      });
      return models.map((model) => (typeof model === 'string' ? model : model.id));
    },
    async save({ kind, address, model, key }: ModelInput): Promise<ModelSettings> {
      const base_url = addressOf(kind, address);
      const name = model.trim();
      if (!base_url) throw new Error('noAddress');
      if (!name) throw new Error('noModel');
      const known = await provider();
      const api_key = key?.trim();
      const body = { platform: PLATFORMS[kind], base_url, models: [name], enabled: true };
      // A key left empty is the saved one: the window never has it.
      if (known) await request('PUT', PROVIDER, { ...body, ...(api_key ? { api_key } : {}) });
      else
        await request('POST', '/api/providers', { ...body, id: PROVIDER_ID, name: 'Manual', api_key: api_key ?? '' });
      chosen.setModel(name);
      const saved = await get();
      if (!saved) throw new Error('failed');
      return saved;
    },
    async test(): Promise<string> {
      const saved = await get();
      if (!saved) throw new Error('noModel');
      const { status, message } = await request<Checked>('POST', '/api/agents/provider-health-check', {
        provider_id: PROVIDER_ID,
        model: saved.model,
      });
      return status === 'healthy' ? '' : message || status;
    },
    /** As a chat names it. */
    async forChats(): Promise<{ provider_id: string; model: string; use_model: string }> {
      const saved = await get();
      if (!saved?.model) throw new Error('manualRun.noModel');
      return { provider_id: PROVIDER_ID, model: saved.model, use_model: saved.model };
    },
  };
}
export type Model = ReturnType<typeof createModel>;
