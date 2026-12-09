import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { creemWebhook, handleCreemEvent, money, reconcile, signatureOk, type CreemDeps } from '../../worker/creem';

function mk() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE invoices (id INTEGER PRIMARY KEY, token TEXT, lead_id INTEGER, amount REAL, currency TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO invoices VALUES (1, 'tok-abc', 10, 299, 'USD');`);
  const stmt = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => stmt(sql, x), first: async () => raw.prepare(sql).get(...(a as never[])) ?? null, all: async () => ({ results: raw.prepare(sql).all(...(a as never[])) }), run: async () => { const r = raw.prepare(sql).run(...(a as never[])); return { meta: { changes: Number(r.changes) } }; } });
  const calls: string[] = [];
  const deps: CreemDeps = { settle: async (id) => { calls.push('settle:' + id); }, renewal: async (l, u) => { calls.push(`renewal:${l}:${u}`); }, clawback: async (l, r) => { calls.push(`clawback:${l}:${r}`); }, notify: async () => {} };
  return { raw, db: { prepare: (s: string) => stmt(s) } as never, calls, deps };
}
const hmac = async (body: string, secret: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, '0')).join('');
};
// Fixtures shaped like Creem's docs (amounts in cents — to confirm on the first sandbox event).
const checkout = { id: 'evt_1', eventType: 'checkout.completed', object: { object: 'checkout', request_id: 'tok-abc', subscription: { id: 'sub_9' }, order: { amount: 36179, tax_amount: 6279, fee: 1451, currency: 'usd' } } };
const renewal = { id: 'evt_2', eventType: 'subscription.paid', object: { object: 'subscription', id: 'sub_9', last_transaction: { amount: 36179, tax_amount: 6279, fee: 1451, currency: 'usd' } } };
const refund = { id: 'evt_3', eventType: 'refund.created', object: { object: 'refund', refund_amount: 36179, subscription: { id: 'sub_9' }, currency: 'usd' } };
const dispute = { id: 'evt_4', eventType: 'dispute.created', object: { object: 'dispute', amount: 36179, subscription: { id: 'sub_9' }, currency: 'usd' } };

describe('Creem adapter (sandbox-ready, no real money)', () => {
  it('keeps gross, VAT, fee and net apart: VAT is never our revenue', () => {
    expect(money(checkout.object)).toEqual({ currency: 'USD', gross: 361.79, tax: 62.79, fee: 14.51, net: 284.49 });
  });
  it('checks the signature; a wrong one is refused', async () => {
    const body = JSON.stringify(checkout);
    expect(await signatureOk(body, await hmac(body, 's3cret'), 's3cret')).toBe(true);
    expect(await signatureOk(body, await hmac(body, 'other'), 's3cret')).toBe(false);
    const { db, deps } = mk();
    const r = await creemWebhook(db, 's3cret', new Request('https://x/api/creem/webhook', { method: 'POST', body, headers: { 'creem-signature': 'bad' } }), deps);
    expect(r.status).toBe(401);
    expect((await creemWebhook(db, undefined, new Request('https://x', { method: 'POST', body }), deps)).status).toBe(503);
  });
  it('first payment settles our invoice once; a retried event does nothing', async () => {
    const { db, calls, deps } = mk();
    expect((await handleCreemEvent(db, checkout, deps)).action).toBe('settled');
    expect((await handleCreemEvent(db, checkout, deps)).duplicate).toBe(true);
    expect(calls).toEqual(['settle:1']);
  });
  it('renewal goes to the same lead (30%), refund and dispute claw the commission back', async () => {
    const { db, calls, deps } = mk();
    await handleCreemEvent(db, checkout, deps);
    await handleCreemEvent(db, renewal, deps);
    await handleCreemEvent(db, refund, deps);
    await handleCreemEvent(db, dispute, deps);
    expect(calls).toEqual(['settle:1', 'renewal:10:299', 'clawback:10:refund', 'clawback:10:chargeback']);
  });
  it('reconciliation shows totals per event type and payments without our invoice', async () => {
    const { db, deps } = mk();
    await handleCreemEvent(db, checkout, deps);
    await handleCreemEvent(db, { id: 'evt_x', eventType: 'checkout.completed', object: { request_id: 'unknown', order: { amount: 800 } } }, deps);
    const r = await reconcile(db, new Date().toISOString().slice(0, 7));
    expect(r.orphanEvents).toHaveLength(1);
    expect((r.events as any[]).find((e) => e.type === 'checkout.completed').n).toBe(2);
  });
});

import { amountMatches } from '../../worker/creem';
describe('09.12 security audit: Creem amount check', () => {
  it('settles only the invoiced amount and currency', () => {
    expect(amountMatches({ amount: 299, currency: 'USD' }, { currency: 'USD', gross: 361.79, tax: 62.79 })).toBe(true);
    expect(amountMatches({ amount: 299, currency: 'USD' }, { currency: 'USD', gross: 1, tax: 0 })).toBe(false);
    expect(amountMatches({ amount: 299, currency: 'USD' }, { currency: 'EUR', gross: 299, tax: 0 })).toBe(false);
    expect(amountMatches({ amount: null, currency: 'USD' }, { currency: 'USD', gross: 299, tax: 0 })).toBe(false);
  });
});
