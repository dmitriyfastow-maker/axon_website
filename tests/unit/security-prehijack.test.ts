import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { dropUnprovenPassword } from '../../worker/cabinet';

function mk() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE clients (id INTEGER PRIMARY KEY, email TEXT UNIQUE, pass_hash TEXT, pass_salt TEXT, email_verified_at TEXT, name TEXT, profile TEXT, marketing INTEGER);
    CREATE TABLE client_sessions (token TEXT PRIMARY KEY, client_id INTEGER);
    INSERT INTO clients (id, email, pass_hash, pass_salt) VALUES (1, 'victim@x.com', 'h', 's');
    INSERT INTO client_sessions VALUES ('attacker', 1);`);
  const stmt = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => stmt(sql, x), first: async () => raw.prepare(sql).get(...(a as never[])) ?? null, all: async () => ({ results: raw.prepare(sql).all(...(a as never[])) }), run: async () => { const r = raw.prepare(sql).run(...(a as never[])); return { meta: { changes: Number(r.changes) } }; } });
  return { db: { prepare: (s: string) => stmt(s) } as never, raw };
}

describe('09.12 security audit A1: account pre-hijack', () => {
  it('the first proof of the e-mail from another browser drops the unproven password and its sessions', async () => {
    const { db, raw } = mk();
    expect(await dropUnprovenPassword(db, 'victim@x.com', new Request('https://vaxogroup.com/api/me/verify'))).toBe(true);
    expect((raw.prepare('SELECT pass_hash FROM clients WHERE id = 1').get() as any).pass_hash).toBeNull();
    expect((raw.prepare('SELECT COUNT(*) AS n FROM client_sessions').get() as any).n).toBe(0);
  });
  it('a verified account is never touched', async () => {
    const { db, raw } = mk();
    raw.exec(`UPDATE clients SET email_verified_at = datetime('now')`);
    expect(await dropUnprovenPassword(db, 'victim@x.com')).toBe(false);
  });
});
