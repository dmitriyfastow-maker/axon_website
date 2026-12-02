// Paddle back-up adapter against real SQLite, with mock events (no Paddle account yet).
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { handlePaddleEvent, paddleMoney, paddleSignatureOk } from '../../worker/paddle';

function d1() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE invoices (id INTEGER PRIMARY KEY, token TEXT, lead_id INTEGER);
    INSERT INTO invoices VALUES (1, 'tok1', 50);`);
  const stmt = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => stmt(sql, x), first: async () => raw.prepare(sql).get(...(a as never[])) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...(a as never[])) }), run: async () => { const r = raw.prepare(sql).run(...(a as never[])); return { meta: { changes: Number(r.changes) } }; } });
  return { raw, prepare: (s: string) => stmt(s) } as any;
}
const deps = () => { const log: string[] = []; return { log, d: { settle: async (id: number) => { log.push('settle:' + id); }, renewal: async (l: number, usd: number) => { log.push(`renewal:${l}:${usd}`); }, clawback: async (l: number, r: string) => { log.push(`clawback:${l}:${r}`); }, notify: async () => {} } }; };
const tx = (id: string, extra: Record<string, any>) => ({ event_id: id, event_type: 'transaction.paid', data: { id: 'txn_' + id, subscription_id: 'sub_1', currency_code: 'USD', details: { totals: { grand_total: '4719', tax: '819', fee: '245' } }, ...extra } });

describe('Paddle adapter', () => {
  it('signature: valid, wrong secret, and too old (replay)', async () => {
    const raw = '{"a":1}', ts = 1_800_000_000;
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('sec'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const h1 = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}:${raw}`)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(await paddleSignatureOk(raw, `ts=${ts};h1=${h1}`, 'sec', ts + 10)).toBe(true);
    expect(await paddleSignatureOk(raw, `ts=${ts};h1=${h1}`, 'other', ts + 10)).toBe(false);
    expect(await paddleSignatureOk(raw, `ts=${ts};h1=${h1}`, 'sec', ts + 3600)).toBe(false);
  });
  it('money: minor units, VAT kept apart from revenue', () => expect(paddleMoney(tx('x', {}).data)).toEqual({ currency: 'USD', gross: 47.19, tax: 8.19, fee: 2.45, net: 36.55 }));
  it('first payment settles our invoice; the next one of the same subscription is a renewal — even without `origin`', async () => {
    const db = d1(); const { log, d } = deps();
    expect((await handlePaddleEvent(db, tx('e1', { custom_data: { invoice_token: 'tok1' }, origin: 'web' }), d)).action).toBe('settled');
    expect((await handlePaddleEvent(db, tx('e2', {}), d)).action).toBe('renewal');
    expect(log).toEqual(['settle:1', 'renewal:50:39']);
  });
  it('a repeated webhook does nothing', async () => {
    const db = d1(); const { log, d } = deps();
    await handlePaddleEvent(db, tx('e1', { custom_data: { invoice_token: 'tok1' } }), d);
    expect((await handlePaddleEvent(db, tx('e1', { custom_data: { invoice_token: 'tok1' } }), d)).duplicate).toBe(true);
    expect(log).toEqual(['settle:1']);
  });
  it('transaction.completed is logged only (no double count)', async () => {
    const db = d1(); const { log, d } = deps();
    expect((await handlePaddleEvent(db, { event_id: 'c1', event_type: 'transaction.completed', data: { id: 'txn_1', custom_data: { invoice_token: 'tok1' } } }, d)).action).toBe('completed_logged');
    expect(log).toEqual([]);
  });
  it('refund: pending does nothing; approved reverses the commission once', async () => {
    const db = d1(); const { log, d } = deps();
    await handlePaddleEvent(db, tx('e1', { custom_data: { invoice_token: 'tok1' } }), d);
    const adj = (id: string, type: string, status: string) => ({ event_id: id, event_type: type, data: { id: 'adj_1', action: 'refund', status, subscription_id: 'sub_1', currency_code: 'USD', totals: { total: '4719' } } });
    expect((await handlePaddleEvent(db, adj('a1', 'adjustment.created', 'pending_approval'), d)).action).toBe('adjustment_pending_approval');
    expect((await handlePaddleEvent(db, adj('a2', 'adjustment.updated', 'approved'), d)).action).toBe('clawback_refund');
    expect((await handlePaddleEvent(db, adj('a3', 'adjustment.updated', 'approved'), d)).action).toBe('adjustment_approved');
    expect(log.filter((x) => x.startsWith('clawback'))).toEqual(['clawback:50:refund']);
  });
});
