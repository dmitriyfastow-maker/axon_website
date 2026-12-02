// Creem Affiliate Hub sync with a mocked API (no Creem account yet).
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { creemTotals, syncCreemAffiliates } from '../../worker/creemaff';

function d1() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE partners (id INTEGER PRIMARY KEY, email TEXT); INSERT INTO partners VALUES (5, 'ann@x.com');
    CREATE TABLE pay_events (id TEXT PRIMARY KEY, provider TEXT, type TEXT, ref TEXT);`);
  const stmt = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => stmt(sql, x), first: async () => raw.prepare(sql).get(...(a as never[])) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...(a as never[])) }), run: async () => { const r = raw.prepare(sql).run(...(a as never[])); return { meta: { changes: Number(r.changes) } }; } });
  return { raw, prepare: (s: string) => stmt(s) } as any;
}
function api(state: { affs: any[]; coms: Record<string, any[]> }) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const u = new URL(url); const m = u.pathname.match(/\/affiliates\/([^/]+)\/commissions$/);
    const items = m ? state.coms[decodeURIComponent(m[1])] || [] : state.affs;
    return new Response(JSON.stringify({ items, pagination: { next_page: null } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}
describe('Creem affiliate sync', () => {
  it('stores each commission once, maps the partner by e-mail, follows status changes', async () => {
    const db = d1();
    const st = { affs: [{ id: 'aff_1', email: 'ANN@x.com', conversions: 1, earnings: 1170 }], coms: { aff_1: [{ id: 'com_1', affiliate: 'aff_1', amount: 1170, currency: 'usd', status: 'pending', sale: 'tran_1' }] } };
    const { f } = api(st);
    await syncCreemAffiliates(db, 'k', { fetch: f });
    await syncCreemAffiliates(db, 'k', { fetch: f }); // repeat: no duplicates
    expect((db.raw.prepare('SELECT COUNT(*) AS n FROM creem_commissions').get() as any).n).toBe(1);
    expect(await creemTotals(db, 5)).toEqual({ total: 11.7, paid: 0, available: 0, pending: 11.7 });
    st.coms.aff_1[0].status = 'paid';
    await syncCreemAffiliates(db, 'k', { fetch: f });
    expect((await creemTotals(db, 5)).paid).toBe(11.7);
  });
  it('polls commissions only for affiliates that changed', async () => {
    const db = d1();
    const st = { affs: [{ id: 'aff_1', email: 'ann@x.com', conversions: 0, earnings: 0 }, { id: 'aff_2', email: 'z@y.com', conversions: 0, earnings: 0 }], coms: {} as Record<string, any[]> };
    const a = api(st); await syncCreemAffiliates(db, 'k', { fetch: a.f });
    const b = api(st); await syncCreemAffiliates(db, 'k', { fetch: b.f });
    expect(b.calls.filter((u) => u.includes('/commissions')).length).toBe(0); // nothing changed → one list call only
  });
  it('raises an alert when Creem keeps a commission on a refunded sale', async () => {
    const db = d1();
    db.raw.exec(`INSERT INTO pay_events VALUES ('ev_r', 'creem', 'refund.created', 'tran_9')`);
    const { f } = api({ affs: [{ id: 'aff_1', email: 'ann@x.com', conversions: 1, earnings: 500 }], coms: { aff_1: [{ id: 'com_9', affiliate: 'aff_1', amount: 500, status: 'approved', sale: 'tran_9' }] } });
    const r = await syncCreemAffiliates(db, 'k', { fetch: f });
    expect(r.staleAfterRefund).toBe(1);
    expect((db.raw.prepare(`SELECT COUNT(*) AS n FROM fin_events WHERE key = 'creem_commission_after_refund' AND resolved IS NULL`).get() as any).n).toBe(1);
  });
});
