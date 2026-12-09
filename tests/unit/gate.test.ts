// The money gate against a real SQLite engine (node:sqlite) behind a tiny D1-shaped adapter: the same SQL that runs on D1.
import { describe, expect, it, beforeEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { capCheck, dayCap, dayRoom, allotFor, claudeCeiling, econMax, fluxUsd, poolState, release, reserve, settle, sweepHolds, toPlatform } from '../../worker/gate';

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE leads (id INTEGER PRIMARY KEY, client_id INTEGER, plan TEXT);
    CREATE TABLE payouts (id INTEGER PRIMARY KEY, lead_id INTEGER, amount_usd REAL, status TEXT, created_at TEXT DEFAULT (datetime('now')));`);
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async <T>() => (db.prepare(sql).get(...(args as never[])) as T) ?? null,
    all: async <T>() => ({ results: db.prepare(sql).all(...(args as never[])) as T[] }),
    run: async () => db.prepare(sql).run(...(args as never[])),
  });
  return { raw: db, prepare: (sql: string) => stmt(sql) } as never as { raw: DatabaseSync; prepare: (s: string) => ReturnType<typeof stmt> };
}

describe('econMax: what one subscription can really pay for', () => {
  it('direct monthly Pro: 40% of the money is the ceiling', () => expect(econMax({ price: 39, months: 1, commission: 0 })).toBeCloseTo(15.6, 2));
  it('first month through a partner (60% of the net) leaves almost nothing', () => {
    const e = econMax({ price: 299, months: 1, commission: 299 * 0.935 * 0.6 });
    expect(e).toBeGreaterThan(0); expect(e).toBeLessThan(70);
  });
  it('a prepaid year spreads the one-off commission over 12 months', () => {
    const e = econMax({ price: 299, months: 12, commission: 2870 * 0.935 * 0.6 });
    expect(e).toBeCloseTo(2870 / 12 * (1 - 0.075 - 0.15) - (2870 * 0.935 * 0.6) / 12 - 0.3, 1);
  });
  it('free has nothing', () => expect(econMax({ price: 0, months: 1, commission: 0 })).toBe(0));
});

describe('reserve / settle / release', () => {
  let db: ReturnType<typeof d1>;
  // personal limits are tested here; the platform day cap (10.12) is a separate layer, tested below
  beforeEach(() => { db = d1(); db.raw.exec(`INSERT INTO settings (key, value) VALUES ('ai_day_cap_usd', '1000000')`); });
  const ask = (client: number, est: number, abs: number, g: number, payer?: 'platform') => ({ client, provider: 'anthropic', op: 'test', est, abs, g, payer, grp: 'g' + client });

  it('never lets one person past the absolute limit, even with many parallel calls', async () => {
    const a = await allotFor(db as never, 1, 'care', 1425); // guarantee $14.25
    const holds = await Promise.all(Array.from({ length: 20 }, () => reserve(db as never, ask(1, 1, a.abs, a.g))));
    const ok = holds.filter(Boolean).length;
    expect(ok).toBe(Math.floor(a.abs)); // 20 parallel $1 calls: only as many as the limit holds
    const st = await poolState(db as never);
    expect(st.held).toBeLessThanOrEqual(a.abs + 1e-9);
  });

  it('settles the exact cost and releases the rest; sub-cent amounts are kept', async () => {
    const a = await allotFor(db as never, 2, 'lite', 240);
    const h = (await reserve(db as never, { ...ask(2, 0.5, a.abs, a.g) }))!;
    await settle(db as never, h, 0.000634);
    const h2 = (await reserve(db as never, ask(2, 0.3, a.abs, a.g)))!;
    await release(db as never, h2);
    const again = await allotFor(db as never, 2, 'lite', 240);
    expect(again.spent).toBeCloseTo(0.000634, 6);
  });

  it('each person has only their own limit: nobody gets volume from someone else\'s unused limit', async () => {
    const q = await allotFor(db as never, 10, 'pro', 11400);  // quiet Ultra: $114, uses nothing
    const p = await allotFor(db as never, 11, 'care', 1425);  // Pro: $14.25
    expect(p.abs).toBeCloseTo(14.25, 2); expect(q.abs).toBeCloseTo(114, 2);
    expect(await reserve(db as never, ask(11, 14.25, p.abs, p.g))).not.toBeNull(); // own limit
    expect(await reserve(db as never, ask(11, 0.01, p.abs, p.g))).toBeNull();      // never above it, whatever others left
  });

  it('a quiet person keeps the whole own limit after a heavy one used theirs', async () => {
    const a = await allotFor(db as never, 20, 'pro', 11400);
    const b = await allotFor(db as never, 21, 'growth', 4845);
    let n = 0; while (await reserve(db as never, ask(21, 1, b.abs, b.g))) n++;
    expect(n).toBe(Math.floor(b.g));
    let m = 0; while (m < 200 && await reserve(db as never, ask(20, 1, a.abs, a.g))) m++;
    expect(m).toBe(Math.floor(a.g));
  });

  it('a first month through a partner still gets its full own limit (E is for reports only)', async () => {
    db.raw.exec(`INSERT INTO leads (id, client_id, plan) VALUES (30, 30, 'pro'); INSERT INTO payouts (lead_id, amount_usd, status) VALUES (30, ${299 * 0.935 * 0.6}, 'due');`);
    const a = await allotFor(db as never, 30, 'pro', 11400);
    expect(a.e).toBeLessThan(a.g); expect(a.abs).toBe(a.g);
    expect(await reserve(db as never, ask(30, a.g, a.abs, a.g))).not.toBeNull();
    expect(await reserve(db as never, ask(30, 0.01, a.abs, a.g))).toBeNull();
  });

  it('a new paid period starts from zero; the old period\'s unused limit does not carry over', async () => {
    const w1 = { start: '2026-11-01T10:00:00.000Z', end: '2026-12-01T10:00:00.000Z' };
    const w2 = { start: '2026-12-01T10:00:00.000Z', end: '2026-12-31T10:00:00.000Z' };
    const p1 = await allotFor(db as never, 60, 'care', 1425, 1, w1);
    expect(await reserve(db as never, { ...ask(60, 10, p1.abs, p1.g), per: p1.per })).not.toBeNull();
    const p2 = await allotFor(db as never, 60, 'care', 1425, 1, w2);
    expect(p2.spent).toBe(0); expect(p2.per).not.toBe(p1.per);
    expect(await reserve(db as never, { ...ask(60, 14.25, p2.abs, p2.g), per: p2.per })).not.toBeNull(); // the full new limit
    expect(await reserve(db as never, { ...ask(60, 0.01, p2.abs, p2.g), per: p2.per })).toBeNull();      // not the old $4.25
  });

  it('VAXO failures go to the platform, not the person; a dead worker counts at full reservation', async () => {
    const a = await allotFor(db as never, 40, 'care', 1425);
    const h = (await reserve(db as never, ask(40, 2, a.abs, a.g)))!;
    await settle(db as never, h, 1.5);
    await toPlatform(db as never, 'g40');
    expect((await allotFor(db as never, 40, 'care', 1425)).spent).toBe(0);
    await reserve(db as never, ask(40, 3, a.abs, a.g));
    db.raw.exec(`UPDATE ledger SET at = datetime('now', '-1 hour') WHERE status = 'held'`);
    await sweepHolds(db as never);
    const st = await poolState(db as never);
    expect(st.spentPlatform).toBeCloseTo(4.5, 6); expect(st.held).toBe(0);
  });

  it('the platform budget stops everything, and an unknown cost never runs', async () => {
    db.raw.exec(`INSERT INTO settings (key, value) VALUES ('ai_month_budget_usd', '3')`);
    const a = await allotFor(db as never, 50, 'pro', 11400);
    expect(await reserve(db as never, ask(50, 2.5, a.abs, a.g))).not.toBeNull();
    expect(await reserve(db as never, ask(50, 1, a.abs, a.g))).toBeNull();
    expect(await reserve(db as never, ask(50, NaN, a.abs, a.g))).toBeNull();
  });
});

describe('cost ceilings', () => {
  it('an Opus app call reserves its whole output and input', () => expect(claudeCeiling('claude-opus-5-5', 20000, 48000)).toBeCloseTo((10000 * 5 + 48000 * 20) / 1e6, 6));
  it('web searches are in the price', () => expect(claudeCeiling('claude-sonnet-5-5', 0, 0, 2)).toBeCloseTo(24000 * 2.5 / 1e6 + 0.02, 6));
  it('a picture costs a fraction of a cent', () => expect(fluxUsd()).toBeCloseTo(4 * 0.0000528 + 4 * 0.0001056, 8));
});

import { record } from '../../worker/gate';
describe('record: a known platform cost goes to the ledger', () => {
  it('Gemini voice is counted as platform spending', async () => {
    const db = d1();
    await record(db as never, { provider: 'gemini', op: 'tts', usd: 0.0012 });
    const st = await poolState(db as never);
    expect(st.spentPlatform).toBeCloseTo(0.0012, 6); expect(st.spentUser).toBe(0);
  });
});

describe('platform day cap ai_day_cap_usd (10.12)', () => {
  const ask = (client: number, est: number, payer?: 'platform') => ({ client, provider: 'anthropic', op: 'test', est, abs: 1000, g: 1000, payer, grp: 'g' + client });
  it('defaults to $5 when not set', async () => { const db = d1(); expect(await dayCap(db as never)).toBe(5); });
  it('20 parallel $1 calls from different people and the platform: exactly 5 pass', async () => {
    const db = d1();
    const holds = await Promise.all(Array.from({ length: 20 }, (_, i) => reserve(db as never, ask(i + 1, 1, i % 3 === 0 ? 'platform' : undefined))));
    expect(holds.filter(Boolean).length).toBe(5);
    expect(await dayRoom(db as never, 0.01)).toBe(false);
  });
  it('a refused call opens one critical HQ event (Telegram via the monitor), not one per call', async () => {
    const db = d1();
    for (let i = 0; i < 8; i++) await reserve(db as never, ask(1, 1));
    const ev = db.raw.prepare(`SELECT COUNT(*) AS n, MAX(sev) AS sev FROM fin_events WHERE key = 'ai_day_cap' AND resolved IS NULL`).get() as { n: number; sev: string };
    expect(ev.n).toBe(1); expect(ev.sev).toBe('critical');
  });
  it('costs written after the fact (voice, probes) count too', async () => {
    const db = d1();
    const { record } = await import('../../worker/gate');
    await record(db as never, { provider: 'gemini', op: 'live voice', usd: 4.5 });
    expect(await reserve(db as never, ask(1, 1))).toBeNull();
    expect(await reserve(db as never, ask(1, 0.4))).not.toBeNull();
  });
  it('yesterday does not count; the owner can change the cap', async () => {
    const db = d1();
    await reserve(db as never, ask(1, 4));
    db.raw.exec(`UPDATE ledger SET at = datetime('now', '-1 day')`);
    expect(await reserve(db as never, ask(1, 4))).not.toBeNull();
    db.raw.exec(`INSERT INTO settings (key, value) VALUES ('ai_day_cap_usd', '20') ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    expect(await reserve(db as never, ask(2, 10))).not.toBeNull();
    expect(await capCheck(db as never, 0)).toBe(false);
  });
});
