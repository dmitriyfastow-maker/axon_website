// Refunds and withdrawal (owner brief 30.11.2026, part 6). One pure calculator decides how much goes back and why; the
// cabinet button records the withdrawal as evidence. The amount is NEVER "price minus our Claude/Gemini cost": the law
// (EU Directive 2011/83/EU art. 14(3)) allows only a share of the CONTRACT PRICE for the part of the service already
// provided, and only if the consumer asked to start early after being told; otherwise the refund is full. Provider fees
// the bank or Creem keeps are VAXO's cost, never taken from the customer. Where a rule is not settled, the calculator
// picks the option that is safest for the customer (full refund) and says so in `basis`.
import type { DB } from './partner.js';
import type { Notify } from './deals.js';
import { addMonths } from './billing.js';

export type ContractKind = 'subscription' | 'digital_content' | 'project';
export type RefundInput = {
  country: string | null; // buyer country (billing address first; IP alone never decides)
  kind: ContractKind;
  paid: number; // what the customer paid for this contract after discounts, WITHOUT VAT collected separately
  vat?: number; // VAT/GST collected on top (returned by whoever collected it: Creem as merchant of record)
  paidAt: string; // ISO
  now?: string; // ISO, for tests
  periodDays: number; // length of the paid period (30, 90, 180, 365)
  firstPlanPayment: boolean; // the first payment for a plan (our voluntary 14-day guarantee covers it)
  guaranteeUsedBefore: boolean; // the person already used the guarantee once
  immediateStart: boolean; // the customer expressly asked to start during the withdrawal period, after being informed
  contentAck: boolean; // for digital content: acknowledged losing the right once delivery starts
  contentDelivered: boolean;
  notProvided?: boolean; // we did not provide the service (outage, failure on our side)
};
export type RefundQuote = { refund: number; vatRefund: number; keep: number; reason: string; basis: string; commissionBase: number };

const EU_EEA_UK = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB'.split(' '));
const r2 = (x: number) => Math.round(x * 100) / 100;

export function refundQuote(i: RefundInput): RefundQuote {
  const now = Date.parse(i.now ?? new Date().toISOString());
  const days = Math.max(0, (now - Date.parse(i.paidAt)) / 864e5);
  const vat = i.vat ?? 0;
  const full = (reason: string, basis: string): RefundQuote => ({ refund: r2(i.paid), vatRefund: r2(vat), keep: 0, reason, basis, commissionBase: 0 });
  const part = (keep: number, reason: string, basis: string): RefundQuote => {
    keep = r2(Math.min(i.paid, Math.max(0, keep)));
    return { refund: r2(i.paid - keep), vatRefund: r2(vat * (1 - keep / (i.paid || 1))), keep, reason, basis, commissionBase: keep };
  };
  const none = (reason: string, basis: string): RefundQuote => ({ refund: 0, vatRefund: 0, keep: r2(i.paid), reason, basis, commissionBase: r2(i.paid) });
  const cc = (i.country || '').toUpperCase();

  if (i.notProvided) return full('not_provided', 'We did not provide the service: full refund (terms §4.2).');
  // 1. Our 14-day withdrawal for the first plan payment, in every country (terms §4.2, version 30.11.2026): the price back
  //    minus the share for the days already provided — only if the customer expressly asked to start at once (checkout
  //    box); without that request the refund is full. Never minus API costs or provider fees.
  if (i.kind === 'subscription' && i.firstPlanPayment && days <= 14) {
    if (!i.immediateStart) return full('withdrawal_no_start_request', 'Withdrawal within 14 days without an express request to start at once — full refund.');
    const share = Math.min(1, days / Math.max(1, i.periodDays));
    return part(i.paid * share, 'withdrawal_proportional', `14-day withdrawal (terms §4.2; EU art. 14(3)): the price for ${days.toFixed(1)} of ${i.periodDays} days provided is kept.`);
  }
  // 2. Statutory withdrawal, EU/EEA/UK consumers, 14 days.
  if (EU_EEA_UK.has(cc) && days <= 14) {
    if (i.kind === 'digital_content')
      return i.contentDelivered && i.immediateStart && i.contentAck
        ? none('content_delivered', 'Directive 2011/83/EU art. 16(m): delivery started with prior consent and acknowledgement — no right of withdrawal.')
        : full('withdrawal', 'Art. 9 withdrawal; the art. 16(m) conditions were not all met — full refund.');
    if (!i.immediateStart) return full('withdrawal', 'Art. 9 withdrawal without an express request to start early — the consumer owes nothing (art. 14(4)).');
    const share = Math.min(1, days / Math.max(1, i.periodDays));
    return part(i.paid * share, 'withdrawal_proportional', `Art. 14(3): proportional to the contract price for ${days.toFixed(1)} of ${i.periodDays} days provided.`);
  }
  // 3. Ukraine (Law No. 1023-XII, distance contracts, 14 days): until the exact rule for digital services is confirmed,
  //    the same proportional logic is used only with an express early-start request; otherwise full. HYPOTHESIS — see docs.
  if (cc === 'UA' && days <= 14) {
    if (!i.immediateStart) return full('withdrawal_ua', 'Ukraine, 14-day withdrawal for distance contracts (to be confirmed): no early-start request — full refund.');
    const share = Math.min(1, days / Math.max(1, i.periodDays));
    return part(i.paid * share, 'withdrawal_ua_proportional', 'Ukraine (hypothesis, safest reading): proportional to the price for the days provided.');
  }
  // 4. Elsewhere: no general cooling-off for digital subscriptions; a started period is not refunded (terms §4.2),
  //    local mandatory rights (e.g. a major failure under Australian Consumer Law) are handled as `notProvided`.
  return none('period_started', 'Terms §4.2: a period that has started is not refunded, except where the law says otherwise.');
}

/** The cabinet's "Withdraw from the contract" button: a preview (GET) and the recorded withdrawal (POST). */
export async function withdrawal(db: DB, clientId: number, country: string | null, lang: string, commit: boolean, notify?: Notify) {
  const pick = (paidCol: string) => db.prepare(`SELECT i.id, i.number, i.amount, i.currency, ${paidCol} AS at, i.lead_id, i.token,
      (SELECT COUNT(*) FROM invoices i2 JOIN leads l2 ON l2.id = i2.lead_id WHERE l2.client_id = ? AND i2.status = 'paid' AND i2.description LIKE 'Vaxo %subscription%' AND i2.id < i.id) AS before
    FROM invoices i JOIN leads l ON l.id = i.lead_id WHERE l.client_id = ? AND i.status = 'paid' AND i.description LIKE 'Vaxo %subscription%' ORDER BY i.id DESC LIMIT 1`)
    .bind(clientId, clientId).first<{ id: number; number: string; amount: number; currency: string; at: string; lead_id: number; token: string | null; before: number }>();
  // the period starts at the moment of payment (invoices.paid_at, migration 0049); older rows fall back to the invoice date
  const inv = await pick('COALESCE(i.paid_at, i.at)').catch(() => pick('i.at').catch(() => null));
  if (!inv) return { ok: false, error: 'no_contract' };
  const months = Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind('period_' + inv.lead_id).first<{ value: string }>().catch(() => null))?.value) || 1;
  const q = refundQuote({
    country, kind: 'subscription', paid: inv.amount, paidAt: inv.at.replace(' ', 'T') + 'Z',
    // terms §4.2: the period is 1/3/6/12 calendar months from the payment (the same boundaries as the AI limit and billing)
    periodDays: Math.round((addMonths(new Date(inv.at.replace(' ', 'T') + 'Z'), months).getTime() - Date.parse(inv.at.replace(' ', 'T') + 'Z')) / 864e5),
    firstPlanPayment: inv.before === 0, guaranteeUsedBefore: false, immediateStart: await startRequested(db, inv.token), contentAck: false, contentDelivered: false,
  });
  if (!commit) return { ok: true, contract: inv.number, currency: inv.currency, ...q };
  const at = new Date().toISOString();
  // Evidence: who, which contract, when, country, language, the quote. The owner makes the refund in the bank / provider.
  await db.prepare(`INSERT INTO events (kind, path, country) VALUES ('withdrawal', ?, ?)`)
    .bind(`client:${clientId}:inv:${inv.number}:${q.reason}:refund:${q.refund}:${lang}:${at}`.slice(0, 250), country).run().catch(() => {});
  await notify?.(`↩️ Отказ от договора: клиент #${clientId}, счёт ${inv.number}, ${inv.amount} ${inv.currency}. К возврату ${q.refund} (${q.reason}). Сделать возврат в банке/у провайдера и отменить комиссию партнёра.`);
  return { ok: true, contract: inv.number, currency: inv.currency, at, ...q };
}

/** The checkout records `…:start:1` in the consent event of the invoice when the customer ticked «start at once». */
export async function startRequested(db: DB, token: string | null): Promise<boolean> {
  if (!token) return false;
  const r = await db.prepare(`SELECT path FROM events WHERE kind = 'consent' AND path LIKE ? ORDER BY rowid DESC LIMIT 1`).bind(`inv:${token.slice(0, 8)}:%`).first<{ path: string }>().catch(() => null);
  return !!r?.path && r.path.includes(':start:1');
}
