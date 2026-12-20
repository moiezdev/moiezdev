/**
 * Small HTTP helpers shared by the serverless functions in /api.
 * Plain Node (req, res) so they run the same on Vercel and in the Vite dev server.
 */

export function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export function clientIp(req) {
  return (
    String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.socket?.remoteAddress ||
    'unknown'
  );
}

export const clip = (s, n) => String(s ?? '').slice(0, n);

/**
 * Best-effort, per-instance sliding-window limiter. Serverless instances don't
 * share memory, so this stops bursts from one client, not a distributed attack.
 * @param {{ limit: number, windowMs: number }} options
 * @returns {(key: string) => boolean} true when the key is over the limit
 */
export function createRateLimiter({ limit, windowMs }) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) hits.clear();
    return recent.length > limit;
  };
}
