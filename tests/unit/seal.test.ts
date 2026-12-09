import { describe, it, expect, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { open, resealAll, seal, setSealKey } from '../../worker/sitepay';

const ADMIN = 'admin-token-0123456789-abcdefghijklmnop', SK = 'seal-key-0123456789-abcdefghijklmnopqrst';
function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  const stmt = (sql: string, args: unknown[] = []) => ({ bind: (...a: unknown[]) => stmt(sql, a), first: async () => db.prepare(sql).get(...(args as never[])) ?? null, all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }), run: async () => db.prepare(sql).run(...(args as never[])) });
  return { raw: db, prepare: (s: string) => stmt(s) };
}
afterEach(() => setSealKey(undefined));

describe('SEAL_KEY (10.12, X10)', () => {
  it('without SEAL_KEY nothing changes', async () => { expect(await open(ADMIN, await seal(ADMIN, 'sk-ant-x'))).toBe('sk-ant-x'); });
  it('with SEAL_KEY new blobs no longer open with the admin token alone', async () => {
    setSealKey(SK); const b = await seal(ADMIN, 'sk-ant-y');
    setSealKey(undefined); await expect(open(ADMIN, b)).rejects.toThrow();
    setSealKey(SK); expect(await open(ADMIN, b)).toBe('sk-ant-y');
  });
  it('old blobs still open, and resealAll moves them to SEAL_KEY', async () => {
    const db = d1(); const old = await seal(ADMIN, 'sk-ant-old');
    db.raw.prepare('INSERT INTO settings VALUES (?, ?)').run('anthropic_key', old);
    setSealKey(SK);
    expect(await open(ADMIN, old)).toBe('sk-ant-old');
    expect(await resealAll(db as never, ADMIN)).toBe(1);
    expect(await resealAll(db as never, ADMIN)).toBe(0);
    const now = (db.raw.prepare("SELECT value FROM settings WHERE key = 'anthropic_key'").get() as { value: string }).value;
    expect(await open('wrong-admin-token-xxxxxxxxxxxxxxxxxxxx', now)).toBe('sk-ant-old');
  });
  it('a short SEAL_KEY is ignored', async () => { setSealKey('short'); expect(await open(ADMIN, await seal(ADMIN, 'k'))).toBe('k'); });
});
