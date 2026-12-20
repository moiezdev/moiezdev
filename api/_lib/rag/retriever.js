/**
 * Hybrid retriever over the portfolio knowledge base (api/_lib/knowledge.mjs).
 *
 * - BM25 keyword search always runs (no network, works without any key).
 * - When the knowledge base has embeddings and the query may be embedded, a
 *   cosine search runs too, and the two rankings are fused with Reciprocal
 *   Rank Fusion. Embeddings make Arabic and loosely-worded questions match.
 *
 * The corpus is a few hundred chunks, so everything lives in memory: no vector
 * database to run, pay for or keep in sync.
 */
import knowledge from '../knowledge.mjs';
import { embed } from '../llm.js';
import { tokenize } from './text.js';

const K1 = 1.2;
const B = 0.75;
const RRF_K = 60;

/** Source weights: the site's own data and the CV are the most authoritative. */
const SOURCE_WEIGHT = { site: 1.15, cv: 1.1, linkedin: 1.0, github: 0.85 };

let index;

function buildIndex() {
  const docs = knowledge.chunks || [];
  const df = new Map();
  const tfs = docs.map((d) => {
    const tf = new Map();
    // the title counts twice so "TWLM" or "Skills" finds its own chunk first
    for (const t of tokenize(`${d.title} ${d.title} ${d.text}`)) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    return tf;
  });
  const lens = tfs.map((tf) => [...tf.values()].reduce((a, b) => a + b, 0));
  const avgLen = lens.reduce((a, b) => a + b, 0) / (lens.length || 1);
  const hasVectors = docs.length > 0 && docs.every((d) => Array.isArray(d.vector));
  return { docs, df, tfs, lens, avgLen, hasVectors, N: docs.length };
}

const getIndex = () => (index ||= buildIndex());

export const knowledgeInfo = () => {
  const { N, hasVectors } = getIndex();
  return { chunks: N, hasVectors, builtAt: knowledge.builtAt, sources: knowledge.sources };
};

function bm25(query, allowed) {
  const { docs, df, tfs, lens, avgLen, N } = getIndex();
  const terms = [...new Set(tokenize(query))];
  const scores = [];
  for (let i = 0; i < docs.length; i++) {
    if (!allowed(docs[i])) continue;
    let s = 0;
    for (const t of terms) {
      const f = tfs[i].get(t);
      if (!f) continue;
      const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
      s += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * lens[i]) / avgLen)));
    }
    if (s > 0) scores.push({ i, s: s * (SOURCE_WEIGHT[docs[i].source] || 1) });
  }
  return scores.sort((a, b) => b.s - a.s);
}

function cosine(qv, allowed) {
  const { docs } = getIndex();
  const scores = [];
  for (let i = 0; i < docs.length; i++) {
    if (!allowed(docs[i])) continue;
    const v = docs[i].vector;
    let dot = 0;
    for (let j = 0; j < qv.length; j++) dot += qv[j] * v[j];
    scores.push({ i, s: dot * (SOURCE_WEIGHT[docs[i].source] || 1) });
  }
  return scores.sort((a, b) => b.s - a.s);
}

// small per-instance cache: repeat questions don't pay for another embedding call
const queryVectors = new Map();
async function queryVector(query) {
  const key = query.trim().toLowerCase();
  if (queryVectors.has(key)) return queryVectors.get(key);
  const [v] = await embed([query], { task: 'RETRIEVAL_QUERY', timeoutMs: 4000 });
  if (queryVectors.size > 200) queryVectors.clear();
  queryVectors.set(key, v);
  return v;
}

/**
 * @param {string} query
 * @param {{ k?: number, source?: string, kind?: string, exclude?: Set<string>, embedQuery?: boolean }} [options]
 *   embedQuery: false keeps the query text off the embedding provider (keyword search only).
 * @returns {Promise<{ id: string, source: string, kind: string, title: string, url?: string, text: string, score: number }[]>}
 */
export async function search(query, { k = 6, source, kind, exclude, embedQuery = true } = {}) {
  const { docs, hasVectors } = getIndex();
  if (!docs.length || !String(query).trim()) return [];
  const allowed = (d) =>
    (!source || source === 'any' || d.source === source) &&
    (!kind || d.kind === kind) &&
    !(exclude && exclude.has(d.id));

  const rankings = [bm25(query, allowed).slice(0, 40)];
  if (hasVectors && embedQuery) {
    try {
      rankings.push(cosine(await queryVector(query), allowed).slice(0, 40));
    } catch (err) {
      // embeddings are a bonus: keyword search still answers
      console.warn('query embedding failed, keyword search only:', err.message);
    }
  }

  const fused = new Map();
  for (const ranking of rankings) {
    ranking.forEach(({ i }, rank) => fused.set(i, (fused.get(i) || 0) + 1 / (RRF_K + rank + 1)));
  }
  return [...fused.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map(([i, score]) => {
      const { vector: _v, ...doc } = docs[i];
      return { ...doc, score: Number(score.toFixed(4)) };
    });
}

export function getChunk(id) {
  const doc = getIndex().docs.find((d) => d.id === id);
  if (!doc) return null;
  const { vector: _v, ...rest } = doc;
  return rest;
}

/** All chunks of one kind/source, e.g. every chunk of a project. */
export function chunksWhere(pred) {
  return getIndex()
    .docs.filter(pred)
    .map((doc) => {
      const { vector: _v, ...rest } = doc;
      return rest;
    });
}
