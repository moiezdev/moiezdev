/**
 * Minimal OpenRouter client (chat completions with tools, and embeddings).
 * Server-side only: the key never reaches the browser.
 */
const BASE = 'https://openrouter.ai/api/v1';

export const DEFAULT_CHAT_MODELS = ['deepseek/deepseek-chat', 'mistralai/mistral-7b-instruct'];
export const DEFAULT_EMBEDDING_MODEL = 'openai/text-embedding-3-small';
/** Vectors are cut to this many dimensions (text-embedding-3 models keep most of their quality when shortened). */
export const EMBEDDING_DIMS = 512;

export const apiKey = () =>
  String(process.env.OPENROUTER_API_KEY || process.env.VITE_OPENROUTER_API_KEY || '').trim();

export const chatModels = () => {
  const primary = process.env.OPENROUTER_MODEL || process.env.VITE_OPENROUTER_MODEL;
  return [...new Set([primary, ...DEFAULT_CHAT_MODELS].filter(Boolean))];
};

export const embeddingModel = () => process.env.OPENROUTER_EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL;

const headers = (key) => ({
  Authorization: `Bearer ${key}`,
  'Content-Type': 'application/json',
  'HTTP-Referer': 'https://www.moiez.dev',
  'X-Title': 'moiez.dev portfolio assistant',
});

/** Last upstream failure on this instance (status + short reason), for the health check. */
export const lastUpstreamError = { at: null, status: null, reason: null };

export class UpstreamError extends Error {
  constructor(status, detail) {
    super(`openrouter ${status}: ${String(detail).slice(0, 300)}`);
    this.status = status;
    if (status) {
      let reason = String(detail).slice(0, 120);
      try {
        reason = JSON.parse(detail)?.error?.message?.slice(0, 120) || reason;
      } catch {
        /* not JSON */
      }
      Object.assign(lastUpstreamError, { at: new Date().toISOString(), status, reason });
    }
  }
}

/**
 * One chat completion. Returns the first choice's message and finish reason.
 * @param {{ model: string, messages: object[], tools?: object[], maxTokens?: number, temperature?: number, timeoutMs?: number }} req
 */
export async function chatCompletion({ model, messages, tools, maxTokens = 600, temperature = 0.3, timeoutMs = 20000 }) {
  const key = apiKey();
  if (!key) throw new UpstreamError(0, 'no key');
  const r = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: headers(key),
    body: JSON.stringify({
      model,
      messages,
      max_tokens: maxTokens,
      temperature,
      ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new UpstreamError(r.status, await r.text().catch(() => ''));
  const data = await r.json();
  const choice = data?.choices?.[0];
  if (!choice?.message) throw new UpstreamError(502, 'no choices');
  return { message: choice.message, finishReason: choice.finish_reason };
}

/** Cut a vector to `dims` and re-normalise it to unit length. */
export function shorten(vec, dims = EMBEDDING_DIMS) {
  const v = vec.slice(0, dims);
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

/**
 * Embed one or more texts. Returns unit vectors of EMBEDDING_DIMS length, in input order.
 * @param {string[]} texts
 */
export async function embed(texts, { model = embeddingModel(), timeoutMs = 8000 } = {}) {
  const key = apiKey();
  if (!key) throw new UpstreamError(0, 'no key');
  const r = await fetch(`${BASE}/embeddings`, {
    method: 'POST',
    headers: headers(key),
    body: JSON.stringify({ model, input: texts }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new UpstreamError(r.status, await r.text().catch(() => ''));
  const data = await r.json();
  const rows = [...(data?.data || [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  if (rows.length !== texts.length) throw new UpstreamError(502, 'embedding count mismatch');
  return rows.map((row) => shorten(row.embedding));
}
