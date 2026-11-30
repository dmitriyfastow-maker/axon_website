// The money gate against a real SQLite engine (node:sqlite) behind a tiny D1-shaped adapter: the same SQL that runs on D1.
import { describe, expect, it, beforeEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { allotFor, claudeCeiling, econMax, fluxUsd, poolState, release, reserve, settle, sweepHolds, toPlatform } from '../../worker/gate';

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
  beforeEach(() => { db = d1(); });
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

  it('extra volume above the guarantee comes only from the real free pool', async () => {
    // a quiet Ultra subscriber (direct) leaves real headroom E − G; a Pro user may use it, but never past their own abs
    const q = await allotFor(db as never, 10, 'pro', 11400);  // G 114, E 119.6
    const p = await allotFor(db as never, 11, 'care', 1425);  // G 14.25, E 15.6 → abs 15.6
    expect(q.e).toBeGreaterThan(q.g); expect(p.abs).toBeCloseTo(15.6, 1);
    expect(await reserve(db as never, ask(11, 14.25, p.abs, p.g))).not.toBeNull();   // the guarantee
    expect(await reserve(db as never, ask(11, 1.3, p.abs, p.g))).not.toBeNull();     // extra from the pool, within abs
    expect(await reserve(db as never, ask(11, 0.2, p.abs, p.g))).toBeNull();         // past abs: never
  });

  it('a late heavy user always finds their own guarantee, even after others drained the pool', async () => {
    const a = await allotFor(db as never, 20, 'pro', 11400);      // quiet all month
    const b = await allotFor(db as never, 21, 'growth', 4845);
    // b uses its guarantee and every cent of extra the pool allows
    let n = 0; while (await reserve(db as never, ask(21, 1, b.abs, b.g))) n++;
    expect(n).toBeLessThanOrEqual(Math.floor(b.abs));
    // a comes on the last day: the whole guarantee is still there
    let m = 0; while (m < 200 && await reserve(db as never, ask(20, 1, a.abs, a.g))) m++;
    expect(m).toBeGreaterThanOrEqual(Math.floor(a.g));
    const st = await poolState(db as never);
    expect(st.rawFree).toBeGreaterThanOrEqual(-1e-9); // the pool never goes below zero
  });

  it('a deficit subscription (first month via a partner) gets its guarantee but no extra, and lowers the pool', async () => {
    db.raw.exec(`INSERT INTO leads (id, client_id, plan) VALUES (30, 30, 'pro'); INSERT INTO payouts (lead_id, amount_usd, status) VALUES (30, ${299 * 0.935 * 0.6}, 'due');`);
    const a = await allotFor(db as never, 30, 'pro', 11400);
    expect(a.e).toBeLessThan(a.g); expect(a.abs).toBe(a.g);
    const st = await poolState(db as never);
    expect(st.rawFree).toBeLessThan(0); expect(st.free).toBe(0);
    expect(await reserve(db as never, ask(30, a.g, a.abs, a.g))).not.toBeNull(); // the promise is kept
    expect(await reserve(db as never, ask(30, 0.01, a.abs, a.g))).toBeNull();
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

import { refreshForecasts } from '../../worker/gate';
describe('pool boost (Mode B): extra volume only from truly free capacity', () => {
  let db: ReturnType<typeof d1>;
  beforeEach(() => { db = d1(); });
  const ask = (client: number, est: number, abs: number, g: number) => ({ client, provider: 'anthropic', op: 'test', est, abs, g, grp: 'b' + client });
  const lateInMonth = () => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 26, 12)); };
  const setup = async () => {
    const heavy = await allotFor(db as never, 1, 'care', 1425); // Pro, guarantee $14.25
    const quiet: { abs: number; g: number }[] = [];
    for (let c = 2; c <= 11; c++) quiet.push(await allotFor(db as never, c, 'care', 1425)); // 10 quiet Pro users
    for (let c = 2; c <= 11; c++) { const h = await reserve(db as never, ask(c, 1, quiet[0].abs, quiet[0].g)); await settle(db as never, h!, 1); } // $1 each
    const h = await reserve(db as never, ask(1, heavy.abs, heavy.abs, heavy.g)); await settle(db as never, h!, heavy.abs); // heavy used everything
    return { heavy, quiet };
  };
  it('off by default: nobody goes above their own limit', async () => {
    const { heavy } = await setup();
    await refreshForecasts(db as never, lateInMonth());
    expect(await reserve(db as never, ask(1, 1, heavy.abs, heavy.g))).toBeNull();
  });
  it('on: late in the month the heavy user gets extra from quiet users\' forecast slack, at most half of their guarantee', async () => {
    const { heavy } = await setup();
    db.raw.exec(`INSERT INTO settings VALUES ('pool_boost', '1')`);
    await refreshForecasts(db as never, lateInMonth());
    expect(await reserve(db as never, ask(1, 5, heavy.abs, heavy.g))).not.toBeNull();
    expect(await reserve(db as never, ask(1, 5, heavy.abs, heavy.g))).toBeNull(); // 5 + 5 > 0.5 × 14.25 boost cap
  });
  it('a quiet user still gets their whole guarantee after others were boosted', async () => {
    const { heavy, quiet } = await setup();
    db.raw.exec(`INSERT INTO settings VALUES ('pool_boost', '1')`);
    await refreshForecasts(db as never, lateInMonth());
    await reserve(db as never, ask(1, 5, heavy.abs, heavy.g));
    expect(await reserve(db as never, ask(2, quiet[0].g - 1, quiet[0].abs, quiet[0].g))).not.toBeNull();
  });
});
