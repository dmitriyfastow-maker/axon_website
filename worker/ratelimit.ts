// 09.12 security audit (X3–X5): one small rate limiter for public endpoints (code e-mails, notifications, maps, speech
// recognition, demo AI). It reuses the login_fails table (email, at) that already exists in production, with keys that
// start with «rl » — a space can never appear in a real e-mail key, so these counters never mix with login attempts.
// The attempt is written FIRST and counted after: parallel requests each see at least their own row, so no burst of
// simultaneous calls slips past the limit (the same reason the OTP counters are atomic now).
import type { DB } from './partner.js';

/** A short, salted hash of the caller's IP (we never store raw addresses). */
export async function ipTag(request: Request, salt = 'rl'): Promise<string> {
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`vaxo-${salt}:${ip}`));
  return Array.from(new Uint8Array(h).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Counts one attempt under `key` and says whether the caller is now over `max` attempts in `minutes`.
 *  A broken database never blocks people (fail open): the limits are a cost guard, not the sign-in check itself. */
export async function overLimit(db: DB, key: string, max: number, minutes: number): Promise<boolean> {
  const k = 'rl ' + key.slice(0, 180);
  try {
    await db.prepare('INSERT INTO login_fails (email) VALUES (?)').bind(k).run();
    const n = (await db.prepare(`SELECT COUNT(*) AS n FROM login_fails WHERE email = ? AND at > datetime('now', ?)`).bind(k, `-${Math.max(1, Math.round(minutes))} minutes`).first<{ n: number }>())?.n ?? 0;
    // Old counters go away now and then (about one call in 200), so the table stays small without a cron job.
    if (Math.random() < 0.005) await db.prepare(`DELETE FROM login_fails WHERE email LIKE 'rl %' AND at < datetime('now', '-2 days')`).run();
    return n > max;
  } catch {
    return false;
  }
}

/** Several limits at once (e.g. per e-mail and per IP): true when any of them is over. Every limit counts the attempt. */
export async function overAny(db: DB, limits: [key: string, max: number, minutes: number][]): Promise<boolean> {
  let over = false;
  for (const [k, max, min] of limits) if (await overLimit(db, k, max, min)) over = true;
  return over;
}

export const tooMany = (headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ ok: false, error: 'wait' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '600', ...headers } });

/** X4: /api/geo and /api/geo/info — 30 calls a minute and 600 a day per network. */
export const geoLimits = (ip: string, kind: string): [string, number, number][] => [[`${kind}:m:${ip}`, 30, 1], [`${kind}:d:${ip}`, 600, 24 * 60]];
