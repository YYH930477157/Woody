/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { TODO_MCP_NAME } from '@/common/config/constants';
import type { Request } from '@process/services/memory/hiddenTurn';
import { cleanAddress, createModel } from '../../../packages/manual-app/src/main/backend/model';
import { offerTools } from '../../../packages/manual-app/src/main/backend/tools';

type Provider = { id: string; platform: string; base_url: string; api_key: string; models: string[] };
const SAVED: Provider = {
  id: 'manual-model',
  platform: 'custom',
  base_url: 'https://model.example.com/v1',
  api_key: 'old-key',
  models: ['large'],
};

/** AionCore with one provider, or none. */
function makeCore(saved: Provider | null, answers: Record<string, unknown> = {}) {
  let provider = saved;
  const core = vi.fn(async (method: string, url: string, body?: unknown) => {
    if (method === 'GET' && url === '/api/providers') return provider ? [provider] : [];
    if (url.startsWith('/api/providers') && !url.endsWith('fetch-models')) {
      provider = { ...(provider ?? SAVED), ...(body as Partial<Provider>) };
      return provider;
    }
    return answers[url];
  });
  let name = '';
  const chosen = { model: () => name, setModel: (model: string) => void (name = model) };
  return { core, model: createModel(core as unknown as Request, chosen) };
}

describe('the model', () => {
  it.each([
    ['https://a.example/v1/chat/completions', 'https://a.example/v1'],
    [' https://a.example/v1/ ', 'https://a.example/v1'],
    ['https://a.example/anthropic/v1/messages', 'https://a.example/anthropic/v1'],
  ])('is reached at %s', (typed, address) => {
    expect(cleanAddress(typed)).toBe(address);
  });

  it('keeps its key when the field is left empty', async () => {
    const { core, model } = makeCore(SAVED);
    await model.save({ kind: 'openai', address: SAVED.base_url, model: 'small', key: ' ' });

    const put = core.mock.calls.find(([method]) => method === 'PUT')!;
    expect(put[2]).not.toHaveProperty('api_key');
  });

  it('never gives the key to the window', async () => {
    const { model } = makeCore(SAVED);

    expect(await model.get()).toEqual({ kind: 'openai', address: SAVED.base_url, model: 'large', hasKey: true });
  });

  it('needs an address, but not for Gemini', async () => {
    const { model } = makeCore(null);

    await expect(model.save({ kind: 'openai', address: ' ', model: 'large' })).rejects.toThrow('noAddress');
    await expect(model.save({ kind: 'gemini', address: '', model: '' })).rejects.toThrow('noModel');
    expect((await model.save({ kind: 'gemini', address: '', model: 'pro' })).address).toContain('googleapis.com');
  });

  it('asks for the models with the saved key', async () => {
    const { core, model } = makeCore(SAVED, { '/api/providers/fetch-models': { models: ['a', { id: 'b' }] } });

    expect(await model.offered({ kind: 'openai', address: SAVED.base_url })).toEqual(['a', 'b']);
    expect(core.mock.calls.at(-1)![2]).toMatchObject({ api_key: 'old-key' });
  });

  it('tells what the service said when it does not answer', async () => {
    const url = '/api/agents/provider-health-check';

    expect(await makeCore(SAVED, { [url]: { status: 'healthy' } }).model.test()).toBe('');
    expect(await makeCore(SAVED, { [url]: { status: 'error', message: '401' } }).model.test()).toBe('401');
  });

  it('is asked for before a chat opens without one', async () => {
    await expect(makeCore(null).model.forChats()).rejects.toThrow('manualRun.noModel');
  });
});

describe('the tools of the chats', () => {
  it('are only the two for manuals, run by the program itself', async () => {
    const entry = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'manual-tools-')), 'index.js');
    fs.writeFileSync(entry, '');
    const request = vi.fn(async (method: string) => (method === 'GET' ? [{ id: 'todo', name: TODO_MCP_NAME }] : null));

    expect(await offerTools(request as unknown as Request, entry, 'manual.exe')).toBe('todo');
    const [, , body] = request.mock.calls[0] as unknown as [string, string, { servers: { transport: object }[] }];
    expect(body.servers[0].transport).toMatchObject({
      command: 'manual.exe',
      env: { ELECTRON_RUN_AS_NODE: '1', AIONUI_TODO_TOOLS: 'manual_run,doc_standard' },
    });
  });

  it('are missed at once when the program is not complete', async () => {
    const request = vi.fn();

    await expect(offerTools(request as unknown as Request, 'C:\\gone\\index.js', 'x')).rejects.toThrow(
      'manualRun.noTools'
    );
    expect(request).not.toHaveBeenCalled();
  });
});
