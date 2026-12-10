/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IProvider } from '@/common/config/storage';
import type { DocSearchResult } from '@/common/types/todo/docLibrary';
import { EmbeddingError } from '@process/services/memory/docLibrary/embedder';
import {
  answerDocLibraryTool,
  createEmbeddingConfig,
  resolveEndpoint,
  testEmbeddingModel,
} from '@process/services/memory/docLibrary';
import { createDocLibraryService } from '@process/services/memory/docLibrary/service';
import { searchText } from '@process/services/memory/docLibrary/toolText';

vi.mock('@/common/adapter/httpBridge', () => ({ httpRequest: vi.fn() }));

let dir: string;
beforeEach(async () => {
  dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'doc-library-tool-'));
});
afterEach(async () => {
  await fs.promises.rm(dir, { recursive: true, force: true });
});

const provider = (overrides: Partial<IProvider> = {}): IProvider => ({
  id: 'p1',
  platform: 'custom',
  name: '内网模型',
  base_url: 'http://10.1.2.3:8000/v1',
  api_key: 'secret',
  models: ['Qwen3-Embedding-4B'],
  ...overrides,
});

describe('the chosen embedding model', () => {
  it('is saved and read back, trimmed', async () => {
    const file = path.join(dir, 'doc-library.json');
    await createEmbeddingConfig(file).save({ provider_id: 'p1', model: ' Qwen3-Embedding-4B ' });
    expect(createEmbeddingConfig(file).get()).toEqual({ provider_id: 'p1', model: 'Qwen3-Embedding-4B' });
  });

  it('reads as none when cleared or when the file is damaged', async () => {
    const file = path.join(dir, 'doc-library.json');
    const config = createEmbeddingConfig(file);
    await config.save(null);
    expect(createEmbeddingConfig(file).get()).toBeNull();
    await fs.promises.writeFile(file, '{oops');
    expect(createEmbeddingConfig(file).get()).toBeNull();
  });

  it('finds its endpoint and key among the providers, or nothing when the provider is gone', async () => {
    const providers = async () => [provider()];
    expect(await resolveEndpoint({ provider_id: 'p1', model: 'm' }, providers)).toEqual({
      base_url: 'http://10.1.2.3:8000/v1',
      api_key: 'secret',
      model: 'm',
    });
    expect(await resolveEndpoint({ provider_id: 'gone', model: 'm' }, providers)).toBeNull();
  });

  it('is tested by embedding a probe text and reports the dimensions', async () => {
    const embed = vi.fn(async () => [new Float32Array(1024)]);
    expect(await testEmbeddingModel({ provider_id: 'p1', model: 'm' }, async () => [provider()], embed)).toEqual({
      ok: true,
      dims: 1024,
    });
  });

  it('reports why a test failed', async () => {
    const embed = vi.fn(async () => {
      throw new EmbeddingError('the embedding service refused the key (401)', 'auth');
    });
    const result = await testEmbeddingModel({ provider_id: 'p1', model: 'm' }, async () => [provider()], embed);
    expect(result).toEqual({ ok: false, error: 'auth: the embedding service refused the key (401)' });
  });
});

describe('the doc_library tool', () => {
  const library = () =>
    createDocLibraryService({
      embedding: async () => null,
      extract: async () => ({
        blocks: [
          { kind: 'heading', level: 1, text: '5 数据冻结' },
          { kind: 'para', text: '日冻结在每天零点保存电量。' },
        ],
      }),
      log: () => undefined,
    });

  it('adds a file given relative to the workspace and lists its chapters', async () => {
    await fs.promises.writeFile(path.join(dir, '规格书.docx'), 'x');
    const text = (await answerDocLibraryTool(library(), { op: 'add', workspace: dir, path: '规格书.docx' })).text;
    expect(text).toContain('Added 《规格书》: 1 chapters, 1 passages');
    expect(text).toContain('- chunk 0: 5 数据冻结');
  });

  it('searches and tells the agent what to cite', async () => {
    const service = library();
    await fs.promises.writeFile(path.join(dir, '规格书.docx'), 'x');
    await answerDocLibraryTool(service, { op: 'add', workspace: dir, path: '规格书.docx' });
    const reply = await answerDocLibraryTool(service, { op: 'search', workspace: dir, query: '几点冻结' });
    expect(reply.text).toMatch(/\[1\] 《规格书》 5 数据冻结 · doc=\w+ chunk=0\n日冻结在每天零点保存电量。/);
  });

  it('refuses a session without a project folder', async () => {
    const reply = await answerDocLibraryTool(library(), { op: 'list' });
    expect(reply).toMatchObject({ error: true });
  });

  it('asks for what is missing', async () => {
    expect((await answerDocLibraryTool(library(), { op: 'search', workspace: dir })).text).toContain('Give query');
    expect((await answerDocLibraryTool(library(), { op: 'read', workspace: dir })).text).toContain('Give doc');
    expect((await answerDocLibraryTool(library(), { op: 'add', workspace: dir })).text).toContain('Give path');
  });

  it('says so when the document is not in the library', async () => {
    const reply = await answerDocLibraryTool(library(), { op: 'read', workspace: dir, doc: '没有这份' });
    expect(reply).toEqual({
      text: 'No such document in the library; doc_library list shows what is there.',
      error: true,
    });
  });

  it('marks an add that read nothing as an error', async () => {
    const reply = await answerDocLibraryTool(library(), { op: 'add', workspace: dir, path: 'missing.pdf' });
    expect(reply.error).toBe(true);
  });

  it('describes an empty library', async () => {
    expect((await answerDocLibraryTool(library(), { workspace: dir })).text).toContain('The document library is empty');
  });
});

describe('search answers', () => {
  it('say when only keywords were used and suggest adding documents when nothing is found', () => {
    const result: DocSearchResult = {
      hits: [],
      mode: 'keyword',
      note: 'no embedding model is chosen',
      reason: 'noModel',
    };
    expect(searchText('过压', result)).toBe(
      'Document library search: 过压\nMode: keywords only (no embedding model is chosen)\nNothing found. Add the documents with doc_library add, or try other words.'
    );
  });
});
