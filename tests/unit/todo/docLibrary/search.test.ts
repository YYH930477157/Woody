/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import {
  embeddingsUrl,
  embedTexts,
  EMBED_BATCH,
  gatewayHeaders,
  normalize,
  wantsQueryInstruction,
} from '@process/services/memory/docLibrary/embedder';
import { buildIndex, exactTerms, fuse, keywordRank, vectorRank } from '@process/services/memory/docLibrary/search';

const vec = (...values: number[]) => normalize(values);

describe('passage ranking', () => {
  const index = buildIndex([
    { text: '日冻结：每天零点冻结正向有功总电量', vector: vec(1, 0, 0) },
    { text: '过压事件：电压超过阈值持续60秒记录事件', vector: vec(0, 1, 0) },
    { text: '负荷曲线捕获对象 1.0.99.1.0.255 每15分钟记录一次', vector: vec(0, 0, 1) },
  ]);

  it('ranks the passage sharing the most rare words first by keywords', () => {
    expect(keywordRank(index, '每天几点冻结电量')[0].index).toBe(0);
  });

  it('finds nothing by keywords for words no passage has', () => {
    expect(keywordRank(index, 'bluetooth')).toEqual([]);
  });

  it('ranks by cosine similarity and skips passages without a vector of that size', () => {
    const partial = buildIndex([
      { text: 'a', vector: vec(1, 0) },
      { text: 'b' },
      { text: 'c', vector: vec(0.6, 0.8, 0) },
    ]);
    expect(vectorRank(partial, vec(0.6, 0.8, 0)).map((entry) => entry.index)).toEqual([2]);
  });

  it('fuses rankings so a passage high in both beats one high in only one', () => {
    const fused = fuse(
      index,
      [
        [
          { index: 1, score: 9 },
          { index: 0, score: 5 },
        ],
        [
          { index: 0, score: 0.9 },
          { index: 2, score: 0.8 },
        ],
      ],
      [],
      3
    );
    expect(fused.map((entry) => entry.index)).toEqual([0, 1, 2]);
  });

  it('brings in a passage holding the exact code even when neither ranking found it', () => {
    const fused = fuse(index, [[{ index: 0, score: 1 }]], ['1.0.99.1.0.255'], 2);
    expect(fused.map((entry) => entry.index)).toEqual([2, 0]);
  });

  it('picks out codes to match exactly: OBIS codes, hex values, macro names and quoted words', () => {
    expect(exactTerms('1.0.99.1.0.255 的 0x1F 和 FREEZE_DAY_MAX 以及“月冻结”')).toEqual([
      '1.0.99.1.0.255',
      '0x1f',
      'freeze_day_max',
      '月冻结',
    ]);
  });
});

describe('embedding requests', () => {
  const endpoint = { base_url: 'https://llm.example/v1/', api_key: 'k', model: 'Qwen3-Embedding-8B' };
  const reply = (input: string[]) =>
    new Response(
      JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [index + 1, 0] })).toReversed() }),
      { status: 200 }
    );

  it('sends texts in batches and returns normalized vectors in input order', async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => reply(JSON.parse(String(init.body)).input));
    const texts = Array.from({ length: EMBED_BATCH + 3 }, (_, index) => `段落${index}`);
    const vectors = await embedTexts(endpoint, texts, { kind: 'passage', fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(vectors).toHaveLength(texts.length);
    expect(Array.from(vectors[0])).toEqual([1, 0]);
  });

  it('puts the instruction in front of a query for Qwen3-Embedding only', async () => {
    const bodies: { input: string[] }[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return reply(bodies.at(-1)!.input);
    });
    await embedTexts(endpoint, ['几点冻结'], { kind: 'query', fetchImpl });
    await embedTexts({ ...endpoint, model: 'text-embedding-3-small' }, ['几点冻结'], { kind: 'query', fetchImpl });
    expect(bodies[0].input[0]).toMatch(/^Instruct: .+\nQuery: 几点冻结$/);
    expect(bodies[1].input[0]).toBe('几点冻结');
  });

  it('retries a rate limit and then succeeds', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response('slow down', { status: 429 }))
      .mockImplementation(async (_url: string, init: RequestInit) => reply(JSON.parse(String(init.body)).input));
    const vectors = await embedTexts(endpoint, ['a'], { kind: 'passage', fetchImpl, delays: [0, 0, 0] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(vectors).toHaveLength(1);
  });

  it('stops at once when the key is refused', async () => {
    const fetchImpl = vi.fn(async () => new Response('no', { status: 401 }));
    await expect(embedTexts(endpoint, ['a'], { kind: 'passage', fetchImpl, delays: [0, 0, 0] })).rejects.toMatchObject({
      reason: 'auth',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses an answer without one vector per text', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }));
    await expect(embedTexts(endpoint, ['a'], { kind: 'passage', fetchImpl })).rejects.toMatchObject({
      reason: 'format',
    });
  });

  it('gives up after repeated server errors', async () => {
    const fetchImpl = vi.fn(async () => new Response('down', { status: 503 }));
    await expect(embedTexts(endpoint, ['a'], { kind: 'passage', fetchImpl, delays: [0, 0, 0] })).rejects.toMatchObject({
      reason: 'server',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('honors the retry count from delays and fails fast on 422', async () => {
    const serverDown = vi.fn(async () => new Response('down', { status: 503 }));
    await expect(embedTexts(endpoint, ['a'], { kind: 'query', fetchImpl: serverDown, delays: [] })).rejects.toThrow();
    expect(serverDown).toHaveBeenCalledTimes(1);

    const invalid = vi.fn(async () => new Response('bad model', { status: 422 }));
    await expect(
      embedTexts(endpoint, ['a'], { kind: 'passage', fetchImpl: invalid, delays: [0, 0] })
    ).rejects.toMatchObject({
      reason: 'model',
    });
    expect(invalid).toHaveBeenCalledTimes(1);
  });

  it('omits authorization header when api_key is blank and skips onBatch when cancelled mid-request', async () => {
    const headers: Record<string, string>[] = [];
    const signal = { cancelled: false };
    const onBatch = vi.fn();
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      headers.push(init.headers as Record<string, string>);
      signal.cancelled = true;
      return reply(JSON.parse(String(init.body)).input);
    });
    const out = await embedTexts({ ...endpoint, api_key: '   ' }, ['a'], {
      kind: 'passage',
      fetchImpl,
      signal,
      onBatch,
    });
    expect(headers[0].authorization).toBeUndefined();
    expect(out).toEqual([]);
    expect(onBatch).not.toHaveBeenCalled();
  });

  it('builds the endpoint address and the OpenCode session header', () => {
    expect(embeddingsUrl('https://llm.example/v1/')).toBe('https://llm.example/v1/embeddings');
    expect(embeddingsUrl('https://llm.example/v1/embeddings')).toBe('https://llm.example/v1/embeddings');
    expect(gatewayHeaders('https://opencode.ai/inference/go/openai/v1')).toHaveProperty('x-opencode-session');
    expect(gatewayHeaders('http://10.0.0.5:8000/v1')).toEqual({});
    expect(wantsQueryInstruction('qwen3-embedding-8b')).toBe(true);
  });
});
