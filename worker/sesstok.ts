// 10.12.2026 (security): session tokens are stored in D1 only as 'h' + SHA-256(token). The cookie keeps the random token.
// A leaked database copy or backup therefore holds no usable sign-in. Rows written before this change (the raw 64-hex
// token) still work until the hourly job hashes them (hashSessions); a hashed row starts with 'h' (65 chars), so a value
// copied from the database can never be replayed as a cookie: the cookie must be exactly 64 hex characters.
import type { DB } from './partner.js';

export async function tokKey(t: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return 'h' + Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
}
/** The two values a cookie may match: its hash (new rows) and itself (legacy rows, raw 64-hex only). */
export async function tokPair(t: string): Promise<[string, string]> {
  const raw = /^[a-f0-9]{64}$/.test(t) ? t : '-';
  return [await tokKey(t), raw];
}
/** Hourly: legacy raw tokens → hashed. Returns how many rows were converted. */
export async function hashSessions(db: DB): Promise<number> {
  let n = 0;
  for (const tbl of ['client_sessions', 'sessions']) {
    const rows = ((await db.prepare(`SELECT token FROM ${tbl} WHERE length(token) = 64 LIMIT 500`).all<{ token: string }>().catch(() => ({ results: [] as { token: string }[] }))).results) || [];
    for (const r of rows) { await db.prepare(`UPDATE ${tbl} SET token = ? WHERE token = ?`).bind(await tokKey(r.token), r.token).run(); n++; }
  }
  return n;
}
