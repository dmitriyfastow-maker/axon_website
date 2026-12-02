// Paddle adapter (back-up merchant of record, owner master prompt 02.12.2026). Like creem.ts it moves no money: it only
// listens to Paddle's signed webhooks and records what happened through the same deps (settle / renewal / clawback), so
// the VAXO ledger, limits and the partner program do not change when the provider changes. Off until PADDLE_WEBHOOK_SECRET
// is set (and only after the owner chooses Paddle).
//
// Paddle facts used (developer.paddle.com, checked 02.12.2026):
//  - signature header `Paddle-Signature: ts=<unix>;h1=<hex>`; h1 = HMAC-SHA256(secret, `${ts}:${rawBody}`)
//  - envelope { event_id, event_type, occurred_at, data }
//  - transaction.paid = the payment is captured (our «paid» moment); transaction.completed = Paddle finished processing
//    (logged only — acting on both would count one payment twice)
//  - data.origin: 'web' | 'api' for a checkout, 'subscription_recurring' for an automatic renewal — used only as a hint:
//    the first payment is decided by OUR history of that subscription, never by `origin` alone
//  - refunds and chargebacks are adjustments: adjustment.created / adjustment.updated with action (refund, chargeback, …)
//    and status (pending_approval, approved, rejected, reversed). Commission is reversed once, when status = approved.
//  - amounts in data.details.totals are strings in minor units (grand_total, tax, fee, earnings)
import type { DB } from './partner.js';
import type { CreemDeps } from './creem.js';

export type PaddleEvent = { event_id: string; event_type: string; occurred_at?: string; data?: Record<string, any> };
const enc = new TextEncoder();

export async function paddleSignatureOk(raw: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(';').map((p) => p.split('=').map((x) => x.trim())).filter((p) => p.length === 2));
  const ts = Number(parts.ts), h1 = String(parts.h1 || '');
  if (!Number.isFinite(ts) || !h1 || Math.abs(nowSec - ts) > toleranceSec) return false; // replay protection
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${ts}:${raw}`)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (hex.length !== h1.length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ h1.charCodeAt(i);
  return diff === 0;
}

const minor = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) / 100 : 0);
export function paddleMoney(d: Record<string, any> = {}) {
  const t = d.details?.totals || d.totals || {};
  const gross = minor(t.grand_total ?? t.total), tax = minor(t.tax), fee = minor(t.fee);
  return { currency: String(d.currency_code || t.currency_code || 'USD').toUpperCase(), gross, tax, fee, net: Math.round((gross - tax - fee) * 100) / 100 };
}

async function ensure(db: DB) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS pay_events (id TEXT PRIMARY KEY, provider TEXT NOT NULL, type TEXT NOT NULL, at TEXT NOT NULL DEFAULT (datetime('now')),
    invoice_id INTEGER, lead_id INTEGER, currency TEXT, gross REAL, tax REAL, fee REAL, net REAL, ref TEXT, status TEXT NOT NULL DEFAULT 'done', note TEXT)`).run();
}
const setting = async (db: DB, k: string) => (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(k).first<{ value: string }>().catch(() => null))?.value ?? null;
const put = (db: DB, k: string, v: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v).run();

export async function handlePaddleEvent(db: DB, evt: PaddleEvent, deps: CreemDeps): Promise<{ ok: boolean; duplicate?: boolean; action: string }> {
  await ensure(db);
  if (!evt?.event_id || !evt.event_type) return { ok: false, action: 'bad_event' };
  const d = evt.data || {};
  const m = paddleMoney(d);
  const token = String(d.custom_data?.invoice_token || '');
  const subId = String(d.subscription_id || (evt.event_type.startsWith('subscription.') ? d.id : '') || '');
  const inv = token ? await db.prepare('SELECT id, lead_id FROM invoices WHERE token = ?').bind(token).first<{ id: number; lead_id: number | null }>().catch(() => null) : null;
  let leadId = inv?.lead_id ?? null;
  if (!leadId && subId) leadId = Number(await setting(db, 'paddle_sub_' + subId)) || null;
  // was this subscription already paid before? (decided before this event is recorded)
  const paidBefore = subId ? !!(await db.prepare(`SELECT 1 AS x FROM pay_events WHERE provider = 'paddle' AND type = 'transaction.paid' AND ref = ? LIMIT 1`).bind(subId).first().catch(() => null)) : false;
  const claim = await db.prepare(`INSERT OR IGNORE INTO pay_events (id, provider, type, invoice_id, lead_id, currency, gross, tax, fee, net, ref, status) VALUES (?, 'paddle', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing')`)
    .bind(evt.event_id, evt.event_type, inv?.id ?? null, leadId, m.currency, m.gross, m.tax, m.fee, m.net, subId || token || null).run() as { meta?: { changes?: number } };
  if (claim?.meta && claim.meta.changes === 0) return { ok: true, duplicate: true, action: 'duplicate' };
  let action = 'logged';
  switch (evt.event_type) {
    case 'transaction.paid': {
      const first = !paidBefore && d.origin !== 'subscription_recurring';
      if (first) {
        if (inv) { await deps.settle(inv.id); action = 'settled'; }
        else { await deps.notify(`⚠️ Paddle: первая оплата ${m.gross} ${m.currency} без нашего счёта. Проверить вручную.`); action = 'orphan'; }
        if (subId && leadId) await put(db, 'paddle_sub_' + subId, String(leadId));
      } else if (leadId) { await deps.renewal(leadId, m.gross - m.tax); action = 'renewal'; }
      else { await deps.notify(`⚠️ Paddle: продление ${m.gross} ${m.currency} по неизвестной подписке.`); action = 'orphan_renewal'; }
      break;
    }
    case 'adjustment.created': case 'adjustment.updated': {
      const kind = d.action === 'chargeback' ? 'chargeback' : d.action === 'refund' ? 'refund' : null;
      const txLead = leadId ?? (d.transaction_id ? Number(await setting(db, 'paddle_tx_' + d.transaction_id)) || null : null);
      const doneKey = `paddle_adj_done_${d.id}`;
      if (kind && d.status === 'approved' && txLead && !(await setting(db, doneKey))) {
        await put(db, doneKey, '1');            // once per adjustment, even if created and updated both say approved
        await deps.clawback(txLead, kind); action = 'clawback_' + kind;
        await deps.notify(`↩️ Paddle: ${kind === 'refund' ? 'возврат' : 'чарджбэк'} ${m.gross} ${m.currency} (лид ${txLead}).`);
      } else action = kind ? `adjustment_${d.status || 'unknown'}` : 'adjustment_other';
      break;
    }
    case 'transaction.completed':
      if (d.id && leadId) await put(db, 'paddle_tx_' + d.id, String(leadId)); // lets a later adjustment find the lead
      action = 'completed_logged';
      break;
    case 'subscription.canceled':
      action = 'subscription_end';
      break;
  }
  await db.prepare(`UPDATE pay_events SET status = 'done', note = ? WHERE id = ?`).bind(action, evt.event_id).run();
  return { ok: true, action };
}

export async function paddleWebhook(db: DB, secret: string | undefined, request: Request, deps: CreemDeps): Promise<Response> {
  const json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
  if (!secret) return json(503, { ok: false, error: 'not_configured' });
  if (request.method !== 'POST') return json(405, { ok: false });
  const raw = await request.text();
  if (!(await paddleSignatureOk(raw, request.headers.get('paddle-signature'), secret))) return json(401, { ok: false, error: 'signature' });
  let evt: PaddleEvent; try { evt = JSON.parse(raw); } catch { return json(400, { ok: false }); }
  const r = await handlePaddleEvent(db, evt, deps);
  return json(r.ok ? 200 : 400, r);
}
