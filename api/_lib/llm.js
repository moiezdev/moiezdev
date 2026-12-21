/**
 * Model providers for Forge: chat completions (with tools) and embeddings.
 *
 * Every provider here speaks the OpenAI chat format, so switching is config:
 *
 *   AI_CHAT_MODELS="groq:openai/gpt-oss-120b,groq:qwen/qwen3.8-27b,gemini:gemini-3.5-flash-lite"
 *
 * Models are tried in order until one answers. Default: Groq first (it keeps no
 * request data by default), Google Gemini as the fallback. To move to a paid
 * model later, put e.g. "openrouter:anthropic/claude-sonnet-5.5" first and set
 * its key. Keys: GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY (any subset).
 *
 * Embeddings (knowledge base + search queries the model writes) use Gemini:
 * EMBEDDING_MODEL defaults to gemini-embedding-001 at 768 dimensions.
 *
 * Server-side only: keys never reach the browser, and no visitor IP or id is sent.
 */

export const PROVIDERS = {
  groq: { url: 'https://api.groq.com/openai/v1/chat/completions', keyEnv: 'GROQ_API_KEY' },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', keyEnv: 'GEMINI_API_KEY' },
  openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', keyEnv: 'OPENROUTER_API_KEY' },
};

const DEFAULT_CHAT_MODELS = 'groq:openai/gpt-oss-120b,groq:qwen/qwen3.8-27b,groq:openai/gpt-oss-20b,gemini:gemini-3.5-flash-lite';

export const DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-001';
export const EMBEDDING_DIMS = 768;

const keyFor = (provider) => String(process.env[PROVIDERS[provider]?.keyEnv] || '').trim();

/** Configured chat models whose provider has a key, in order. */
export function chatModels() {
  return String(process.env.AI_CHAT_MODELS || DEFAULT_CHAT_MODELS)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((spec) => {
      const i = spec.indexOf(':');
      return { provider: spec.slice(0, i), model: spec.slice(i + 1), id: spec };
    })
    .filter((m) => PROVIDERS[m.provider] && keyFor(m.provider));
}

export const aiConfigured = () => chatModels().length > 0;
export const embeddingModel = () => process.env.EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL;
export const embeddingsConfigured = () => Boolean(keyFor('gemini'));

/** Last upstream failure on this instance (status + short reason), for the health check. */
export const lastUpstreamError = { at: null, model: null, status: null, reason: null };
/** The last few upstream failures, newest first (shown by GET /api/chat). */
export const recentUpstreamErrors = [];

export class UpstreamError extends Error {
  constructor(status, detail, model = null) {
    super(`${model || 'upstream'} ${status}: ${String(detail).slice(0, 300)}`);
    this.status = status;
    this.model = model;
    // Groq: "Please try again in 2.1s"
    this.retryAfter = Number(String(detail).match(/try again in ([\d.]+)s/i)?.[1]) || 0;
    if (status) {
      let reason = String(detail).slice(0, 160);
      try {
        const j = JSON.parse(detail);
        reason = String((Array.isArray(j) ? j[0] : j)?.error?.message || reason).slice(0, 160);
      } catch {
        /* not JSON */
      }
      Object.assign(lastUpstreamError, { at: new Date().toISOString(), model, status, reason });
      recentUpstreamErrors.unshift({ ...lastUpstreamError });
      recentUpstreamErrors.length = Math.min(recentUpstreamErrors.length, 6);
    }
  }
}

/**
 * One chat completion. Returns the first choice's message and finish reason.
 * @param {{ provider: string, model: string, id: string }} target from chatModels()
 * @param {{ messages: object[], tools?: object[], maxTokens?: number, temperature?: number, timeoutMs?: number }} req
 */
export async function chatCompletion(target, req) {
  try {
    return await chatOnce(target, req);
  } catch (err) {
    // free Groq limits are per minute: when it says "try again in 2.1s", wait once and retry
    const wait = err instanceof UpstreamError && err.status === 429 ? err.retryAfter : 0;
    if (!(wait > 0 && wait <= 5)) throw err;
    await new Promise((r) => setTimeout(r, wait * 1000 + 250));
    return chatOnce(target, req);
  }
}

async function chatOnce(target, { messages, tools, maxTokens = 700, temperature = 0.3, timeoutMs = 20000 }) {
  const { provider, model, id } = target;
  const reasoning = /gpt-oss/.test(model);
  const r = await fetch(PROVIDERS[provider].url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${keyFor(provider)}`,
      'Content-Type': 'application/json',
      ...(provider === 'openrouter' ? { 'HTTP-Referer': 'https://www.moiez.dev', 'X-Title': 'moiez.dev Forge' } : {}),
    },
    body: JSON.stringify({
      model,
      messages,
      temperature,
      // reasoning models spend part of the budget thinking: give them room, keep the thinking short
      ...(reasoning ? { max_completion_tokens: maxTokens + 800, reasoning_effort: 'low' } : { max_tokens: maxTokens }),
      ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new UpstreamError(r.status, await r.text().catch(() => ''), id);
  const data = await r.json();
  const choice = data?.choices?.[0];
  if (!choice?.message) throw new UpstreamError(502, 'no choices', id);
  return { message: choice.message, finishReason: choice.finish_reason };
}

function normalise(v) {
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

/**
 * Embed texts with Gemini. Returns unit vectors of EMBEDDING_DIMS length, in input order.
 * @param {string[]} texts
 * @param {{ task?: 'RETRIEVAL_DOCUMENT'|'RETRIEVAL_QUERY', model?: string, timeoutMs?: number }} [options]
 */
export async function embed(texts, { task = 'RETRIEVAL_DOCUMENT', model = embeddingModel(), timeoutMs = 8000 } = {}) {
  const key = keyFor('gemini');
  if (!key) throw new UpstreamError(0, 'no GEMINI_API_KEY');
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents`, {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requests: texts.map((text) => ({
        model: `models/${model}`,
        content: { parts: [{ text }] },
        taskType: task,
        outputDimensionality: EMBEDDING_DIMS,
      })),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new UpstreamError(r.status, await r.text().catch(() => ''), `gemini:${model}`);
  const data = await r.json();
  const rows = data?.embeddings || [];
  if (rows.length !== texts.length) throw new UpstreamError(502, 'embedding count mismatch', `gemini:${model}`);
  // shortened Gemini vectors aren't unit length: normalise so a dot product is cosine similarity
  return rows.map((row) => normalise(row.values));
}
