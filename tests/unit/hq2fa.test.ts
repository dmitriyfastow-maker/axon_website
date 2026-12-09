import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handleAdminApi } from '../../worker/admin';
import { handleStaffLogin, staffSessionByEmail } from '../../worker/staff';
import { f2Google, f2Start, F2_DAYS } from '../../worker/hq2fa';

// 10.12 HQ second factor: no lock-out, no bypass by the bare key, Google must be a fresh sign-in of an HQ person.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function d1(): any {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync('migrations/0027_staff.sql', 'utf8'));
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE login_fails (email TEXT, at TEXT DEFAULT (datetime('now')));
    INSERT INTO staff (email, role) VALUES ('owner@vaxo.test', 'owner'), ('manager@vaxo.test', 'manager');`);
  const stmt = (sql: string, args: unknown[] = []) => ({ bind: (...a: unknown[]) => stmt(sql, a), first: async () => db.prepare(sql).get(...(args as never[])) ?? null, all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }), run: async () => db.prepare(sql).run(...(args as never[])) });
  return { raw: db, prepare: (s: string) => stmt(s) };
}
const KEY = 'K'.repeat(48);
const sent: string[] = [];
const notify = async (t: string) => { sent.push(t); };
const admin = (db: any, path: string, bearer: string, body?: unknown) =>
  handleAdminApi(db, new Request('https://x/api/admin/' + path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), KEY, path, notify as never);
const staff = (db: any, path: string, body: unknown, bearer = '') =>
  handleStaffLogin(db, new Request('https://x/api/staff/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body) }), path, notify, KEY);
const j = async (r: Response): Promise<any> => ({ status: r.status, ...((await r.json()) as Record<string, any>) });

describe('HQ second factor', () => {
  it('off (default): everything works as before, the key opens a session', async () => {
    const db = d1();
    expect((await admin(db, 'me', KEY)).status).toBe(200);
    const k = await j(await staff(db, 'key', { key: KEY }));
    expect(k.token).toMatch(/^k_[a-f0-9]{48}$/);
    expect((await admin(db, 'me', k.token)).status).toBe(200);
    expect((await j(await staff(db, 'key', { key: 'K'.repeat(47) + 'x' }))).status).toBe(401);
  });

  it('cannot be switched on without a passed Google step and recovery codes (no lock-out)', async () => {
    const db = d1();
    const { token } = await j(await staff(db, 'key', { key: KEY }));
    expect((await j(await admin(db, '2fa/on', token, {}))).error).toBe('pass_google_first');
    expect((await j(await admin(db, '2fa/on', KEY, {}))).error).toBe('sign_in_with_session'); // the bare key cannot switch it
    const codes = (await j(await admin(db, '2fa/codes', token, {}))).codes as string[];
    expect(codes).toHaveLength(10);
    expect((db as any).raw.prepare('SELECT code_hash FROM staff_recovery').all().map((r: any) => r.code_hash).join()).not.toContain(codes[0].replace('-', '')); // hashes only
    expect((await j(await staff(db, 'recover', { code: codes[0] }, token))).ok).toBe(true);
    expect((await j(await admin(db, '2fa/on', token, {}))).ok).toBe(true);
    expect(sent.some((t) => t.includes('ВКЛЮЧЁН'))).toBe(true);
  });

  it('on: the bare key, a fresh key session and an e-mail-code session all need the second factor', async () => {
    const db = d1();
    const { token } = await j(await staff(db, 'key', { key: KEY }));
    const codes = (await j(await admin(db, '2fa/codes', token, {}))).codes as string[];
    await staff(db, 'recover', { code: codes[0] }, token);
    await admin(db, '2fa/on', token, {});
    expect(await j(await admin(db, 'me', KEY))).toMatchObject({ status: 401, use_session: true });
    const fresh = (await j(await staff(db, 'key', { key: KEY }))).token;
    expect(await j(await admin(db, 'me', fresh))).toMatchObject({ status: 401, need2fa: true });
    // e-mail code path
    (db as any).raw.prepare(`INSERT INTO staff_codes (email, code_hash, expires_at) VALUES ('owner@vaxo.test', ?, datetime('now', '+15 minutes'))`).run(
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('vaxo-hq:owner@vaxo.test:123456'))), (b) => b.toString(16).padStart(2, '0')).join(''));
    const s = (await j(await staff(db, 'login', { email: 'owner@vaxo.test', code: '123456' }))).token;
    expect(await j(await admin(db, 'me', s))).toMatchObject({ status: 401, need2fa: true });
    // Google alone is no longer a way in
    expect(await staffSessionByEmail(db, 'owner@vaxo.test')).toBeNull();
    // a used recovery code does not work twice
    expect((await j(await staff(db, 'recover', { code: codes[0] }, fresh))).ok).toBe(false);
    expect((await j(await staff(db, 'recover', { code: codes[1] }, fresh))).ok).toBe(true);
    expect((await admin(db, 'me', fresh)).status).toBe(200);
  });

  it('Google step: must be fresh, must be an HQ owner for the key session, the same person for a staff session', async () => {
    const db = d1();
    const { token } = await j(await staff(db, 'key', { key: KEY }));
    const now = Date.now();
    let n = (await f2Start(db, token))!;
    expect(await f2Google(db, n, 'owner@vaxo.test', Math.floor(now / 1000) - 3600, now)).toBe('stale'); // old Google cookie
    n = (await f2Start(db, token))!;
    expect(await f2Google(db, n, 'manager@vaxo.test', Math.floor(now / 1000) - 10, now)).toBe('denied'); // not an owner
    n = (await f2Start(db, token))!;
    expect(await f2Google(db, n, 'stranger@gmail.test', Math.floor(now / 1000) - 10, now)).toBe('denied');
    n = (await f2Start(db, token))!;
    expect(await f2Google(db, n, 'owner@vaxo.test', Math.floor(now / 1000) - 10, now)).toBe('ok');
    expect(await f2Google(db, n, 'owner@vaxo.test', Math.floor(now / 1000) - 10, now)).toBe('expired'); // nonce is single-use
    // manager session: only the manager's own Google account counts
    const mid = ((db as any).raw.prepare(`SELECT id FROM staff WHERE email = 'manager@vaxo.test'`).get() as { id: number }).id;
    const mt = 's_' + 'b'.repeat(48);
    (db as any).raw.prepare('INSERT INTO staff_sessions (token, staff_id) VALUES (?, ?)').run(
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(mt))), (b) => b.toString(16).padStart(2, '0')).join(''), mid);
    n = (await f2Start(db, mt))!;
    expect(await f2Google(db, n, 'owner@vaxo.test', Math.floor(now / 1000) - 10, now)).toBe('denied');
    n = (await f2Start(db, mt))!;
    expect(await f2Google(db, n, 'manager@vaxo.test', Math.floor(now / 1000) - 10, now)).toBe('ok');
    // a manager cannot use the owner's recovery codes
    expect((await j(await staff(db, 'recover', { code: 'AAAAA-AAAAA' }, mt))).ok).toBe(false);
    expect(F2_DAYS).toBe(30);
  });

  it('switching off needs the second factor too; break-glass is the Cloudflare-level setting', async () => {
    const db = d1();
    const { token } = await j(await staff(db, 'key', { key: KEY }));
    const codes = (await j(await admin(db, '2fa/codes', token, {}))).codes as string[];
    await staff(db, 'recover', { code: codes[0] }, token);
    await admin(db, '2fa/on', token, {});
    const other = (await j(await staff(db, 'key', { key: KEY }))).token;
    expect((await admin(db, '2fa/off', other, {})).status).toBe(401); // need2fa before anything
    (db as any).raw.exec(`UPDATE settings SET value = 'off' WHERE key = 'admin_2fa'`); // owner via wrangler d1
    expect((await admin(db, 'me', KEY)).status).toBe(200);
  });
});
