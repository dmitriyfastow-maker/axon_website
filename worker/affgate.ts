// Partner filter BEFORE the commission exists (Решение 74, вариант А, Дмитрий 06.12).
// With Creem's built-in affiliate program Creem pays the partner itself, the hold is fixed (7–12 days) and a refund
// does NOT take the commission back. So the only safe place to stop abuse is before the sale: our server decides
// whether the partner's Creem affiliate_code goes into the checkout at all. No code → no commission, nothing to claw back.
import type { DB } from './partner.js';
import { leadWho, addContact, sameOwner, type Who } from './referrals.js';

// Throwaway mailboxes: a buyer with one of these never carries a partner code.
export const DISPOSABLE = new Set(['mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'sharklasers.com', '10minutemail.com', 'temp-mail.org',
  'tempmail.com', 'tempmail.net', 'yopmail.com', 'yopmail.net', 'trashmail.com', 'getnada.com', 'dispostable.com', 'maildrop.cc', 'throwawaymail.com',
  'fakeinbox.com', 'mintemail.com', 'mohmal.com', 'emailondeck.com', 'tempail.com', 'spamgourmet.com', 'mailnesia.com', 'burnermail.io', 'tempr.email']);

export const GATE = {
  ipBurst: 3,          // ≥ this many leads of one partner from one IP within 7 days → no code (one person buying under several emails)
  maxReversed: 0.3,    // partner's share of reversed (refunded / charged back) commissions, once they have ≥ minSales
  minSales: 4,
  maxChargebacks: 2,   // chargebacks on the partner's clients → blocked
  strikes: 2,          // owner's strikes on the partner (fraud, brand bidding, spam, coupon sites) → blocked
  offsetRate: 0.5,     // a sale sent without the code while the partner owes us counts this share of it against the debt
};

export type GateInput = {
  referral: { kind: string; status: string } | null;  // first attribution of this buyer
  partner: { id: number; strikes: number; closer?: string | null } | null;
  sameOwner: string | null;      // partner and buyer are the same person / company
  disposable: boolean;
  ipLeads: number;               // this partner's leads from the buyer's IP in 7 days (this one included)
  sales: number; reversed: number; chargebacks: number;
  code: string | null;           // partner's Creem referral_code (creem_affiliates)
  debt?: number;                 // USD Creem paid on sales that were later refunded / charged back, not yet offset
};
export type GateResult = { code: string | null; reason: string };

/** Pure decision — unit-tested. */
export function affiliateDecision(x: GateInput): GateResult {
  if (!x.referral || x.referral.kind !== 'partner') return { code: null, reason: 'no partner link' };
  if (x.referral.status !== 'attributed') return { code: null, reason: `attribution ${x.referral.status}` };
  if (!x.partner) return { code: null, reason: 'partner not found' };
  if ((x.partner.strikes || 0) >= GATE.strikes) return { code: null, reason: 'partner blocked (strikes)' };
  if (x.chargebacks >= GATE.maxChargebacks) return { code: null, reason: `partner blocked (${x.chargebacks} chargebacks)` };
  if (x.sameOwner) return { code: null, reason: `self-referral: ${x.sameOwner}` };
  if (x.disposable) return { code: null, reason: 'disposable e-mail' };
  if (x.ipLeads >= GATE.ipBurst) return { code: null, reason: `${x.ipLeads} leads of this partner from one IP in 7 days` };
  if (x.sales >= GATE.minSales && x.reversed / x.sales > GATE.maxReversed) return { code: null, reason: `partner refund rate ${Math.round((100 * x.reversed) / x.sales)}%` };
  // Dmitry 08.12: a refund after Creem's hold must still fall on the partner. Creem cannot take a commission back, so
  // the partner's next sales go without the code until what they would have earned covers the debt — automatically.
  if ((x.debt || 0) > 0.005) return { code: null, reason: `debt offset: partner owes $${(x.debt || 0).toFixed(2)} for refunded sales` };
  if (!x.code) return { code: null, reason: 'partner has no Creem affiliate account (must join with the same e-mail)' };
  return { code: x.code, reason: 'ok' };
}

const domainOf = (e: string) => (e.split('@')[1] || '').toLowerCase();

/** The affiliate_code to pass into a Creem checkout for this lead, or null with the reason (logged on the lead). */
/** USD a partner still owes: Creem commissions kept on refunded / disputed sales minus sales already withheld to offset them. */
export async function partnerDebt(db: DB, partnerId: number): Promise<number> {
  await db.prepare(`CREATE TABLE IF NOT EXISTS creem_offsets (lead_id INTEGER PRIMARY KEY, partner_id INTEGER NOT NULL, amount_usd REAL NOT NULL, at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
  const owed = await db.prepare(`SELECT COALESCE(SUM(c.amount_usd), 0) AS s FROM creem_commissions c JOIN pay_events e ON e.provider = 'creem' AND e.type IN ('refund.created', 'dispute.created') AND e.ref = c.sale
    WHERE c.partner_id = ? AND c.status IN ('pending', 'approved', 'paid') AND COALESCE(c.mode, 'prod') != 'test'`).bind(partnerId).first<{ s: number }>().catch(() => null);
  // Only offsets of sales that were really paid (lead won) count.
  const off = await db.prepare(`SELECT COALESCE(SUM(o.amount_usd), 0) AS s FROM creem_offsets o JOIN leads d ON d.id = o.lead_id AND d.status = 'won' WHERE o.partner_id = ?`).bind(partnerId).first<{ s: number }>().catch(() => null);
  return Math.max(0, Math.round(((owed?.s ?? 0) - (off?.s ?? 0)) * 100) / 100);
}

export async function affiliateCodeFor(db: DB, leadId: number, buyerEmail?: string | null, amountUsd?: number): Promise<GateResult> {
  try {
    const ref = await db.prepare(`SELECT kind, status, referrer_partner_id, ip_hash FROM referrals WHERE lead_id = ? ORDER BY id LIMIT 1`).bind(leadId)
      .first<{ kind: string; status: string; referrer_partner_id: number | null; ip_hash: string | null }>();
    if (!ref || ref.kind !== 'partner' || !ref.referrer_partner_id) return { code: null, reason: 'no partner link' };
    const pid = ref.referrer_partner_id;
    const partner = await db.prepare('SELECT id, email, strikes, closer FROM partners WHERE id = ?').bind(pid).first<{ id: number; email: string; strikes: number; closer: string | null }>();
    const buyer = await leadWho(db, leadId);
    if (buyerEmail) addContact(buyer, buyerEmail);
    const pw: Who = { emails: [], phones: [], sites: [] };
    if (partner) addContact(pw, partner.email);
    const ipLeads = ref.ip_hash ? ((await db.prepare(`SELECT COUNT(*) AS n FROM referrals WHERE ip_hash = ? AND referrer_partner_id = ? AND at > datetime('now', '-7 day')`).bind(ref.ip_hash, pid).first<{ n: number }>())?.n ?? 0) : 0;
    const st = await db.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS rev FROM payouts WHERE partner_id = ? AND amount_usd > 0`).bind(pid).first<{ n: number; rev: number | null }>();
    const cb = await db.prepare(`SELECT COUNT(*) AS n FROM pay_events e JOIN referrals r ON r.lead_id = e.lead_id WHERE r.referrer_partner_id = ? AND e.type LIKE 'dispute%'`).bind(pid).first<{ n: number }>().catch(() => null);
    const aff = await db.prepare(`SELECT referral_code FROM creem_affiliates WHERE partner_id = ? AND (status IS NULL OR lower(status) = 'active') LIMIT 1`).bind(pid).first<{ referral_code: string }>().catch(() => null);
    const res = affiliateDecision({
      referral: ref, partner: partner ? { id: partner.id, strikes: partner.strikes || 0, closer: partner.closer } : null,
      sameOwner: sameOwner(buyer, pw), disposable: buyer.emails.some((e) => DISPOSABLE.has(domainOf(e))),
      ipLeads, sales: st?.n ?? 0, reversed: st?.rev ?? 0, chargebacks: cb?.n ?? 0, code: aff?.referral_code ?? null,
      debt: await partnerDebt(db, pid).catch(() => 0),
    });
    // The withheld sale pays the debt off by what the partner would have earned on it (counted once the sale is paid).
    if (res.reason.startsWith('debt offset') && amountUsd && amountUsd > 0)
      await db.prepare(`INSERT INTO creem_offsets (lead_id, partner_id, amount_usd) VALUES (?, ?, ?) ON CONFLICT (lead_id) DO UPDATE SET amount_usd = excluded.amount_usd`)
        .bind(leadId, pid, Math.round(amountUsd * GATE.offsetRate * 100) / 100).run().catch(() => {});
    if (!res.code && res.reason !== 'no partner link')
      await db.prepare(`INSERT INTO lead_events (lead_id, actor, kind, text) VALUES (?, 'system', 'note', ?)`).bind(leadId, `Partner code not passed to Creem: ${res.reason}`).run().catch(() => {});
    return res;
  } catch (e) {
    console.error('[affgate]', e);
    return { code: null, reason: 'check failed — no code (safe default)' };
  }
}
