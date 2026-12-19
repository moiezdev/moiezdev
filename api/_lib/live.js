/**
 * Live voice mode (Gemini Live API).
 *
 * The browser talks to Gemini directly over a WebSocket (Vercel functions can't
 * hold one open), using a short-lived, single-use token minted here. The token
 * is locked to Forge's model, instructions, profile and tools
 * (liveConnectConstraints), so it can't be reused as a general-purpose AI key.
 * Tool calls (search_knowledge, get_project) come back to /api/live.
 *
 * Runs on the free Gemini tier by default (Moiz's choice, 2026-12-19): there Google
 * may use the visitor's voice and words to improve its products. To protect the
 * free quota, calls last at most 5 minutes and tokens are rate limited per visitor
 * and per day (LIVE_DAILY_CALLS, default 60 per server instance).
 * Env: LIVE_VOICE_ENABLED=1 and GEMINI_API_KEY; optional LIVE_MODEL, LIVE_VOICE.
 */
import { buildSystemPrompt } from '../../src/lib/systemPrompt.js';
import { BOT_NAME, buildContext } from './context.mjs';
import { TOOLS } from './agent.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';
export const liveModel = () => process.env.LIVE_MODEL || 'gemini-3.1-flash-live-preview';
// off unless LIVE_VOICE_ENABLED=1, so adding a Gemini key for chat never turns on voice calls by itself
export const liveConfigured = () => process.env.LIVE_VOICE_ENABLED === '1' && Boolean(process.env.GEMINI_API_KEY);

const VOICE_RULES = `YOU ARE SPEAKING OUT LOUD (live voice call). These rules override LINKS and OUTPUT above:
- Speak in the language the visitor speaks: English, Arabic, Urdu or Hindi. If they mix Urdu/Hindi and English, do the same.
- 1 to 3 short spoken sentences per turn, like a friendly person on a call. No lists, no symbols, no [[nav]] markers, no SOURCES line, no URLs.
- Say numbers naturally ("about seventy percent"), and say "Moeez" for his name.
- If they want the CV or to contact him, say the CV download and the Contact page are on the screen, or give the email moiezdev@gmail.com. Don't collect phone numbers or emails by voice.
- If you're interrupted, stop and answer the new question.
- When the visitor's question needs facts you don't have in PROFILE, call search_knowledge (short English query) before answering.`;

/** Function declarations for Gemini Live, from the chat agent's tools (no save_lead by voice). */
function liveTools() {
  const decls = TOOLS.filter((t) => t.function.name !== 'save_lead').map((t) => ({
    name: t.function.name,
    description: t.function.description,
    parameters: t.function.parameters,
  }));
  return [{ functionDeclarations: decls }];
}

export function liveSystemInstruction({ lang = 'en', path = '/' } = {}) {
  const profile = buildContext('', { path, compact: true });
  return [
    buildSystemPrompt(BOT_NAME),
    VOICE_RULES,
    lang === 'ar' ? 'The site language is Arabic. Greet and answer in Arabic unless the visitor speaks another language.' : '',
    `PROFILE (always true):\n${JSON.stringify(profile)}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Mint a single-use token (one session, must start within 1 minute, lasts 6 minutes: calls are capped at 5). */
export async function createLiveToken({ lang, path }) {
  const now = Date.now();
  const config = {
    responseModalities: ['AUDIO'],
    systemInstruction: { parts: [{ text: liveSystemInstruction({ lang, path }) }] },
    tools: liveTools(),
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    temperature: 0.4,
    ...(process.env.LIVE_VOICE
      ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: process.env.LIVE_VOICE } } } }
      : {}),
  };
  const res = await fetch(`${API}/auth_tokens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + 6 * 60 * 1000).toISOString(),
      newSessionExpireTime: new Date(now + 60 * 1000).toISOString(),
      liveConnectConstraints: { model: `models/${liveModel()}`, config },
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.name) {
    const err = new Error(data?.error?.message || `token ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return { token: data.name, model: liveModel() };
}
