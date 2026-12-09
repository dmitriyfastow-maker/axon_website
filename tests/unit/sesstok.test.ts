import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { tokKey, tokPair, hashSessions } from '../../worker/sesstok';
import { setSealKey, seal, open, sealLeft, resealAll, sealKid } from '../../worker/sitepay';

function d1() {
  const db = new DatabaseSync(':memory:');
  const stmt = (sql: string, args: unknown[] = []) => ({ bind: (...a: unknown[]) => stmt(sql, a), first: async () => db.prepare(sql).get(...(args as never[])) ?? null, all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }), run: async () => db.prepare(sql).run(...(args as never[])) });
  return { raw: db, prepare: (s: string) => stmt(s) };
}
const T = 'a'.repeat(64);

describe('session tokens are stored hashed (10.12)', () => {
  it('a database copy cannot be replayed as a cookie', async () => {
    const k = await tokKey(T);
    expect(k).toMatch(/^h[a-f0-9]{64}$/);
    const [h, raw] = await tokPair(k.slice(1)); // attacker sends the stored hash without the h
    expect(h).not.toBe(k); expect(raw).not.toBe(k);
    const [h2, raw2] = await tokPair(k); // or the whole stored value
    expect(h2).not.toBe(k); expect(raw2).toBe('-');
  });
  it('the real cookie still matches; legacy raw rows are converted hourly', async () => {
    const db = d1();
    db.raw.exec(`CREATE TABLE client_sessions (token TEXT, client_id INT); CREATE TABLE sessions (token TEXT, partner_id INT)`);
    db.raw.prepare('INSERT INTO client_sessions VALUES (?, 1)').run(T);
    const q = `SELECT client_id FROM client_sessions WHERE token IN (?, ?)`;
    expect(db.raw.prepare(q).get(...(await tokPair(T)))).toBeTruthy(); // legacy row works
    expect(await hashSessions(db as never)).toBe(1);
    expect((db.raw.prepare('SELECT token FROM client_sessions').get() as { token: string }).token).toBe(await tokKey(T));
    expect(db.raw.prepare(q).get(...(await tokPair(T)))).toBeTruthy(); // still signed in after conversion
  });
});

describe('SEAL_KEY rotation (10.12)', () => {
  it('old key in SEAL_KEY_PREV: everything opens, hourly job moves it to the new key, nothing is lost', async () => {
    const db = d1(); db.raw.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
    const A = 'A'.repeat(40), B = 'B'.repeat(40), tok = 'admin-token-xyz';
    setSealKey(A);
    db.raw.prepare(`INSERT INTO settings VALUES ('anthropic_key', ?)`).run(await seal(tok, 'sk-ant-secret-1'));
    const kidA = await sealKid();
    setSealKey(B, A); // rotation
    expect(await sealKid()).not.toBe(kidA);
    const v = (db.raw.prepare(`SELECT value FROM settings`).get() as { value: string }).value;
    expect(await open(tok, v)).toBe('sk-ant-secret-1');
    expect(await sealLeft(db as never, tok)).toBe(1);
    expect(await resealAll(db as never, tok)).toBe(1);
    expect(await sealLeft(db as never, tok)).toBe(0);
    setSealKey(B); // previous key removed
    const v2 = (db.raw.prepare(`SELECT value FROM settings`).get() as { value: string }).value;
    expect(await open('wrong-token', v2)).toBe('sk-ant-secret-1');
    expect(v2).not.toContain('sk-ant');
    setSealKey(undefined);
  });
  it('a backup without SEAL_KEY does not open', async () => {
    setSealKey('C'.repeat(40));
    const blob = await seal('tok', 'secret-value');
    setSealKey(undefined);
    await expect(open('tok', blob)).rejects.toBeTruthy();
  });
});
