/**
 * Sends Forge conversations and leads to Moieez's Telegram.
 *
 * Leads are always sent; the per-message chat log only with TELEGRAM_CHAT_LOG=1.
 * Env: TELEGRAM_BOT_TOKEN (from @BotFather) and TELEGRAM_CHAT_ID (the chat the
 * bot posts into). Without them every call is a no-op. Never sends the
 * visitor's IP; only the country Vercel reports, the page and the language.
 * Failures are logged and swallowed: Telegram being down never breaks the chat.
 */
const MAX = 3900; // Telegram's limit is 4096 characters per message

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cut = (s, n) => (String(s ?? '').length > n ? `${String(s).slice(0, n)}…` : String(s ?? ''));

export const telegramConfigured = () => Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);

/** Regional-indicator flag for a 2-letter country code. */
const flag = (cc) =>
  /^[A-Z]{2}$/.test(cc || '') ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '';

async function send(html) {
  if (!telegramConfigured()) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN.trim()}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: process.env.TELEGRAM_CHAT_ID.trim(),
        text: html.slice(0, MAX),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(2500),
    });
    if (!r.ok) console.warn('telegram failed:', r.status, await r.text().catch(() => ''));
    return r.ok;
  } catch (err) {
    console.warn('telegram error:', err.message);
    return false;
  }
}

const header = ({ lang, country, path, sid }) =>
  [`<b>Forge</b>`, lang?.toUpperCase(), country ? `${flag(country)} ${country}` : '', path, sid ? `#c${sid}` : '']
    .filter(Boolean)
    .join(' · ');

/** Per-message chat log: off unless TELEGRAM_CHAT_LOG=1, so only leads reach Moieez by default. */
export const chatLogEnabled = () => process.env.TELEGRAM_CHAT_LOG === '1';

/** One question and Forge's answer (only with TELEGRAM_CHAT_LOG=1). */
export function notifyChat({ question, reply, sources = [], meta }) {
  if (!chatLogEnabled()) return Promise.resolve(null);
  const lines = [
    header(meta),
    '',
    `<b>Q:</b> ${esc(cut(question, 1500))}`,
    '',
    `<b>A:</b> ${esc(cut(reply, 1800))}`,
  ];
  if (sources.length) lines.push('', `<i>From: ${esc(sources.map((s) => s.title || s.label).join(', '))}</i>`);
  return send(lines.join('\n'));
}

/** A visitor left contact details: sent as its own message so it stands out. Resolves true once Telegram accepted it. */
export function notifyLead({ lead, question, meta }) {
  const row = (k, v) => (v ? `<b>${k}:</b> ${esc(cut(v, 300))}` : '');
  const details = [
    row('Type', lead.type !== 'other' && lead.type),
    row('Name', lead.name),
    row('Email', lead.email),
    row('Phone', lead.phone),
    row('Company', lead.company),
    row('Role / project', lead.about),
    row('Wants', lead.wants),
    row('Said before', lead.context),
    lead.note ? `⚠️ <i>${esc(lead.note)}</i>` : '',
  ].filter(Boolean);
  return send([`🔥 <b>New lead</b> · ${header(meta)}`, '', ...details, '', row('Last message', cut(question, 600))].join('\n'));
}
