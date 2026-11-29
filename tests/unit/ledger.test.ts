// Partner Ledger: states, the $20 minimum, no double payout, failed transfers, offsets, changed details, large sums.
import { describe, expect, it, beforeEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { balance, moveRequest, requestPayout, rowState, toCsv, listRequests } from '../../worker/ledger';
import { clawback } from '../../worker/payouts';

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE events (kind TEXT, path TEXT, country TEXT);
    CREATE TABLE leads (id INTEGER PRIMARY KEY, country TEXT);
    CREATE TABLE partners (id INTEGER PRIMARY KEY, name TEXT, email TEXT, payout_profile TEXT, payout_filled_at TEXT);
    CREATE TABLE payouts (id INTEGER PRIMARY KEY AUTOINCREMENT, partner_id INTEGER, lead_id INTEGER, kind TEXT, rate INTEGER, base_usd REAL, amount_usd REAL,
      status TEXT DEFAULT 'due', created_at TEXT DEFAULT (datetime('now')), paid_at TEXT, UNIQUE (lead_id, kind));`);
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async <T>() => (db.prepare(sql).get(...(args as never[])) as T) ?? null,
    all: async <T>() => ({ results: db.prepare(sql).all(...(args as never[])) as T[] }),
    run: async () => { const r = db.prepare(sql).run(...(args as never[])); return { meta: { changes: Number(r.changes) } }; },
  });
  return { raw: db, prepare: (sql: string) => stmt(sql) } as never as { raw: DatabaseSync; prepare: (s: string) => ReturnType<typeof stmt> };
}
const profile = (account = 'UA213223130000026007233566001') => JSON.stringify({ status: 'fop', country: 'Ukraine', residency: 'Ukraine', legal_name: 'ФОП Тест', method: 'fop_ua', account });
let db: ReturnType<typeof d1>;
const add = (lead: number, amount: number, daysAgo: number, kind = 'referral', country = 'UA') => {
  db.raw.prepare('INSERT OR IGNORE INTO leads (id, country) VALUES (?, ?)').run(lead, country);
  db.raw.prepare(`INSERT INTO payouts (partner_id, lead_id, kind, rate, base_usd, amount_usd, created_at) VALUES (1, ?, ?, 50, ?, ?, datetime('now', ?))`).run(lead, kind, amount * 2, amount, `-${daysAgo} days`);
};
beforeEach(() => {
  db = d1();
  db.raw.prepare(`INSERT INTO partners (id, name, payout_profile, payout_filled_at) VALUES (1, 'P', ?, datetime('now'))`).run(profile());
});

describe('Partner Ledger', () => {
  it('pending until the hold passes, then available; nothing burns under the minimum', async () => {
    add(1, 9.5, 3); add(2, 4, 20);
    const b = await balance(db as never, 1);
    expect(b.pending).toBe(9.5); expect(b.available).toBe(4); expect(b.min).toBe(20); expect(b.canRequest).toBe(false); expect(b.short).toBe(16);
    expect((await requestPayout(db as never, 1, 'op1')).ok).toBe(false); // under $20: carried over, not lost
    expect((await balance(db as never, 1)).available).toBe(4);
  });
  it('the minimum is a setting, not code', async () => {
    add(1, 4, 20); db.raw.prepare(`INSERT INTO settings VALUES ('payout_min_usd', '3')`).run();
    expect((await requestPayout(db as never, 1, 'op1')).ok).toBe(true);
  });
  it('one request per row: two parallel clicks never pay twice', async () => {
    add(1, 30, 20); add(2, 25, 20);
    const [a, b] = await Promise.all([requestPayout(db as never, 1, 'x'), requestPayout(db as never, 1, 'y')]);
    const oks = [a, b].filter((r) => r.ok);
    expect(oks.length).toBe(1);
    expect((oks[0] as { amount: number }).amount).toBe(55);
    expect((await requestPayout(db as never, 1, 'x')).ok).toBe(true); // same op again = the same request, no new one
    expect(db.raw.prepare(`SELECT COUNT(*) n FROM payout_requests WHERE status != 'failed'`).get()).toEqual({ n: 1 });
  });
  it('approve → paid needs proof; rows become paid; a failed transfer returns the money to available', async () => {
    add(1, 30, 20);
    const r = (await requestPayout(db as never, 1, 'a')) as { id: number };
    expect((await moveRequest(db as never, r.id, 'paid')).ok).toBe(false); // cannot skip approval
    expect((await moveRequest(db as never, r.id, 'approved')).ok).toBe(true);
    expect((await moveRequest(db as never, r.id, 'paid')).error).toBe('proof');
    expect((await moveRequest(db as never, r.id, 'failed')).ok).toBe(true);
    expect((await balance(db as never, 1)).available).toBe(30);
    const r2 = (await requestPayout(db as never, 1, 'b')) as { id: number };
    await moveRequest(db as never, r2.id, 'approved');
    expect((await moveRequest(db as never, r2.id, 'paid', { proof: 'mono ref 123' })).ok).toBe(true);
    expect((await moveRequest(db as never, r2.id, 'paid', { proof: 'again' })).ok).toBe(true); // same state: nothing happens
    const b = await balance(db as never, 1); expect(b.paid).toBe(30); expect(b.available).toBe(0);
  });
  it('changed bank details after the request stop the payout until a new request', async () => {
    add(1, 30, 20);
    const r = (await requestPayout(db as never, 1, 'a')) as { id: number };
    db.raw.prepare('UPDATE partners SET payout_profile = ? WHERE id = 1').run(profile('UA000000000000000000000000000'));
    expect((await moveRequest(db as never, r.id, 'approved')).error).toBe('details_changed');
  });
  it('a sanctions review holds the payout; large sums need an explicit confirmation', async () => {
    add(1, 600, 20);
    const r = (await requestPayout(db as never, 1, 'a')) as { id: number };
    expect((await moveRequest(db as never, r.id, 'approved')).error).toBe('confirm_large');
    db.raw.prepare(`INSERT INTO settings VALUES ('geo_hold_1', '{}')`).run();
    expect((await moveRequest(db as never, r.id, 'approved', { confirm: true })).error).toBe('sanctions_review');
  });
  it('a chargeback after payout is offset against the next request', async () => {
    add(1, 30, 20);
    const r = (await requestPayout(db as never, 1, 'a')) as { id: number };
    await moveRequest(db as never, r.id, 'approved'); await moveRequest(db as never, r.id, 'paid', { proof: 'ref' });
    await clawback(db as never, 1, 'chargeback'); // −30 line
    add(2, 50, 20);
    expect((await balance(db as never, 1)).available).toBe(20);
    const n = (await requestPayout(db as never, 1, 'b')) as { amount: number };
    expect(n.amount).toBe(20);
    expect(rowState({ amount_usd: 30, status: 'cancelled', created_at: '2026-01-01 00:00:00', request_id: null, country: null, req_status: null, held: 0 })).toBe('reversed');
  });
  it('EU buyer: the hold is never shorter than the statutory period; the CSV registry masks the account', async () => {
    add(1, 30, 13, 'referral', 'DE');
    expect((await balance(db as never, 1)).pending).toBe(30);
    db.raw.prepare(`UPDATE payouts SET created_at = datetime('now', '-15 days')`).run();
    await requestPayout(db as never, 1, 'a');
    const csv = toCsv(await listRequests(db as never));
    expect(csv).toContain('UA21…6001'); expect(csv).not.toContain('UA213223130000026007233566001');
  });
  it('a paused payout way refuses requests (owner setting)', async () => {
    add(1, 30, 20); db.raw.prepare(`INSERT INTO settings VALUES ('payout_methods_paused', 'usdt,fop_ua')`).run();
    expect((await requestPayout(db as never, 1, 'a')).error).toBe('method_paused');
  });
});
