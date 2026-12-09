import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
const W = '../../worker/';
function mk(withShop: boolean) {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE leads (id INTEGER PRIMARY KEY, client_id INTEGER, plan TEXT, contact TEXT);
    CREATE TABLE invoices (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, status TEXT, description TEXT, amount REAL, currency TEXT, at TEXT DEFAULT (datetime('now')), paid_at TEXT);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE referrals (id INTEGER PRIMARY KEY, kind TEXT, at TEXT, lead_id INTEGER, status TEXT, referrer_client_id INTEGER, credited_at TEXT, plan TEXT);
    CREATE TABLE ws_work (client_id INTEGER, work REAL, at TEXT); CREATE TABLE messages (id INTEGER PRIMARY KEY, lead_id INTEGER, sender TEXT, kind TEXT, text TEXT, at TEXT DEFAULT (datetime('now')));
    INSERT INTO leads VALUES (1, 7, 'pro', 'a@x.com');  -- '[PLAN pro]' lead from /api/lead, never paid
    INSERT INTO leads VALUES (2, 7, NULL, 'a@x.com');`);
  if (withShop) raw.exec(`INSERT INTO invoices (lead_id, status, description, amount, currency) VALUES (2, 'paid', 'Vaxo template: Review kit', 9, 'USD')`);
  const stmt = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => stmt(sql, x), first: async () => raw.prepare(sql).get(...(a as never[])) ?? null, all: async () => ({ results: raw.prepare(sql).all(...(a as never[])) }), run: async () => { const r = raw.prepare(sql).run(...(a as never[])); return { meta: { changes: Number(r.changes) } }; } });
  return { prepare: (s: string) => stmt(s) } as never;
}
describe('09.12 security audit B1/B2: no AI money without a paid subscription', () => {
  it('unpaid [PLAN pro] lead: trial, and the workspace volume is 0', async () => {
    const { allowance, wsLimits } = await import(W + 'allowance.ts');
    const db = mk(false);
    const al = await allowance(db, [1, 2]);
    expect(al.trial).toBe(true);
    expect((await wsLimits(db, 7, al.plan)).cap).toBe(0);
  });
  it('a $9 template does not end the trial', async () => {
    const { allowance, wsLimits } = await import(W + 'allowance.ts');
    const db = mk(true);
    const al = await allowance(db, [1, 2]);
    expect(al.trial).toBe(true);
    expect((await wsLimits(db, 7, al.plan)).cap).toBe(0);
  });
});
