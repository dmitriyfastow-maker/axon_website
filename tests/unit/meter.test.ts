import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { estimateUsd, meteredAI } from '../../worker/meter';

function d1() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  const stmt = (sql: string, args: unknown[] = []) => ({ bind: (...a: unknown[]) => stmt(sql, a), first: async () => db.prepare(sql).get(...(args as never[])) ?? null, all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }), run: async () => db.prepare(sql).run(...(args as never[])) });
  return { raw: db, prepare: (s: string) => stmt(s) };
}
const fake = { run: async () => ({ response: 'ok answer' }) };

describe('Workers AI meter (10.12)', () => {
  it('every call is written to the ledger as platform spending', async () => {
    const db = d1(); const ai = meteredAI(fake, db as never)!;
    await ai.run('@cf/google/gemma-4-26b-a4b-it', { messages: [{ role: 'user', content: 'hi' }], max_tokens: 100 });
    const r = db.raw.prepare(`SELECT provider, payer, usd FROM ledger`).get() as { provider: string; payer: string; usd: number };
    expect(r.provider).toBe('workers_ai'); expect(r.payer).toBe('platform'); expect(r.usd).toBeGreaterThan(0);
  });
  it('Workers AI share is a limit INSIDE the platform cap: over it the call is refused before the model runs', async () => {
    const db = d1(); let ran = 0;
    const ai = meteredAI({ run: async () => { ran++; return {}; } }, db as never)!;
    db.raw.exec(`INSERT INTO settings VALUES ('ai_day_cap_wai_usd', '0.000001'), ('ai_wai_free_usd', '0')`);
    await expect(ai.run('@cf/x', { prompt: 'b' })).rejects.toThrow('day_cap');
    expect(ran).toBe(0);
  });
  it('paid cap reached: Workers AI answers only inside the free allocation, never as extra paid budget', async () => {
    const db = d1(); const ai = meteredAI(fake, db as never)!;
    const { record, daySpent } = await import('../../worker/gate');
    await record(db as never, { provider: 'anthropic', op: 'x', usd: 5 }); // the whole $5 is used by paid models
    await expect(ai.run('@cf/google/gemma-4-26b-a4b-it', { prompt: 'hi', max_tokens: 50 })).resolves.toBeTruthy(); // free quota
    expect((db.raw.prepare(`SELECT note FROM ledger WHERE provider = 'workers_ai'`).get() as { note: string }).note).toBe('free_quota');
    expect(await daySpent(db as never)).toBeCloseTo(5, 6); // the free call did not add to the paid total
    db.raw.exec(`UPDATE ledger SET usd = 0.2 WHERE provider = 'workers_ai'`); // free allocation used up
    await expect(ai.run('@cf/google/gemma-4-26b-a4b-it', { prompt: 'hi' })).rejects.toThrow('day_cap');
  });
  it('total never exceeds $5: paid $4.999 + billable Workers AI is refused when it would cross the cap', async () => {
    const db = d1(); const ai = meteredAI(fake, db as never)!;
    db.raw.exec(`INSERT INTO settings VALUES ('ai_wai_free_usd', '0')`);
    const { record, daySpent } = await import('../../worker/gate');
    await record(db as never, { provider: 'anthropic', op: 'x', usd: 4.9999 });
    await expect(ai.run('@cf/x', { prompt: 'a'.repeat(30000), max_tokens: 4000 })).rejects.toThrow('day_cap');
    expect(await daySpent(db as never)).toBeLessThanOrEqual(5);
  });
  it('40 parallel billable calls against $0.01 of room: the total stays under the cap', async () => {
    const db = d1(); const ai = meteredAI(fake, db as never)!;
    db.raw.exec(`INSERT INTO settings VALUES ('ai_wai_free_usd', '0')`);
    const { record, daySpent } = await import('../../worker/gate');
    await record(db as never, { provider: 'gemini', op: 'x', usd: 4.99 });
    const res = await Promise.allSettled(Array.from({ length: 40 }, () => ai.run('@cf/x', { prompt: 'a'.repeat(3000), max_tokens: 1024 })));
    expect(res.some((r) => r.status === 'rejected')).toBe(true);
    expect(await daySpent(db as never)).toBeLessThanOrEqual(5 + 1e-9);
  });
  it('a failed model call releases its reservation', async () => {
    const db = d1(); const ai = meteredAI({ run: async () => { throw new Error('boom'); } }, db as never)!;
    await expect(ai.run('@cf/x', { prompt: 'a' })).rejects.toThrow('boom');
    expect((db.raw.prepare(`SELECT status FROM ledger`).get() as { status: string }).status).toBe('released');
  });
  it('wraps only once', () => { const db = d1(); const a = meteredAI(fake, db as never)!; expect(meteredAI(a, db as never)).toBe(a); });
  it('whisper is priced per minute of audio', () => { expect(estimateUsd('@cf/openai/whisper', { audio: new Array(240000).fill(0) }, {})).toBeCloseTo(0.0005, 5); });
});

// 10.12 (owner check): when Cloudflare itself shows the free allocation nearly used, nothing more is free today.
describe('free quota ends → the paid cap applies', () => {
  it('a real reading of 9,000+ neurons today turns off the free tag', async () => {
    const { waiReserve } = await import('../../worker/meter');
    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(':memory:');
    const stmt = (sql: string, args: unknown[] = []): any => ({ bind: (...a: unknown[]) => stmt(sql, a), first: async () => raw.prepare(sql).get(...(args as never[])) ?? null, all: async () => ({ results: raw.prepare(sql).all(...(args as never[])) }), run: async () => raw.prepare(sql).run(...(args as never[])) });
    const db: any = { prepare: (q: string) => stmt(q) };
    raw.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE ai_recon (provider TEXT, day TEXT, metric TEXT, value REAL, source TEXT, PRIMARY KEY (provider, day, metric))`);
    const h1 = await waiReserve(db, 0.001, 'test');
    expect((raw.prepare('SELECT note FROM ledger WHERE id = ?').get(h1!.id) as any).note).toBe('free_quota');
    raw.prepare(`INSERT INTO ai_recon VALUES ('workers_ai', date('now'), 'neurons', 9500, 'cf-graphql')`).run();
    const h2 = await waiReserve(db, 0.001, 'test');
    expect((raw.prepare('SELECT note FROM ledger WHERE id = ?').get(h2!.id) as any).note).toBeNull(); // counts under $5 now
    raw.exec(`INSERT OR REPLACE INTO settings VALUES ('ai_day_cap_usd', '0.0015')`);
    expect(await waiReserve(db, 0.001, 'test')).toBeNull(); // and is refused once the paid cap is full
  });
});

// 10.12: owner-side calls (HQ assistant and key checks, monitor probe, voice, live voice, video test) reserve first.
describe('dayHold: platform calls under the same $5', () => {
  it('40 parallel holds never pass the cap, and Workers AI paid calls share it', async () => {
    const { dayHold } = await import('../../worker/gate');
    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(':memory:');
    const stmt = (sql: string, args: unknown[] = []): any => ({ bind: (...a: unknown[]) => stmt(sql, a), first: async () => raw.prepare(sql).get(...(args as never[])) ?? null, all: async () => ({ results: raw.prepare(sql).all(...(args as never[])) }), run: async () => raw.prepare(sql).run(...(args as never[])) });
    const db: any = { prepare: (q: string) => stmt(q) };
    raw.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); INSERT INTO settings VALUES ('ai_day_cap_usd', '5')`);
    const got = (await Promise.all(Array.from({ length: 40 }, () => dayHold(db, 'anthropic', 'admin claude-sonnet-5-5', 0.25)))).filter(Boolean);
    expect(got.length).toBe(20); // 20 × $0.25 = $5
    const sum = (raw.prepare(`SELECT SUM(est) AS s FROM ledger WHERE status = 'held'`).get() as any).s;
    expect(sum).toBeLessThanOrEqual(5);
    expect(await dayHold(db, 'gemini', 'tts hold', 0.0001)).toBeNull();
  });
});
