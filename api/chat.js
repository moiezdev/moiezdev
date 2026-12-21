/**
 * Portfolio assistant chat endpoint (Vercel serverless function).
 *
 * POST { question, history?, lang?, path?, sid? } → { reply, sources, truncated }
 *      Each exchange (and any lead) is also sent to Telegram when configured.
 * GET  → health: whether the AI key is set and what the knowledge base holds.
 *
 * AI keys (Groq, Gemini, optionally OpenRouter) stay on the server; see api/_lib/llm.js. Facts come only from the server-side
 * knowledge base (api/_lib/knowledge.mjs) and site data, never from the request,
 * and the system prompt, models and token limits are fixed here, so the
 * endpoint can't be used as a general-purpose LLM proxy. See api/_lib/agent.js.
 */
import { contactLeadFrom, failReason, runAgent } from './_lib/agent.js';
import { clientIp, clip, createRateLimiter, readJsonBody, sendJson } from './_lib/http.js';
import { aiConfigured, chatModels, embeddingsConfigured, lastUpstreamError, recentUpstreamErrors } from './_lib/llm.js';
import { knowledgeInfo } from './_lib/rag/retriever.js';
import { chatLogEnabled, notifyChat, notifyLead, telegramConfigured } from './_lib/telegram.js';

// room for a pasted job description
const MAX_QUESTION = 3000;
const MAX_HISTORY = 8;
const MAX_HISTORY_ITEM = 700;

// Best-effort per-instance rate limit: 20 requests per IP per 5 minutes.
const rateLimited = createRateLimiter({ limit: 20, windowMs: 5 * 60 * 1000 });

/** Shown when a lead could not be delivered to Telegram, so the visitor reaches Moieez directly. */
const undelivered = (lang) =>
  lang === 'ar'
    ? 'عذراً، لم أتمكن من إرسال بياناتك الآن. تواصل مع معيز مباشرة عبر واتساب ‎+966 573240913 أو moiezdev@gmail.com.'
    : "Sorry, I couldn't pass your details on just now. Please reach Moieez directly on WhatsApp (+966 573240913) or at moiezdev@gmail.com.";

export default async function handler(req, res) {
  if (req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      aiConfigured: aiConfigured(),
      chatModels: chatModels().map((m) => m.id),
      embeddingsConfigured: embeddingsConfigured(),
      telegramConfigured: telegramConfigured(),
      telegramChatLog: chatLogEnabled(),
      knowledge: knowledgeInfo(),
      ...(lastUpstreamError.status ? { lastUpstreamError, recentUpstreamErrors } : {}),
    });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
  if (!aiConfigured()) return sendJson(res, 503, { error: 'not_configured' });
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

  // for the Telegram log: country (not IP), page, language and a random per-chat id from the browser
  const meta = {
    lang,
    path,
    country: String(req.headers['x-vercel-ip-country'] || '').toUpperCase().slice(0, 2),
    sid: /^[a-z0-9]{4,12}$/i.test(String(body.sid || '')) ? body.sid : '',
  };

  try {
    const result = await runAgent({ question, history, lang, path });
    const { sources, truncated, leads = [] } = result;
    let { reply } = result;
    // the visitor typed an email or phone but the model didn't call save_lead: pass it on anyway
    if (!leads.length) {
      const typed = contactLeadFrom(question, history);
      if (typed) leads.push(typed);
    }
    // awaited (2.5s cap each) because a serverless function can be frozen right after it responds
    const [, ...sent] = await Promise.all([
      notifyChat({ question, reply, sources, meta }),
      ...leads.map((lead) => notifyLead({ lead, question, meta })),
    ]);
    // never let the visitor believe details reached Moieez when they didn't
    if (sent.includes(false)) reply = undelivered(lang);
    return sendJson(res, 200, { reply, sources, truncated });
  } catch (err) {
    console.warn('chat failed:', err.message);
    // even with no AI answer, contact details the visitor left still reach Moieez
    const lead = contactLeadFrom(question, history);
    const [, delivered] = await Promise.all([
      notifyChat({ question, reply: `(no answer: ${failReason(err)})`, meta }),
      lead ? notifyLead({ lead, question, meta }) : null,
    ]);
    if (lead) {
      const reply = delivered
        ? lang === 'ar'
          ? 'شكراً! أرسلت بياناتك إلى معيز، وسيتواصل معك قريباً.'
          : "Thanks! I've passed your details to Moieez, and he'll get back to you soon."
        : undelivered(lang);
      return sendJson(res, 200, { reply, sources: [], truncated: false });
    }
    return sendJson(res, 502, { error: 'upstream_failed' });
  }
}
