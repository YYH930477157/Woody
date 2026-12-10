/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Ranks passages for a question: BM25 over the same tokens as memory recall (Chinese character
 * pairs, words and identifier parts), the cosine of the passage vectors, and a bonus for exact
 * codes the question names (OBIS codes, hex values, macro names). The two rankings are fused with
 * reciprocal rank fusion, so neither score scale has to be tuned against the other.
 */

import { tokenize } from '../search';

export type Passage = { text: string; vector?: Float32Array };

export type PassageIndex = {
  passages: Passage[];
  tf: Map<string, number>[];
  df: Map<string, number>;
  lengths: number[];
  average: number;
};

const K1 = 1.2;
const B = 0.75;
export const RRF_K = 60;
export const CANDIDATES = 50;
/** Just above a first place in one ranking: a passage with the exact code the question names beats one without. */
const EXACT_BONUS = 1 / RRF_K;

export function buildIndex(passages: Passage[]): PassageIndex {
  const tf: Map<string, number>[] = [];
  const df = new Map<string, number>();
  const lengths: number[] = [];
  for (const passage of passages) {
    const counts = new Map<string, number>();
    const tokens = tokenize(passage.text);
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    for (const token of counts.keys()) df.set(token, (df.get(token) ?? 0) + 1);
    tf.push(counts);
    lengths.push(tokens.length);
  }
  const average = lengths.length ? lengths.reduce((sum, value) => sum + value, 0) / lengths.length : 0;
  return { passages, tf, df, lengths, average };
}

type Ranked = { index: number; score: number };

const top = (scores: Ranked[], limit: number): Ranked[] =>
  scores
    .filter((entry) => entry.score > 0)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit);

export function keywordRank(index: PassageIndex, query: string, limit = CANDIDATES): Ranked[] {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0 || index.passages.length === 0) return [];
  const total = index.passages.length;
  const scores: Ranked[] = [];
  for (let at = 0; at < total; at++) {
    const counts = index.tf[at];
    let score = 0;
    for (const term of terms) {
      const frequency = counts.get(term);
      if (!frequency) continue;
      const df = index.df.get(term) ?? 0;
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
      const norm = 1 - B + (B * index.lengths[at]) / (index.average || 1);
      score += (idf * frequency * (K1 + 1)) / (frequency + K1 * norm);
    }
    if (score > 0) scores.push({ index: at, score });
  }
  return top(scores, limit);
}

export function vectorRank(index: PassageIndex, query: Float32Array, limit = CANDIDATES): Ranked[] {
  const scores: Ranked[] = [];
  index.passages.forEach((passage, at) => {
    const vector = passage.vector;
    if (!vector || vector.length !== query.length) return;
    let dot = 0;
    for (let i = 0; i < vector.length; i++) dot += vector[i] * query[i];
    scores.push({ index: at, score: dot });
  });
  return top(scores, limit);
}

/** Codes a question names that a passage should contain as they are. */
export function exactTerms(query: string): string[] {
  const found = new Set<string>();
  for (const match of query.matchAll(/\d+(?:[.:-]\d+){3,}(?:\*\d+)?/g)) found.add(match[0]);
  for (const match of query.matchAll(/\b0x[0-9a-f]+\b/gi)) found.add(match[0].toLowerCase());
  for (const match of query.matchAll(/\b[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+\b/g)) found.add(match[0].toLowerCase());
  for (const match of query.matchAll(/[“"「]([^”"」]{2,40})[”"」]/g)) found.add(match[1].toLowerCase());
  return [...found];
}

/** Reciprocal rank fusion of the rankings, plus the exact-code bonus; best first. */
export function fuse(
  index: PassageIndex,
  rankings: Ranked[][],
  exact: string[],
  limit: number
): { index: number; score: number }[] {
  const scores = new Map<number, number>();
  for (const ranking of rankings) {
    ranking.forEach((entry, rank) => scores.set(entry.index, (scores.get(entry.index) ?? 0) + 1 / (RRF_K + rank + 1)));
  }
  if (exact.length > 0) {
    for (const [at, score] of scores) {
      const text = index.passages[at].text.toLowerCase();
      const hits = exact.filter((term) => text.includes(term)).length;
      if (hits) scores.set(at, score + hits * EXACT_BONUS);
    }
    // A passage holding the exact code is a candidate even when neither ranking found it.
    index.passages.forEach((passage, at) => {
      if (scores.has(at)) return;
      const text = passage.text.toLowerCase();
      const hits = exact.filter((term) => text.includes(term)).length;
      if (hits) scores.set(at, hits * EXACT_BONUS);
    });
  }
  return [...scores]
    .map(([at, score]) => ({ index: at, score }))
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit);
}
