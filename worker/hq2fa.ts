// Second factor for the HQ (10.12.2026, owner decision «да, все 4»).
//
// First factor stays as it was: the owner key (ADMIN_TOKEN) or a one-time code by e-mail. Second factor: a FRESH Google
// sign-in (re-authentication within 15 minutes, so Google itself asks for its 2-step check / passkey) of an e-mail that
// has HQ access, or one of 10 one-time recovery codes. Recovery never depends on one Google account alone:
//   1) recovery codes (shown once, stored as hashes);
//   2) break-glass at the Cloudflare account level (its own login and 2FA): the owner sets settings.admin_2fa = 'off'
//      with `wrangler d1 execute`, documented in SECURITY_FINAL_STATUS.
// While admin_2fa is not 'on' nothing changes for anybody. It can be switched on only from a session that has itself
// passed the Google step and only with recovery codes in place, so the owner cannot lock himself out by one click.
// When it is on, the bare owner key is no longer an HQ pass: it only opens a session that must pass the second factor.
import type { DB } from './partner.js';

export const F2_DAYS = 30; // a passed second factor lasts 30 days on that device
export const FRESH_SEC = 900; // Google sign-in must be at most 15 minutes old
const CODES = 10;

const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
export async function sha(s: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, '0')).join('');
}

const ready = new WeakSet<object>();
export async function ensure2fa(db: DB) {
  if (ready.has(db as object)) return;
  await db.prepare('ALTER TABLE staff_sessions ADD COLUMN f2_at TEXT').run().catch(() => {});
  await db.prepare(`CREATE TABLE IF NOT EXISTS staff_recovery (id INTEGER PRIMARY KEY AUTOINCREMENT, code_hash TEXT NOT NULL UNIQUE,
    used_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS staff_f2 (nonce TEXT PRIMARY KEY, session TEXT NOT NULL, expires_at TEXT NOT NULL)`).run();
  // owner-key sessions live apart: staff_sessions.staff_id references a real person
  await db.prepare(`CREATE TABLE IF NOT EXISTS hq_key_sessions (token TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (datetime('now')), f2_at TEXT)`).run();
  ready.add(db as object);
}

export async function twoFaOn(db: DB): Promise<boolean> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'admin_2fa'").first<{ value: string }>().catch(() => null);
  return r?.value === 'on';
}

/** Owner key → an owner session ('k_…', staff_id 0). The key alone is the first factor only. */
export async function keySession(db: DB): Promise<string> {
  await ensure2fa(db);
  const t = 'k_' + hex(24);
  await db.prepare('INSERT INTO hq_key_sessions (token) VALUES (?)').bind(await sha(t)).run();
  return t;
}
/** Is this an owner-key session (90 days)? */
export async function keySessionOk(db: DB, bearer: string): Promise<boolean> {
  if (!/^k_[a-f0-9]{48}$/.test(bearer)) return false;
  await ensure2fa(db);
  return !!(await db.prepare(`SELECT 1 FROM hq_key_sessions WHERE token = ? AND created_at > datetime('now', '-90 days')`).bind(await sha(bearer)).first());
}
const tbl = (bearer: string) => (bearer.startsWith('k_') ? 'hq_key_sessions' : 'staff_sessions');
// session hashes in staff_f2 carry their table: 'k:<hash>' or 's:<hash>'
const ref = async (bearer: string) => (bearer.startsWith('k_') ? 'k:' : 's:') + (await sha(bearer));

/** Has this session passed the second factor recently? */
export async function f2Passed(db: DB, bearer: string): Promise<boolean> {
  await ensure2fa(db);
  const r = await db.prepare(`SELECT 1 FROM ${tbl(bearer)} WHERE token = ? AND f2_at > datetime('now', ?)`).bind(await sha(bearer), `-${F2_DAYS} days`).first();
  return !!r;
}

/** Start of the Google step for the session in `bearer`: a one-use nonce (10 min) the Google round trip carries back. */
export async function f2Start(db: DB, bearer: string): Promise<string | null> {
  await ensure2fa(db);
  if (!(await db.prepare(`SELECT 1 FROM ${tbl(bearer)} WHERE token = ?`).bind(await sha(bearer)).first())) return null;
  const n = hex(16);
  await db.prepare(`DELETE FROM staff_f2 WHERE expires_at < datetime('now')`).run();
  await db.prepare(`INSERT INTO staff_f2 (nonce, session, expires_at) VALUES (?, ?, datetime('now', '+10 minutes'))`).bind(n, await ref(bearer)).run();
  return n;
}

/** Google came back. The account must have HQ access (owner key sessions: an owner; staff sessions: the same person)
 *  and must have signed in within FRESH_SEC — an old Google cookie is not a second factor. */
export async function f2Google(db: DB, nonce: string, email: string, authTime: number | undefined, now = Date.now()): Promise<'ok' | 'stale' | 'denied' | 'expired'> {
  await ensure2fa(db);
  const row = await db.prepare(`DELETE FROM staff_f2 WHERE nonce = ? AND expires_at > datetime('now') RETURNING session`).bind(nonce).first<{ session: string }>();
  if (!row) return 'expired';
  if (!authTime || now / 1000 - authTime > FRESH_SEC) return 'stale';
  const key = row.session.startsWith('k:'), h = row.session.slice(2), t = key ? 'hq_key_sessions' : 'staff_sessions';
  const s = key ? await db.prepare('SELECT 0 AS staff_id FROM hq_key_sessions WHERE token = ?').bind(h).first<{ staff_id: number }>()
    : await db.prepare('SELECT staff_id FROM staff_sessions WHERE token = ?').bind(h).first<{ staff_id: number }>();
  if (!s) return 'expired';
  const who = await db.prepare('SELECT id, role FROM staff WHERE email = ? AND active = 1').bind(email.toLowerCase()).first<{ id: number; role: string }>();
  const fits = key ? who?.role === 'owner' : who?.id === s.staff_id;
  if (!fits) return 'denied';
  await db.prepare(`UPDATE ${t} SET f2_at = datetime('now') WHERE token = ?`).bind(h).run();
  return 'ok';
}

/** A recovery code instead of Google (owner sessions only). Each code works once. */
export async function f2Recover(db: DB, bearer: string, code: string): Promise<boolean> {
  await ensure2fa(db);
  const h = await sha(bearer);
  const s = bearer.startsWith('k_') ? await db.prepare("SELECT 'owner' AS role FROM hq_key_sessions WHERE token = ?").bind(h).first<{ role: string }>()
    : await db.prepare('SELECT s.role FROM staff_sessions x JOIN staff s ON s.id = x.staff_id WHERE x.token = ?').bind(h).first<{ role: string }>();
  if (s?.role !== 'owner') return false;
  const c = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length !== 10) return false;
  const used = await db.prepare(`UPDATE staff_recovery SET used_at = datetime('now') WHERE code_hash = ? AND used_at IS NULL RETURNING id`).bind(await sha('vaxo-rc:' + c)).first();
  if (!used) return false;
  await db.prepare(`UPDATE ${tbl(bearer)} SET f2_at = datetime('now') WHERE token = ?`).bind(h).run();
  return true;
}

/** New set of recovery codes (old ones stop working). Shown once; only hashes are kept. */
export async function newCodes(db: DB): Promise<string[]> {
  await ensure2fa(db);
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes = Array.from({ length: CODES }, () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => abc[b % abc.length]).join(''));
  await db.prepare('DELETE FROM staff_recovery').run();
  for (const c of codes) await db.prepare('INSERT INTO staff_recovery (code_hash) VALUES (?)').bind(await sha('vaxo-rc:' + c)).run();
  return codes.map((c) => c.slice(0, 5) + '-' + c.slice(5));
}

export async function codesLeft(db: DB): Promise<number> {
  await ensure2fa(db);
  return (await db.prepare('SELECT COUNT(*) AS n FROM staff_recovery WHERE used_at IS NULL').first<{ n: number }>())?.n ?? 0;
}

/** Switch on: only from a session that passed Google itself, and only with at least 5 unused recovery codes. */
export async function setOn(db: DB, bearer: string, on: boolean): Promise<{ ok: boolean; error?: string }> {
  if (on) {
    if (!(await f2Passed(db, bearer))) return { ok: false, error: 'pass_google_first' };
    if ((await codesLeft(db)) < 5) return { ok: false, error: 'make_codes_first' };
  } else if ((await twoFaOn(db)) && !(await f2Passed(db, bearer))) return { ok: false, error: 'need_2fa' };
  await db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_2fa', ?)`).bind(on ? 'on' : 'off').run();
  return { ok: true };
}
