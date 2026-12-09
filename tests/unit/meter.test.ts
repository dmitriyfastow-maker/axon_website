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
