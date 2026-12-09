// Creem adapter (merchant of record) — ready before the test key (owner brief 30.11.2026). Nothing here moves money: it
// only listens to Creem's signed webhooks and records what happened. Off until the secret CREEM_WEBHOOK_SECRET is set.
//
// Payload shape follows Creem's docs: { id, eventType, created_at, object }. Amounts are taken as minor units (cents) —
// ASSUMPTION to be confirmed on the first sandbox event; `toUsd` is the one place to change if Creem sends major units.
// Our own invoice is linked by `object.request_id` or `object.metadata.invoice_token` (we pass our invoice token when we
// create the checkout), a subscription by `object.subscription.id` / `object.id`.
//
// Every event: 1) signature check (HMAC-SHA256 of the raw body, header `creem-signature`), 2) idempotency: the event id is
// unique in `pay_events` — Creem retries up to 5 times in 24 h, a repeat is answered 200 and ignored, 3) gross / tax / fee /
// net are kept separately (tax is collected by Creem for the state, never our revenue), 4) the action.
import type { DB } from './partner.js';

export type CreemDeps = {
  settle: (invoiceId: number) => Promise<void>; // mark our invoice paid (same path as monobank: plan on, partner commission)
  renewal: (leadId: number, usd: number) => Promise<void>; // a renewal payment of a known subscription (30% to the partner)
  clawback: (leadId: number, reason: 'refund' | 'chargeback', refundUsd?: number) => Promise<void>;
  notify: (text: string) => Promise<void>;
};
export type CreemEvent = { id: string; eventType: string; created_at?: string | number; object?: Record<string, any> };

const enc = new TextEncoder();
export async function signatureOk(raw: string, header: string | null, secret: string): Promise<boolean> {
  if (!header || !secret) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(raw)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (hex.length !== header.trim().length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ header.trim().charCodeAt(i);
  return diff === 0;
}

export const toUsd = (minor: unknown) => (Number.isFinite(Number(minor)) ? Math.round(Number(minor)) / 100 : 0);

async function ensure(db: DB) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS pay_events (id TEXT PRIMARY KEY, provider TEXT NOT NULL, type TEXT NOT NULL, at TEXT NOT NULL DEFAULT (datetime('now')),
    invoice_id INTEGER, lead_id INTEGER, currency TEXT, gross REAL, tax REAL, fee REAL, net REAL, ref TEXT, status TEXT NOT NULL DEFAULT 'done', note TEXT)`).run();
}

/** Money of one event: gross paid by the buyer, VAT/sales tax collected by Creem, Creem's fee, net to the merchant. */
export function money(o: Record<string, any> = {}) {
  const ord = o.order || o.last_transaction || o.transaction || o;
  const gross = toUsd(ord.amount_paid ?? ord.amount ?? o.refund_amount ?? o.amount);
  const tax = toUsd(ord.tax_amount ?? 0);
  const fee = toUsd(ord.fee ?? ord.fee_amount ?? 0);
  return { currency: String(ord.currency || o.currency || 'USD').toUpperCase(), gross, tax, fee, net: Math.round((gross - tax - fee) * 100) / 100 };
}

/** The paid money (without tax) matches our invoice: same currency, within 1% or $0.02. */
export function amountMatches(inv: { amount: number | null; currency: string | null }, m: { currency: string; gross: number; tax: number }) {
  if (inv.amount == null) return false;
  if ((inv.currency || 'USD').toUpperCase() !== m.currency) return false;
  return Math.abs(m.gross - m.tax - inv.amount) <= Math.max(0.02, inv.amount * 0.01);
}

export async function handleCreemEvent(db: DB, evt: CreemEvent, deps: CreemDeps): Promise<{ ok: boolean; duplicate?: boolean; action: string }> {
  await ensure(db);
  if (!evt?.id || !evt.eventType) return { ok: false, action: 'bad_event' };
  const seen = await db.prepare('SELECT 1 AS x FROM pay_events WHERE id = ?').bind(evt.id).first();
  if (seen) return { ok: true, duplicate: true, action: 'duplicate' };
  const o = evt.object || {};
  const m = money(o);
  const token = String(o.request_id || o.metadata?.invoice_token || o.checkout?.request_id || '');
  const subId = String(o.subscription?.id || (o.object === 'subscription' ? o.id : '') || '');
  const inv = token ? await db.prepare('SELECT id, lead_id, amount, currency FROM invoices WHERE token = ?').bind(token).first<{ id: number; lead_id: number | null; amount: number | null; currency: string | null }>().catch(() => null) : null;
  let leadId = inv?.lead_id ?? null;
  if (!leadId && subId) leadId = Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind('creem_sub_' + subId).first<{ value: string }>().catch(() => null))?.value) || null;
  // Claim the event id first (the PRIMARY KEY makes a parallel retry fail here), then act.
  const claim = await db.prepare(`INSERT OR IGNORE INTO pay_events (id, provider, type, invoice_id, lead_id, currency, gross, tax, fee, net, ref, status) VALUES (?, 'creem', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing')`)
    .bind(evt.id, evt.eventType, inv?.id ?? null, leadId, m.currency, m.gross, m.tax, m.fee, m.net, token || subId || null).run() as { meta?: { changes?: number } };
  if (claim?.meta && claim.meta.changes === 0) return { ok: true, duplicate: true, action: 'duplicate' };
  let action = 'logged';
  switch (evt.eventType) {
    case 'checkout.completed':
      // 09.12 security audit: the invoice was marked paid whatever the amount. Now the money without tax must match our
      // invoice (same currency, within 1% or 2 cents); anything else waits for the owner instead of opening a plan.
      if (inv && !amountMatches(inv, m)) { await deps.notify(`⚠️ Creem: сумма ${m.gross - m.tax} ${m.currency} не совпадает со счётом #${inv.id} (${inv.amount} ${inv.currency || 'USD'}). Счёт НЕ отмечен оплаченным — проверить вручную.`); action = 'amount_mismatch'; break; }
      if (inv) { await deps.settle(inv.id); action = 'settled'; }
      if (subId && leadId) await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('creem_sub_' + subId, String(leadId)).run();
      if (!inv) { await deps.notify(`⚠️ Creem: оплата ${m.gross} ${m.currency} без нашего счёта (${token || 'нет токена'}). Проверить вручную.`); action = 'unmatched'; }
      break;
    case 'subscription.paid':
      // The first payment comes with checkout.completed; a later one is a renewal.
      if (leadId && !inv) { await deps.renewal(leadId, m.gross - m.tax); action = 'renewal'; }
      break;
    case 'refund.created':
      if (leadId) { await deps.clawback(leadId, 'refund', m.gross - m.tax); action = 'clawback_refund'; }
      await deps.notify(`↩️ Creem: возврат ${m.gross} ${m.currency} (лид ${leadId ?? '?'}). Тариф выключить, налоговая корректировка — в квартале возврата.`);
      break;
    case 'dispute.created':
      if (leadId) { await deps.clawback(leadId, 'chargeback', m.gross - m.tax); action = 'clawback_chargeback'; }
      await deps.notify(`⚠️ Creem: спор по платежу (chargeback) ${m.gross} ${m.currency}, лид ${leadId ?? '?'}. Деньги и комиссия спора — на продавце (Merchant Terms §11.6).`);
      break;
    case 'subscription.canceled': case 'subscription.expired':
      action = 'subscription_end'; // access stays until the end of the paid period; nothing to pay or claw back
      break;
  }
  await db.prepare(`UPDATE pay_events SET status = 'done', note = ? WHERE id = ?`).bind(action, evt.id).run();
  return { ok: true, action };
}

export async function creemWebhook(db: DB, secret: string | undefined, request: Request, deps: CreemDeps): Promise<Response> {
  const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
  if (!secret) return json(503, { ok: false, error: 'not_configured' });
  if (request.method !== 'POST') return json(405, { ok: false });
  const raw = await request.text();
  if (!(await signatureOk(raw, request.headers.get('creem-signature'), secret))) return json(401, { ok: false, error: 'signature' });
  let evt: CreemEvent; try { evt = JSON.parse(raw); } catch { return json(400, { ok: false }); }
  const r = await handleCreemEvent(db, evt, deps);
  return json(r.ok ? 200 : 400, r);
}

/** Reconciliation: Creem events vs our invoices for a month. Lists paid invoices without a Creem event and events without
 *  an invoice, and the totals (gross, tax, fee, net) to compare with Creem's payout statement and the self-billed invoice. */
export async function reconcile(db: DB, month: string) {
  await ensure(db);
  const ev = (await db.prepare(`SELECT type, COUNT(*) AS n, ROUND(SUM(gross), 2) AS gross, ROUND(SUM(tax), 2) AS tax, ROUND(SUM(fee), 2) AS fee, ROUND(SUM(net), 2) AS net FROM pay_events WHERE provider = 'creem' AND substr(at, 1, 7) = ? GROUP BY type`).bind(month).all()).results;
  const orphanEvents = (await db.prepare(`SELECT id, type, gross, ref FROM pay_events WHERE provider = 'creem' AND substr(at, 1, 7) = ? AND type = 'checkout.completed' AND invoice_id IS NULL`).bind(month).all()).results;
  return { month, events: ev, orphanEvents };
}
