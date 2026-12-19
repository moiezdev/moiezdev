/**
 * Portfolio assistant chat endpoint (Vercel serverless function).
 *
 * POST { question, history?, lang?, path? } → { reply, sources, truncated }
 * GET  → health: whether the AI key is set and what the knowledge base holds.
 *
 * The OpenRouter key stays on the server. Facts come only from the server-side
 * knowledge base (api/_lib/knowledge.mjs) and site data, never from the request,
 * and the system prompt, models and token limits are fixed here, so the
 * endpoint can't be used as a general-purpose LLM proxy. See api/_lib/agent.js.
 */
import { runAgent } from './_lib/agent.js';
import { clientIp, clip, createRateLimiter, readJsonBody, sendJson } from './_lib/http.js';
import { apiKey, lastUpstreamError } from './_lib/openrouter.js';
import { knowledgeInfo } from './_lib/rag/retriever.js';

// room for a pasted job description
const MAX_QUESTION = 3000;
const MAX_HISTORY = 8;
const MAX_HISTORY_ITEM = 700;

// Best-effort per-instance rate limit: 20 requests per IP per 5 minutes.
const rateLimited = createRateLimiter({ limit: 20, windowMs: 5 * 60 * 1000 });

export default async function handler(req, res) {
  if (req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      aiConfigured: Boolean(apiKey()),
      knowledge: knowledgeInfo(),
      ...(lastUpstreamError.status ? { lastUpstreamError } : {}),
    });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
  if (!apiKey()) return sendJson(res, 503, { error: 'not_configured' });
  if (rateLimited(clientIp(req))) return sendJson(res, 429, { error: 'rate_limited' });

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: 'bad_json' });
  }

  const question = clip(body.question, MAX_QUESTION).trim();
  if (!question) return sendJson(res, 400, { error: 'empty_question' });

  const lang = body.lang === 'ar' ? 'ar' : 'en';
  const path = /^\/[a-z0-9/_-]{0,80}$/i.test(String(body.path || '')) ? body.path : '/';
  const history = (Array.isArray(body.history) ? body.history : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role, content: clip(m.content, MAX_HISTORY_ITEM) }));

  try {
    const { reply, sources, truncated } = await runAgent({ question, history, lang, path });
    return sendJson(res, 200, { reply, sources, truncated });
  } catch (err) {
    console.warn('chat failed:', err.message);
    return sendJson(res, 502, { error: 'upstream_failed' });
  }
}
