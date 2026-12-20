import { requestReply } from './aiClient';

const HISTORY_TURNS = 8;
const SID_KEY = 'forge-sid';

/** Random id for this browser tab's conversation, so its messages group together in Moieez's Telegram. */
export function chatSessionId() {
  try {
    let sid = sessionStorage.getItem(SID_KEY);
    if (!sid) {
      sid = Math.random().toString(36).slice(2, 8);
      sessionStorage.setItem(SID_KEY, sid);
    }
    return sid;
  } catch {
    return '';
  }
}

/**
 * Chat pipeline: page-aware fact sheet + recent conversation → /api/chat.
 * @param {string} query
 * @param {{ signal?: AbortSignal, history?: { role: string, text: string }[], lang?: string, path?: string }} [options]
 * @returns {Promise<{ reply: string, sources: object[] }>}
 */
export async function handleChat(query, { signal, history = [], lang = 'en', path = '/' } = {}) {
  const question = String(query || '').trim();
  const turns = history.filter((m) => (m.role === 'user' || m.role === 'bot') && m.id !== 'welcome');

  return requestReply(
    {
      question,
      lang,
      // the server builds the fact sheet itself from the site's data (api/chat.js)
      path,
      sid: chatSessionId(),
      history: turns.slice(-HISTORY_TURNS).map((m) => ({
        role: m.role === 'bot' ? 'assistant' : 'user',
        content: m.text,
      })),
    },
    { signal },
  );
}
