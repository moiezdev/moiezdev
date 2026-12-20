/**
 * Keeps visitors' contact details away from the AI providers.
 *
 * Emails, phone numbers and profile links a visitor types are swapped for
 * placeholders ([EMAIL_1], [PHONE_1], [LINK_1]) before any model sees the
 * text. The originals stay in this request only: save_lead turns the
 * placeholders back into real values for Moieez's Telegram, and nothing is
 * stored. Moieez's own published contacts are left as they are.
 */
const OWN = new Set(['moiezdev@gmail.com', '966573240913', 'linkedin.com/in/moiezdev', 'github.com/moiezdev']);

const PATTERNS = [
  ['EMAIL', /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi],
  ['LINK', /(?:https?:\/\/)?(?:www\.)?(?:linkedin\.com\/in|github\.com|wa\.me|t\.me|instagram\.com|facebook\.com|x\.com|twitter\.com)\/[\w.\-/%]*[\w\-/%]/gi],
  // 9+ digits with optional +, spaces, dashes, dots or brackets: phones, Iqama/CNIC-like numbers
  // (9 so year ranges like 2019-2021 stay)
  ['PHONE', /(?:\+|00)?\d[\d\s().-]{5,}\d/g],
];

const ownKey = (kind, raw) => {
  if (kind === 'PHONE') return raw.replace(/\D/g, '').replace(/^00/, '').replace(/^0(?=5)/, '966');
  return raw.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
};

/** A redactor for one request: the same value always gets the same placeholder. */
export function createRedactor() {
  const byValue = new Map();
  const byToken = new Map();
  const counts = {};

  const redact = (text = '') => {
    let out = String(text);
    for (const [kind, re] of PATTERNS) {
      out = out.replace(re, (raw) => {
        if (/^\[(EMAIL|PHONE|LINK)_\d+]$/.test(raw)) return raw;
        if (kind === 'PHONE' && raw.replace(/\D/g, '').length < 9) return raw;
        if (OWN.has(ownKey(kind, raw))) return raw;
        const key = `${kind}:${raw.trim().toLowerCase()}`;
        if (!byValue.has(key)) {
          counts[kind] = (counts[kind] || 0) + 1;
          const token = `[${kind}_${counts[kind]}]`;
          byValue.set(key, token);
          byToken.set(token, raw.trim());
        }
        return byValue.get(key);
      });
    }
    return out;
  };

  /** Swap placeholders in a value (from a tool call) back to what the visitor typed. */
  const restore = (text = '') => String(text).replace(/\[(EMAIL|PHONE|LINK)_\d+]/g, (t) => byToken.get(t) || t);

  return { redact, restore, get count() { return byToken.size; } };
}
