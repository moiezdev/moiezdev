/**
 * Live voice mode endpoint (Vercel serverless function). See api/_lib/live.js.
 *
 * POST { action: 'token', lang?, path? }      → { token, model }
 * POST { action: 'tool', name, args }          → { output }   (search_knowledge, get_project)
 * POST { action: 'log', transcript, lang?, path?, sid? } → { ok }  (sends the call transcript to Telegram)
 * GET  → { ok, configured, model }
 */
import { runTool } from './_lib/agent.js';
import { clientIp, clip, createRateLimiter, readJsonBody, sendJson } from './_lib/http.js';
import { createLiveToken, liveConfigured, liveModel } from './_lib/live.js';
import { notifyChat } from './_lib/telegram.js';

const tokenLimited = createRateLimiter({ limit: 3, windowMs: 10 * 60 * 1000 });
// keeps the free Gemini quota safe: calls per day across all visitors (per server instance)
const dailyLimited = createRateLimiter({ limit: Number(process.env.LIVE_DAILY_CALLS) || 60, windowMs: 24 * 60 * 60 * 1000 });
const toolLimited = createRateLimiter({ limit: 60, windowMs: 10 * 60 * 1000 });

export default async function handler(req, res) {
  if (req.method === 'GET') return sendJson(res, 200, { ok: true, configured: liveConfigured(), model: liveModel() });
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
  if (!liveConfigured()) return sendJson(res, 503, { error: 'not_configured' });

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: 'bad_json' });
  }
  const ip = clientIp(req);
  const lang = body.lang === 'ar' ? 'ar' : 'en';
  const path = /^\/[a-z0-9/_-]{0,80}$/i.test(String(body.path || '')) ? body.path : '/';

  if (body.action === 'token') {
    if (tokenLimited(ip) || dailyLimited('all')) return sendJson(res, 429, { error: 'rate_limited' });
    try {
      return sendJson(res, 200, await createLiveToken({ lang, path }));
    } catch (err) {
      console.warn('live token failed:', err.message);
      return sendJson(res, 502, { error: 'upstream_failed', reason: clip(err.message, 200) });
    }
  }

  if (body.action === 'tool') {
    if (toolLimited(ip)) return sendJson(res, 429, { error: 'rate_limited' });
    const name = String(body.name || '');
    if (name !== 'search_knowledge' && name !== 'get_project') return sendJson(res, 400, { error: 'unknown_tool' });
    const args = body.args && typeof body.args === 'object' ? body.args : {};
    const output = await runTool(name, { query: clip(args.query, 200), source: args.source, id: clip(args.id, 80) });
    return sendJson(res, 200, { output: output.slice(0, 6000) });
  }

  if (body.action === 'log') {
    if (toolLimited(ip)) return sendJson(res, 429, { error: 'rate_limited' });
    const transcript = clip(body.transcript, 3500).trim();
    if (transcript) {
      const sid = /^[a-z0-9]{4,12}$/i.test(String(body.sid || '')) ? body.sid : undefined;
      const country = String(req.headers['x-vercel-ip-country'] || '').slice(0, 2) || undefined;
      await notifyChat({ question: '🎙 Live voice call', reply: transcript, sources: [], meta: { lang, path, country, sid } });
    }
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 400, { error: 'bad_action' });
}
