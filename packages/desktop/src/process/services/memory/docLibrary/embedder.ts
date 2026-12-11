/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Calls an OpenAI-compatible `/embeddings` endpoint, in batches, retrying rate limits and server
 * errors. Vectors come back normalized, so a dot product is the cosine similarity. Qwen3-Embedding
 * expects an instruction in front of queries (not of passages); other models get the text as is.
 */

export type EmbeddingEndpoint = { base_url: string; api_key: string; model: string };

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export const EMBED_BATCH = 16;
const REQUEST_TIMEOUT_MS = 90_000;
const DEFAULT_DELAYS = [1000, 3000, 8000];

const QUERY_INSTRUCTION =
  'Instruct: Given a question about a product, its requirements or its standards, retrieve the document passages that answer it\nQuery: ';

/** Whether the model wants an instruction in front of queries. */
export const wantsQueryInstruction = (model: string): boolean => /qwen3[-_ ]?embedding/i.test(model);

export function embeddingsUrl(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  return /\/embeddings$/i.test(base) ? base : `${base}/embeddings`;
}

/**
 * The session header OpenCode's gateway asks for (it refuses requests without one), only when the
 * endpoint is OpenCode's; AionCore sends the same for chats.
 */
export function gatewayHeaders(baseUrl: string): Record<string, string> {
  let host = '';
  try {
    host = new URL(baseUrl.trim()).hostname.toLowerCase();
  } catch {
    return {};
  }
  return host === 'opencode.ai' || host.endsWith('.opencode.ai') ? { 'x-opencode-session': 'ses_woodydoclibrary' } : {};
}

export function normalize(vector: ArrayLike<number>): Float32Array {
  const out = Float32Array.from(vector);
  let sum = 0;
  for (const value of out) sum += value * value;
  const norm = Math.sqrt(sum);
  if (norm > 0) for (let index = 0; index < out.length; index++) out[index] /= norm;
  return out;
}

export class EmbeddingError extends Error {
  constructor(
    message: string,
    /** A reason key: auth, model, network, server, format. */
    readonly reason: string
  ) {
    super(message);
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestBatch(
  endpoint: EmbeddingEndpoint,
  input: string[],
  fetchImpl: FetchLike,
  delays: number[],
  timeoutMs: number,
  signal?: { cancelled: boolean }
): Promise<Float32Array[]> {
  let lastError: EmbeddingError | undefined;
  const attempts = delays.length + 1;
  const apiKey = endpoint.api_key?.trim();
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (signal?.cancelled) return [];
    if (attempt > 0) {
      await wait(delays[attempt - 1] ?? 8000);
      if (signal?.cancelled) return [];
    }
    let response: Response;
    try {
      response = await fetchImpl(embeddingsUrl(endpoint.base_url), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
          ...gatewayHeaders(endpoint.base_url),
        },
        body: JSON.stringify({ model: endpoint.model, input }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      lastError = new EmbeddingError(error instanceof Error ? error.message : String(error), 'network');
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      throw new EmbeddingError(`the embedding service refused the key (${response.status})`, 'auth');
    }
    if (response.status === 404 || response.status === 400 || response.status === 422) {
      const detail = (await response.text().catch(() => '')).slice(0, 300);
      throw new EmbeddingError(
        `the embedding service did not take the request (${response.status}) ${detail}`,
        'model'
      );
    }
    if (!response.ok) {
      lastError = new EmbeddingError(`the embedding service answered ${response.status}`, 'server');
      continue;
    }
    const body = (await response.json().catch((): null => null)) as {
      data?: { index?: number; embedding?: number[] }[];
    };
    const data = body?.data;
    if (
      !Array.isArray(data) ||
      data.length !== input.length ||
      data.some((row) => !Array.isArray(row.embedding) || row.embedding.length === 0)
    ) {
      throw new EmbeddingError('the embedding service answered without one vector per text', 'format');
    }
    const ordered = [...data].toSorted((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return ordered.map((row) => normalize(row.embedding as number[]));
  }
  throw lastError ?? new EmbeddingError('the embedding service could not be reached', 'network');
}

export type EmbedOptions = {
  kind: 'query' | 'passage';
  fetchImpl?: FetchLike;
  /** Waits between retries; its length sets the retry count (empty = one attempt). */
  delays?: number[];
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number;
  /** Called after each batch with the vectors so far, so long jobs can save as they go. */
  onBatch?: (vectors: Float32Array[], done: number) => Promise<void> | void;
  signal?: { cancelled: boolean };
};

/** Embeds the texts in order. */
export async function embedTexts(
  endpoint: EmbeddingEndpoint,
  texts: string[],
  options: EmbedOptions
): Promise<Float32Array[]> {
  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const delays = options.delays ?? DEFAULT_DELAYS;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const prefix = options.kind === 'query' && wantsQueryInstruction(endpoint.model) ? QUERY_INSTRUCTION : '';
  const out: Float32Array[] = [];
  for (let start = 0; start < texts.length; start += EMBED_BATCH) {
    if (options.signal?.cancelled) break;
    const batch = texts.slice(start, start + EMBED_BATCH).map((text) => prefix + text);
    const vectors = await requestBatch(endpoint, batch, fetchImpl, delays, timeoutMs, options.signal);
    if (options.signal?.cancelled || vectors.length === 0) break;
    out.push(...vectors);
    await options.onBatch?.(vectors, out.length);
  }
  return out;
}
