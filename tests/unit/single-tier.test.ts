import { afterEach, describe, expect, it, vi } from 'vitest';
afterEach(() => vi.useRealTimers());
import { DatabaseSync } from 'node:sqlite';
import { addRenewal, createPayouts } from '../../worker/payouts';
import { ceilingCap, prepaidShare } from '../../worker/allowance';
import { econMax } from '../../worker/gate';

function mk() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE payouts (id INTEGER PRIMARY KEY AUTOINCREMENT, partner_id INTEGER, lead_id INTEGER, kind TEXT, rate INTEGER, base_usd REAL, amount_usd REAL, status TEXT DEFAULT 'due', created_at TEXT DEFAULT (datetime('now')), paid_at TEXT, UNIQUE (lead_id, kind));
    CREATE TABLE leads (id INTEGER PRIMARY KEY, value_usd REAL, closer_id INTEGER, ref TEXT, contact TEXT, client_id INTEGER, status TEXT, plan TEXT);
    CREATE TABLE links (slug TEXT, partner_id INTEGER);
    CREATE TABLE partners (id INTEGER PRIMARY KEY, email TEXT, plan TEXT, parent_id INTEGER, status TEXT, closer TEXT);
    CREATE TABLE clients (id INTEGER PRIMARY KEY, email TEXT);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO partners (id, email, parent_id, status) VALUES (1, 'sponsor@x.com', NULL, 'approved'), (2, 'p@x.com', 1, 'approved');
    INSERT INTO links VALUES ('p2', 2);
    INSERT INTO leads VALUES (10, 129, NULL, 'p2', 'buyer@x.com', 5, 'won', 'growth');`);
  const stmt = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => stmt(sql, x), first: async () => raw.prepare(sql).get(...(a as never[])) ?? null, all: async () => ({ results: raw.prepare(sql).all(...(a as never[])) }), run: async () => { const r = raw.prepare(sql).run(...(a as never[])); return { meta: { changes: Number(r.changes) } }; } });
  return { raw, db: { prepare: (s: string) => stmt(s) } as never };
}

describe('single-tier partner program (30.11.2026)', () => {
  it('from 14.12.2026 a first sale pays only the partner whose link the client came by — no share for their sponsor', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-15T00:00:00Z'));
    const { raw, db } = mk();
    await createPayouts(db, 10);
    const rows = raw.prepare('SELECT partner_id, kind, rate, amount_usd FROM payouts').all() as { partner_id: number; kind: string; rate: number; amount_usd: number }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ partner_id: 2, kind: 'referral', rate: 50 });
    expect(rows[0].amount_usd).toBeCloseTo(129 * 0.935 * 0.5, 1);
  });
  it('from 14.12.2026 a renewal pays 30% to the same partner and nothing to the sponsor', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-15T00:00:00Z'));
    const { raw, db } = mk();
    await createPayouts(db, 10);
    await addRenewal(db, 10, 129);
    const rows = raw.prepare('SELECT partner_id, rate FROM payouts ORDER BY id').all() as { partner_id: number; rate: number }[];
    expect(rows.map((r) => [r.partner_id, r.rate])).toEqual([[2, 50], [2, 30]]);
  });
});

describe('no second level at any date (first commercial version)', () => {
  it('even a sale on 1.12.2026 gives the sponsor nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
    const { raw, db } = mk();
    await createPayouts(db, 10);
    const rows = raw.prepare('SELECT partner_id, rate FROM payouts ORDER BY id').all() as { partner_id: number; rate: number }[];
    expect(rows.map((r) => [r.partner_id, r.rate])).toEqual([[2, 50]]);
  });
});

describe('prepaid periods: AI volume follows the money really paid', () => {
  it('a year at −20% gets 0.8 of the monthly volume every month; 3 and 6 months follow their discounts', () => {
    expect(prepaidShare(1)).toBe(1);
    expect(prepaidShare(3)).toBeCloseTo(0.9);
    expect(prepaidShare(6)).toBeCloseTo(0.85);
    expect(prepaidShare(12)).toBeCloseTo(0.8);
  });
  it('the money ceiling of a prepaid month is counted from the discounted payment', () => {
    // $100/mo bought for a year = $960 → $80 a month; the 40% ceiling is $32, never $40.
    expect(econMax({ price: 100, months: 12, commission: 0, margin: 0, taxFee: 0, infra: 0 })).toBeCloseTo(32, 5);
  });
});

describe('strict 40% ceiling (switch ai_ceiling_strict)', () => {
  it('cuts plan + bonuses to 40% of the payment, keeps paid top-ups on top', () => {
    expect(ceilingCap(13680, 299, 1, 0)).toBe(11960); // Ultra + 20% gift = $136.80 → $119.60
    expect(ceilingCap(288, 8, 1, 0)).toBe(288); // Lite + gift = $2.88, under the $3.20 ceiling → unchanged
    expect(ceilingCap(13680 + 400, 299, 1, 400)).toBe(12360); // a paid $10 pack stays
    expect(ceilingCap(11400, 299, 0.8, 0)).toBe(9568); // a prepaid year month: 40% of $239.20
  });
});

import { wsLimits } from '../../worker/allowance';
describe('wsLimits: the 40% ceiling on the real volume (owner rule 30.11.2026)', () => {
  function db2(refAt: string | null, paidMonths = 1, price = 299) {
    const raw = new DatabaseSync(':memory:');
    raw.exec(`CREATE TABLE leads (id INTEGER PRIMARY KEY, client_id INTEGER, plan TEXT, contact TEXT);
      CREATE TABLE invoices (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, status TEXT, description TEXT, amount REAL, currency TEXT, at TEXT DEFAULT (datetime('now')));
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE referrals (id INTEGER PRIMARY KEY, kind TEXT, at TEXT, lead_id INTEGER, status TEXT, referrer_client_id INTEGER, credited_at TEXT, plan TEXT);
      CREATE TABLE ws_work (client_id INTEGER, work REAL, at TEXT);
      INSERT INTO leads VALUES (1, 7, 'pro', 'u@x.com');`);
    for (let k = 0; k < paidMonths; k++) raw.exec(`INSERT INTO invoices (lead_id, status, description, amount, currency) VALUES (1, 'paid', 'Vaxo subscription', ${price}, 'USD')`);
    if (refAt) raw.exec(`INSERT INTO referrals VALUES (1, 'partner', '${refAt}', 1, 'attributed', NULL, NULL, 'pro')`);
    const stmt = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => stmt(sql, x), first: async () => raw.prepare(sql).get(...(a as never[])) ?? null, all: async () => ({ results: raw.prepare(sql).all(...(a as never[])) }), run: async () => { const r = raw.prepare(sql).run(...(a as never[])); return { meta: { changes: Number(r.changes) } }; } });
    return { prepare: (s: string) => stmt(s) } as never;
  }
  const iso = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');
  it('no welcome gift at all, even for an older invite', async () => {
    const l = await wsLimits(db2(iso(new Date(Date.now() - 3 * 864e5))), 7, 'pro');
    expect(l.cap).toBe(5700); // no gift; first 14 days after the first payment: half of $114
    expect(l.gift).toBeUndefined();
    expect(l.ramp?.share).toBe(0.5);
  });
  it('by a fresh link there is no +20% either', async () => {
    const l = await wsLimits(db2(iso(new Date())), 7, 'pro');
    expect(l.cap).toBe(5700);
    expect(l.gift).toBeUndefined();
  });
  it('after the first 14 days the whole month is open', async () => {
    const d = db2(null);
    (d as any).prepare(`UPDATE invoices SET at = datetime('now', '-15 days')`).run && await (d as any).prepare(`UPDATE invoices SET at = datetime('now', '-15 days')`).run();
    const l = await wsLimits(d, 7, 'pro');
    expect(l.cap).toBe(11400); expect(l.ramp).toBeUndefined();
  });
  it('from the 4th month nothing is added automatically (07.12 v3: cashback is a coupon), still under 40% ($119.60)', async () => {
    const l = await wsLimits(db2(null, 4), 7, 'pro');
    expect(l.cap).toBe(11400); expect(l.cap).toBeLessThanOrEqual(11960);
  });
  it('Lite: loyalty and cashback are coupons now (07.12 v3): the plan volume alone, under the $3.20 ceiling', async () => {
    const l = await wsLimits(db2(null, 4, 8), 7, 'lite');
    // $2.40; the +10%/+20% cashback comes only from a coupon the person turns on after the next payment
    expect(l.cap).toBeLessThanOrEqual(320); expect(l.cap).toBe(240);
  });
});

import { planTopup } from '../../worker/reserve';
import { paidWindow, publicLimits } from '../../worker/allowance';
describe('VAXO AI Reserve Management', () => {
  const base = { billing: 'prepaid' as const, spentSince: 0, topupsSince: 0, held: 0, minTopup: 5, expiryDays: 365 };
  it('owner example: $20 left on the provider balance → the next $40 limit needs only a ~$20 top-up', () => {
    // client 1 paid $100, used $20 of $40 → $20 of bought credit is still on the balance; client 2 opens a new $40 limit
    const p = planTopup({ ...base, confirmed: 40, spentSince: 20, burnDay: 100, openLimits: 40, buffer: 0 });
    expect(p.available).toBe(20); expect(p.topup).toBe(20);
  });
  it('without a confirmed reading nothing counts as real credit', () => {
    const p = planTopup({ ...base, confirmed: null, burnDay: 5, openLimits: 100 });
    expect(p.mode).toBe('unconfirmed'); expect(p.available).toBeNull(); expect(p.topup).toBe(0);
  });
  it('buys only what will likely be spent, not 40% of everyone', () => {
    // $1,000 of open limits, but the real pace is $2/day: two weeks × 1.3 + $10 buffer = $46.4 needed, $30 there
    const p = planTopup({ ...base, confirmed: 30, burnDay: 2, openLimits: 1000 });
    expect(p.topup).toBe(20); // 16.4 rounded up to $5 steps
  });
  it('reservations of running calls are not spendable', () => {
    const p = planTopup({ ...base, confirmed: 50, held: 45, burnDay: 0, openLimits: 0 });
    expect(p.available).toBe(5); expect(p.topup).toBe(5);
  });
  it('postpaid providers (Workers AI) need no top-up', () => expect(planTopup({ ...base, billing: 'postpaid', confirmed: null, burnDay: 9, openLimits: 9 }).mode).toBe('postpaid'));
  it('warns when a balance would outlive its 12-month expiry', () => expect(planTopup({ ...base, confirmed: 500, burnDay: 0.5, openLimits: 10 }).expiryRisk).toBe(true));

  const q = (at: string | null) => ({ prepare: () => ({ bind: () => ({ first: async () => (at ? { at } : null) }) }) }) as never;
  const now = new Date('2026-12-15T12:00:00Z');
  it('the limit lives one month from the payment, not until the 1st', async () => {
    const w = (await paidWindow(q('2026-11-30 09:00:00'), 7, 1, now))!;
    expect(w.start).toBe('2026-11-30T09:00:00.000Z'); expect(w.end).toBe('2026-12-30T09:00:00.000Z'); expect(w.expired).toBe(false);
  });
  it('a prepaid 3-month plan opens one monthly period after another (anniversaries)', async () => {
    const w = (await paidWindow(q('2026-10-20 00:00:00'), 7, 3, now))!;
    expect(w.start).toBe('2026-11-20T00:00:00.000Z'); expect(w.expired).toBe(false);
  });
  it('after the paid period without a renewal: expired, nothing new opens', async () => {
    const w = (await paidWindow(q('2026-11-01 00:00:00'), 7, 1, now))!;
    expect(w.expired).toBe(true);
  });
  it('the person sees only percentages and dates, never AI money', () => {
    const p = publicLimits({ cap: 11400, base: 11400, bonus: 0, day: { pct: 3, reset: 'x' }, week: { pct: 3, reset: 'x' }, month: { pct: 3, reset: 'x' }, blocked: null, packs: [], window: { start: 'a', end: 'b', expired: false } }) as Record<string, unknown>;
    expect(p.cap).toBeUndefined(); expect(p.base).toBeUndefined(); expect(p.window).toBeUndefined(); expect((p.month as { pct: number }).pct).toBe(3);
  });
});

import { isTestSale } from '../../worker/payouts';
describe('test data never creates partner obligations', () => {
  it('a lead marked test, or a team-domain buyer or partner, is a test sale', async () => {
    const raw = new DatabaseSync(':memory:');
    raw.exec(`CREATE TABLE leads (id INTEGER PRIMARY KEY, page TEXT, contact TEXT, ref TEXT, client_id INTEGER);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); INSERT INTO settings VALUES ('internal_client_ids', '9');
      CREATE TABLE links (slug TEXT, partner_id INTEGER); CREATE TABLE partners (id INTEGER PRIMARY KEY, email TEXT);
      INSERT INTO partners VALUES (1, 'test@vaxogroup.com'), (2, 'real@gmail.com'); INSERT INTO links VALUES ('a', 1), ('b', 2);
      INSERT INTO leads VALUES (1, 'test', 'x@gmail.com', 'b', NULL), (2, '/', 'buyer@gmail.com', 'a', NULL), (3, '/', 'buyer@gmail.com', 'b', NULL), (4, '/', 'qa@vaxogroup.com', 'b', NULL), (5, '/', 'owner@gmail.com', 'b', 9);`);
    const stmt = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => stmt(sql, x), first: async () => raw.prepare(sql).get(...(a as never[])) ?? null });
    const db = { prepare: (s: string) => stmt(s) } as never;
    expect(await isTestSale(db, 1)).toBe(true);
    expect(await isTestSale(db, 2)).toBe(true);
    expect(await isTestSale(db, 3)).toBe(false);
    expect(await isTestSale(db, 4)).toBe(true);
    expect(await isTestSale(db, 5)).toBe(true); // owner-controlled account
  });
});
