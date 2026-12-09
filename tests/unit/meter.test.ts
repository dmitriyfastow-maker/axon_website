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
  it('over the day cap the call is refused before the model runs', async () => {
    const db = d1(); let ran = 0;
    const ai = meteredAI({ run: async () => { ran++; return {}; } }, db as never)!;
    db.raw.exec(`INSERT INTO settings VALUES ('ai_day_cap_wai_usd', '0.000001')`);
    await ai.run('@cf/x', { prompt: 'a'.repeat(3000) }); // first call passes (spent 0), then the day is full
    await expect(ai.run('@cf/x', { prompt: 'b' })).rejects.toThrow('day_cap');
    expect(ran).toBe(1);
  });
  it('paid-model cap reached: the free fallback models still answer', async () => {
    const db = d1(); const ai = meteredAI(fake, db as never)!;
    const { record } = await import('../../worker/gate');
    await record(db as never, { provider: 'anthropic', op: 'x', usd: 6 }); // over the $5 platform cap
    await expect(ai.run('@cf/google/gemma-4-26b-a4b-it', { prompt: 'hi' })).resolves.toBeTruthy();
  });
  it('wraps only once', () => { const db = d1(); const a = meteredAI(fake, db as never)!; expect(meteredAI(a, db as never)).toBe(a); });
  it('whisper is priced per minute of audio', () => { expect(estimateUsd('@cf/openai/whisper', { audio: new Array(240000).fill(0) }, {})).toBeCloseTo(0.0005, 5); });
});
