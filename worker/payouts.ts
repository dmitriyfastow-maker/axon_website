// Commission ledger. A won lead with a value creates payouts automatically:
// the manager who closed it (warm-lead rate) and the partner whose link brought the client (own-client rate).
// The same person who brought AND closed the client gets the full-cycle rate (the most work, the most money).
// Every partner gets the same rates (31.10.2026): the old content plans are no longer applied.
// Single tier: only the partner whose link the client signed up and bought by earns. No sponsor or viral share.
import type { DB } from './partner.js';
import { NET_SHARE, RATES } from '../src/data/partners.js';
import { firstReferral } from './referrals.js';

/** Commissions are counted from the net payment: minus the 5% single tax and the card fee (industry standard, Decision 52). */
export const NET = NET_SHARE;

/** Test and internal data never create partner obligations (owner, 30.11.2026): a lead marked as test, a buyer or a partner
 *  on the team's own domain, or an owner-controlled account. */
export async function isTestSale(db: DB, leadId: number): Promise<boolean> {
  const r = await db.prepare(`SELECT d.page, lower(d.contact) AS c, lower(rp.email) AS pe, d.client_id AS cid, rp.id AS pid FROM leads d LEFT JOIN links k ON k.slug = d.ref
    LEFT JOIN partners rp ON rp.id = k.partner_id WHERE d.id = ?`).bind(leadId).first<{ page: string | null; c: string | null; pe: string | null; cid: number | null; pid: number | null }>().catch(() => null);
  if (!r) return false;
  const internal = (e: string | null) => !!e && (/@vaxogroup\.com$/.test(e) || /^test/.test(e));
  // Owner-controlled accounts (settings internal_client_ids / internal_partner_ids, owner confirmed 30.11.2026): their
  // purchases are real money for the tax register but never create partner obligations or count as customers.
  const ids = async (k: string) => ((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(k).first<{ value: string }>().catch(() => null))?.value || '').split(',').map(Number).filter(Boolean);
  const own = (r.cid != null && (await ids('internal_client_ids')).includes(r.cid)) || (r.pid != null && (await ids('internal_partner_ids')).includes(r.pid));
  return r.page === 'test' || internal(r.c) || internal(r.pe) || own;
}

/** Creem paid this partner for this lead (the code went into the checkout): our ledger rows only mirror it. */
async function creemPays(db: DB, leadId: number): Promise<number | null> {
  const r = await db.prepare(`SELECT partner_id FROM creem_codes WHERE lead_id = ? AND code IS NOT NULL`).bind(leadId).first<{ partner_id: number }>().catch(() => null);
  return r?.partner_id ?? null;
}
async function markCreem(db: DB, leadId: number) {
  const pid = await creemPays(db, leadId);
  if (pid) { await db.prepare(`UPDATE payouts SET status = 'creem' WHERE lead_id = ? AND partner_id = ? AND status = 'due' AND amount_usd > 0`).bind(leadId, pid).run().catch(() => {}); return; }
  // The checkout went without the partner's code (affgate.ts) — the ledger says why, so nobody pays it by hand:
  // a debt → this commission covers the debt ('offset'); a blocked purchase or a paused partner → not earned ('cancelled').
  const c = await db.prepare(`SELECT partner_id, reason FROM creem_codes WHERE lead_id = ? AND code IS NULL`).bind(leadId).first<{ partner_id: number; reason: string | null }>().catch(() => null);
  if (!c?.partner_id || !c.reason) return;
  const st = c.reason.startsWith('debt') ? 'offset' : /^(self-referral|disposable|paused|partner blocked|partner refund rate|\d+ leads of this partner)/.test(c.reason) ? 'cancelled' : null;
  if (st) await db.prepare(`UPDATE payouts SET status = ? WHERE lead_id = ? AND partner_id = ? AND status = 'due' AND amount_usd > 0`).bind(st, leadId, c.partner_id).run().catch(() => {});
}

export async function createPayouts(db: DB, leadId: number) {
  const l = await db
    .prepare(
      `SELECT d.value_usd, d.closer_id, r.partner_id AS referrer_id, rp.plan AS referrer_plan,
              (lower(trim(d.contact)) = lower(trim(rp.email))
               OR EXISTS (SELECT 1 FROM clients c WHERE c.id = d.client_id AND lower(trim(c.email)) = lower(trim(rp.email)))) AS self_ref,
              (SELECT value FROM settings WHERE key = 'period_' || d.id) AS period
       FROM leads d LEFT JOIN links r ON r.slug = d.ref LEFT JOIN partners rp ON rp.id = r.partner_id
       WHERE d.id = ? AND d.status = 'won' AND d.value_usd > 0`,
    )
    .bind(leadId)
    .first<{ value_usd: number; closer_id: number | null; referrer_id: number | null; referrer_plan: string | null; self_ref: number | null; period: string | null }>();
  if (!l) return;
  if (await isTestSale(db, leadId)) return;
  // Lifetime attribution by e-mail (migration 0035): a buyer who already paid before is a renewal (30%), not a new sale.
  try {
    const br = await db.prepare(`SELECT b.first_lead FROM buyer_ref b JOIN leads d ON lower(trim(d.contact)) = b.email WHERE d.id = ?`).bind(leadId).first<{ first_lead: number | null }>();
    if (br?.first_lead && br.first_lead !== leadId) {
      // Dmitry 17.11: a first payment that was refunded does not count. The next real payment becomes the first one
      // (the first-payment rate), and the buyer stays with the partner who brought them, even without the link now.
      const live = await db.prepare(`SELECT 1 AS x FROM payouts WHERE lead_id = ? AND status != 'cancelled' LIMIT 1`).bind(br.first_lead).first().catch(() => null);
      if (live) { await addRenewal(db, br.first_lead, l.value_usd); return; }
      const was = await db.prepare('SELECT r.partner_id AS pid FROM leads d JOIN links r ON r.slug = d.ref WHERE d.id = ?').bind(br.first_lead).first<{ pid: number }>().catch(() => null);
      if (was?.pid && !l.referrer_id) l.referrer_id = was.pid;
      await db.prepare('UPDATE buyer_ref SET first_lead = ? WHERE first_lead = ?').bind(leadId, br.first_lead).run().catch(() => {});
    }
    if (br && !br.first_lead && l.referrer_id) await db.prepare(`UPDATE buyer_ref SET first_lead = ? WHERE email = (SELECT lower(trim(contact)) FROM leads WHERE id = ?) AND first_lead IS NULL`).bind(leadId, leadId).run();
  } catch { /* migration not applied yet */ }
  // Buying through your own link earns nothing (partner terms).
  if (l.self_ref) { if (l.closer_id === l.referrer_id) l.closer_id = null; l.referrer_id = null; }
  // First link wins: if this person first came by a client's invite link, no partner commission (the client gets a free month instead).
  let viral: number | null = null;
  if (l.referrer_id) { const f = await firstReferral(db, leadId); if (f && f.kind === 'client') l.referrer_id = null; }
  if (!l.referrer_id) viral = await viralPartner(db, leadId);
  const rows: [number, string, number][] = [];
  if (l.referrer_id && l.referrer_id === l.closer_id) rows.push([l.referrer_id, 'referral', RATES.fullCycle]);
  else if (l.referrer_id) rows.push([l.referrer_id, 'referral', RATES.agencyOwn]);
  // Dmitry 29.11: the commission goes to the partner whose link the person signed up and bought by — and that's all. A
  // manager share exists only for Vaxo's own lead (nobody's link), so one sale never pays two partners.
  if (l.closer_id && !l.referrer_id && !viral) rows.push([l.closer_id, 'manager', RATES.agencyGiven]);
  // Dmitry 17.11 (final): whatever the plan or period, the partner gets the full rate of the first payment (50%) in one
  // payout as soon as the 14-day refund window has passed. No splitting, no lower rate for prepaid periods.
  const months = 1; // 15.11 (Dmitry): the whole commission becomes payable after the 14-day refund window, even for a year
  const net = Math.round(l.value_usd * NET * 100) / 100;
  for (const [pid, kind, rate] of rows) {
    const total = Math.round(net * rate) / 100;
    for (let k = 0; k < months; k++) {
      const part = k === months - 1 ? Math.round((total - Math.round((total / months) * 100) / 100 * (months - 1)) * 100) / 100 : Math.round((total / months) * 100) / 100;
      // One row per lead and kind (and month part); a corrected deal value updates an unpaid row.
      await db
        .prepare(
          `INSERT INTO payouts (partner_id, lead_id, kind, rate, base_usd, amount_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now', ?))
           ON CONFLICT (lead_id, kind) DO UPDATE SET partner_id = excluded.partner_id, base_usd = excluded.base_usd, amount_usd = excluded.amount_usd
           WHERE payouts.status = 'due'`,
        )
        .bind(pid, leadId, months > 1 ? `${kind}:${k + 1}/${months}` : kind, rate, net, part, `+${k} months`)
        .run();
    }
  }
  await markCreem(db, leadId);
}

export async function partnerPayouts(db: DB, partnerId: number) {
  const { results } = await db
    .prepare(`SELECT p.id, p.lead_id, p.kind, p.rate, p.base_usd, p.amount_usd, p.status, p.created_at, p.paid_at, d.name AS client
              FROM payouts p JOIN leads d ON d.id = p.lead_id WHERE p.partner_id = ? AND p.status NOT IN ('cancelled', 'creem_lost', 'offset') ORDER BY p.id DESC`)
    .bind(partnerId)
    .all();
  return results;
}

export async function allPayouts(db: DB) {
  const q = (cols: string) => db
    .prepare(`SELECT p.*, d.name AS client, pr.name AS partner, pr.email AS partner_email${cols}
              FROM payouts p JOIN leads d ON d.id = p.lead_id JOIN partners pr ON pr.id = p.partner_id ORDER BY p.status = 'paid', p.id DESC LIMIT 1000`)
    .all();
  // Before migration 0032 reaches the live DB the payout-profile columns do not exist yet.
  const { results } = await q(', pr.payout_profile, pr.payout_filled_at').catch(() => q(''));
  return results;
}

/** Statutory withdrawal periods for distance contracts where they are longer than nothing (EU/EEA/UK 14 days; Brazil 7).
 *  Our own refund window (RATES.holdDays, 14 days) is a promise to everyone, so the hold is never shorter than it. */
export const STATUTORY_DAYS: Record<string, number> = { BR: 7 };
for (const c of 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB'.split(' ')) STATUTORY_DAYS[c] = 14;
export const holdDaysFor = (country?: string | null) => Math.max(RATES.holdDays, STATUTORY_DAYS[(country || '').toUpperCase()] ?? 0);
/** Card networks accept chargebacks for about 120 days; after that a commission is final (no endless holds). */
export const CLAWBACK_DAYS = 120;
/** A late refund or a chargeback (partner terms, «When you get paid»): unpaid commission of the sale is cancelled; a commission
 *  already paid is not taken back by force — a negative line is offset against the partner's future payouts. Only within
 *  CLAWBACK_DAYS of the payment. Idempotent: the same sale is never clawed back twice. */
export async function clawback(db: DB, leadId: number, reason: 'refund' | 'chargeback' | 'fraud', refundUsd?: number): Promise<{ cancelled: number; offset: number }> {
  // Dmitry 08.12: exactly what is owed. Only the payment that was refunded (the newest one of this lead) is touched,
  // and a partial refund takes back the same share of its commission, not all of it.
  const rows = (await db.prepare(`SELECT id, partner_id, kind, rate, base_usd, amount_usd, status FROM payouts p WHERE lead_id = ? AND amount_usd > 0
      AND status IN ('due', 'paid', 'creem') AND kind NOT LIKE 'clawback:%' AND created_at > datetime('now', ?)
      AND created_at = (SELECT MAX(created_at) FROM payouts q WHERE q.lead_id = p.lead_id AND q.amount_usd > 0 AND q.status IN ('due', 'paid', 'creem') AND q.kind NOT LIKE 'clawback:%')
      AND NOT EXISTS (SELECT 1 FROM payouts x WHERE x.lead_id = p.lead_id AND x.kind = 'clawback:' || p.id)`).bind(leadId, `-${CLAWBACK_DAYS} days`)
    .all<{ id: number; partner_id: number; kind: string; rate: number; base_usd: number; amount_usd: number; status: string }>().catch(() => ({ results: [] as never[] }))).results || [];
  let cancelled = 0, offset = 0;
  for (const p of rows) {
    const share = refundUsd && refundUsd > 0 && p.base_usd > 0 ? Math.min(1, (refundUsd * NET) / p.base_usd) : 1;
    const back = Math.round(p.amount_usd * share * 100) / 100;
    if (!(back > 0)) continue;
    if (p.status === 'due') {
      // Not paid yet: simply lower (or cancel) the row.
      if (back >= p.amount_usd) await db.prepare(`UPDATE payouts SET status = 'cancelled' WHERE id = ?`).bind(p.id).run();
      else await db.prepare(`UPDATE payouts SET amount_usd = ? WHERE id = ?`).bind(Math.round((p.amount_usd - back) * 100) / 100, p.id).run();
      cancelled++;
    } else if (p.status === 'creem') {
      // Решение 79: Creem paid it and never takes it back — nothing is charged to the partner. The loss is only recorded
      // (status creem_lost, never paid or netted) so the filter in affgate.ts can pause a partner who repeats it.
      await db.prepare(`INSERT INTO payouts (partner_id, lead_id, kind, rate, base_usd, amount_usd, status) VALUES (?, ?, ?, ?, ?, ?, 'creem_lost')`)
        .bind(p.partner_id, leadId, 'clawback:' + p.id, p.rate, -Math.round(p.base_usd * share * 100) / 100, -back).run();
      offset++;
    } else {
      // Paid by VAXO itself before Creem (legacy rows): a negative line, netted only against this partner's own future commissions.
      await db.prepare(`INSERT INTO payouts (partner_id, lead_id, kind, rate, base_usd, amount_usd, status) VALUES (?, ?, ?, ?, ?, ?, 'due')`)
        .bind(p.partner_id, leadId, 'clawback:' + p.id, p.rate, -Math.round(p.base_usd * share * 100) / 100, -back).run();
      offset++;
    }
  }
  if (rows.length) await db.prepare(`INSERT INTO events (kind, path) VALUES ('clawback', ?)`).bind(`${reason}:${leadId}:${rows.map((p) => p.id).join(',')}`).run().catch(() => {});
  return { cancelled, offset };
}

export async function setPayout(db: DB, id: number, status: string) {
  if (!['due', 'paid', 'cancelled'].includes(status)) return false;
  // No payout is sent before the partner fills in the payout details (country, status, residency, 18+, terms).
  if (status === 'paid') {
    const ok = await db.prepare('SELECT pr.payout_filled_at AS f FROM payouts p JOIN partners pr ON pr.id = p.partner_id WHERE p.id = ?').bind(id).first<{ f: string | null }>().catch(() => ({ f: 'no-column-yet' }));
    if (!ok?.f) return false;
    // Dmitry 17.11: a partner is paid only after the client's 14-day refund window has passed, never earlier.
    // 28.11: the hold is the longer of our refund window and the buyer's statutory withdrawal period (holdDaysFor), and a
    // sale flagged by the country/sanctions check is never paid out until the owner clears it.
    const pl = await db.prepare(`SELECT p.lead_id, p.created_at, l.country FROM payouts p LEFT JOIN leads l ON l.id = p.lead_id WHERE p.id = ?`).bind(id).first<{ lead_id: number; created_at: string; country: string | null }>().catch(() => null);
    if (!pl) return false;
    const ripe = Date.parse(pl.created_at.replace(' ', 'T') + 'Z') <= Date.now() - holdDaysFor(pl.country) * 864e5;
    if (!ripe) return false;
    if (await (await import('./geo.js')).geoHold(db, pl.lead_id)) return false;
    // 29.11: a row inside an open payout request is paid only through that request (Partner Ledger), never twice.
    const inReq = await db.prepare(`SELECT 1 FROM payouts p JOIN payout_requests r ON r.id = p.request_id WHERE p.id = ? AND r.status IN ('requested','approved','processing')`).bind(id).first().catch(() => null);
    if (inReq) return false;
  }
  await db.prepare(`UPDATE payouts SET status = ?, paid_at = CASE WHEN ? = 'paid' THEN datetime('now') ELSE NULL END WHERE id = ?`).bind(status, status, id).run();
  return true;
}

/** A repeat payment from an existing client (renewal, monthly fee, new order): the closing manager and the referrer
 *  each get the lifetime renewal rate, for as long as the client pays. */
export async function addRenewal(db: DB, leadId: number, amountUsd: number) {
  if (!(amountUsd > 0)) return false;
  const l = await db
    .prepare(
      `SELECT d.closer_id, c.closer AS closer_status, r.partner_id AS referrer_id, rp.plan AS referrer_plan
       FROM leads d LEFT JOIN partners c ON c.id = d.closer_id LEFT JOIN links r ON r.slug = d.ref LEFT JOIN partners rp ON rp.id = r.partner_id
       WHERE d.id = ? AND d.status = 'won'`,
    )
    .bind(leadId)
    .first<{ closer_id: number | null; closer_status: string | null; referrer_id: number | null; referrer_plan: string | null }>();
  if (!l) return false;
  if (await isTestSale(db, leadId)) return false;
  if (l.referrer_id) { const f = await firstReferral(db, leadId); if (f && f.kind === 'client') l.referrer_id = null; }
  const tag = Date.now().toString(36);
  const rows: [number, string][] = [];
  if (l.referrer_id) rows.push([l.referrer_id, `renewal-referral:${tag}`]);
  // Only an active manager keeps the lifetime share; a paused one loses it (the project moves to another manager).
  // Dmitry 29.11: renewals too — only the referring partner; a manager keeps a share only of Vaxo's own lead.
  if (l.closer_id && !l.referrer_id && l.closer_status === 'approved' && !(await viralPartner(db, leadId))) rows.push([l.closer_id, `renewal-manager:${tag}`]);
  for (const [pid, kind] of rows) {
    await db
      .prepare('INSERT INTO payouts (partner_id, lead_id, kind, rate, base_usd, amount_usd) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(pid, leadId, kind, RATES.agencyRenewal, Math.round(amountUsd * NET * 100) / 100, Math.round(amountUsd * NET * RATES.agencyRenewal) / 100)
      .run();
  }
  await markCreem(db, leadId);
  return true;
}

/** The partner behind a friend's invite: the friend came by a client's link, and that client was brought by a partner. */
export async function viralPartner(db: DB, leadId: number): Promise<number | null> {
  try {
    const f = await firstReferral(db, leadId);
    if (!f || f.kind !== 'client') return null;
    const r = await db.prepare('SELECT referrer_client_id AS c FROM referrals WHERE id = ?').bind(f.id).first<{ c: number | null }>();
    if (!r?.c) return null;
    const p = await db.prepare(`SELECT COALESCE(
        (SELECT r2.referrer_partner_id FROM referrals r2 JOIN leads d2 ON d2.id = r2.lead_id WHERE d2.client_id = ?1 AND r2.kind = 'partner' ORDER BY r2.id LIMIT 1),
        (SELECT k.partner_id FROM leads d3 JOIN links k ON k.slug = d3.ref WHERE d3.client_id = ?1 AND d3.ref IS NOT NULL ORDER BY d3.id LIMIT 1)) AS pid`).bind(r.c).first<{ pid: number | null }>();
    return p?.pid ?? null;
  } catch { return null; }
}
