// Creem Affiliate Hub sync (owner master prompt 02.12.2026). Creem has NO affiliate webhooks, so VAXO polls the documented
// API (docs.creem.io, read 02.12.2026):
//   GET /v1/affiliates?page_number&page_size            → { items: Affiliate[], pagination: { next_page } }
//   GET /v1/affiliates/:id/commissions?page_number&page_size&status → { items: Commission[], pagination }
//   Commission = { id, mode, affiliate, amount (cents), currency, status: pending | approved | paid, sale, created_at }
//   Affiliate  = { id, email, status, referral_code, conversions, earnings (cents), currency }
// Off until CREEM_API_KEY is set. The VAXO ledger stays the single source of truth for what a partner EARNED (50/30);
// this table only mirrors what Creem itself CALCULATED and PAID, so nothing is paid twice:
//   VAXO pays a partner only (VAXO accrual − Creem commissions for the same partner) — see ledger netting in
//   audit/VAXO_PARTNER_PROGRAM_ARCHITECTURE.md, switched on only after Creem confirms the hybrid in writing.
// Few requests: the affiliate list is one or two pages; commissions are fetched only for affiliates whose `earnings` or
// `conversions` changed since the last run, or who still have pending/approved commissions (their status can move).
import type { DB } from './partner.js';
import { raise, resolve } from './monitor.js';

type Fetch = typeof fetch;
type Aff = { id: string; email?: string; status?: string; referral_code?: string; conversions?: number; earnings?: number; currency?: string };
type Com = { id: string; mode?: string; affiliate: string; amount: number; currency?: string; status: 'pending' | 'approved' | 'paid' | string; sale?: string | null; created_at?: number | string };

async function ensure(db: DB) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS creem_commissions (id TEXT PRIMARY KEY, affiliate TEXT NOT NULL, partner_id INTEGER, amount_usd REAL NOT NULL,
    currency TEXT, status TEXT NOT NULL, sale TEXT, created TEXT, mode TEXT, first_seen TEXT NOT NULL DEFAULT (datetime('now')), status_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS creem_affiliates (id TEXT PRIMARY KEY, partner_id INTEGER, email TEXT, referral_code TEXT, status TEXT, conversions INTEGER, earnings INTEGER, synced TEXT)`).run();
}

async function pages<T>(f: Fetch, url: (page: number) => string, key: string, max = 20): Promise<T[]> {
  const out: T[] = [];
  for (let p = 1; p <= max; p++) {
    const r = await f(url(p), { headers: { 'x-api-key': key } });
    if (r.status === 429) throw new Error('rate_limited');
    if (!r.ok) throw new Error('http_' + r.status);
    const d = (await r.json()) as { items?: T[]; pagination?: { next_page?: number | null } };
    out.push(...(d.items || []));
    if (!d.pagination?.next_page) break;
  }
  return out;
}

export async function syncCreemAffiliates(db: DB, key: string, opts: { base?: string; fetch?: Fetch } = {}) {
  await ensure(db);
  const base = opts.base || 'https://api.creem.io/v1', f = opts.fetch || fetch;
  const affs = await pages<Aff>(f, (p) => `${base}/affiliates?page_number=${p}&page_size=50`, key);
  let fetched = 0, added = 0, moved = 0;
  for (const a of affs) {
    const prev = await db.prepare('SELECT conversions, earnings FROM creem_affiliates WHERE id = ?').bind(a.id).first<{ conversions: number; earnings: number }>();
    // map to a VAXO partner by the same e-mail (the partner joins Creem's portal with the e-mail of their VAXO account)
    const pid = a.email ? (await db.prepare('SELECT id FROM partners WHERE LOWER(email) = LOWER(?)').bind(a.email).first<{ id: number }>().catch(() => null))?.id ?? null : null;
    await db.prepare(`INSERT INTO creem_affiliates (id, partner_id, email, referral_code, status, conversions, earnings, synced) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT (id) DO UPDATE SET partner_id = excluded.partner_id, email = excluded.email, referral_code = excluded.referral_code, status = excluded.status, conversions = excluded.conversions, earnings = excluded.earnings, synced = excluded.synced`)
      .bind(a.id, pid, a.email ?? null, a.referral_code ?? null, a.status ?? null, a.conversions ?? 0, a.earnings ?? 0).run();
    const open = await db.prepare(`SELECT COUNT(*) AS n FROM creem_commissions WHERE affiliate = ? AND status IN ('pending', 'approved')`).bind(a.id).first<{ n: number }>();
    const changed = !prev || prev.conversions !== (a.conversions ?? 0) || prev.earnings !== (a.earnings ?? 0) || (open?.n ?? 0) > 0;
    if (!changed) continue;
    const coms = await pages<Com>(f, (p) => `${base}/affiliates/${encodeURIComponent(a.id)}/commissions?page_number=${p}&page_size=50`, key);
    fetched++;
    for (const c of coms) {
      const usd = Math.round(Number(c.amount) || 0) / 100;
      const r = await db.prepare(`INSERT INTO creem_commissions (id, affiliate, partner_id, amount_usd, currency, status, sale, created, mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET status = excluded.status, amount_usd = excluded.amount_usd, partner_id = excluded.partner_id,
          status_at = CASE WHEN creem_commissions.status != excluded.status THEN datetime('now') ELSE creem_commissions.status_at END`)
        .bind(c.id, c.affiliate || a.id, pid, usd, (c.currency || 'USD').toUpperCase(), String(c.status), c.sale ?? null, c.created_at != null ? String(c.created_at) : null, c.mode ?? null).run() as { meta?: { changes?: number } };
      if (r?.meta?.changes) added++;
    }
    moved += coms.length;
  }
  // A sale we refunded or lost in a chargeback must not keep a live Creem commission: Creem does not document reversals,
  // so this is checked, not assumed (owner brief §4.4).
  const stale = (await db.prepare(`SELECT c.id, c.amount_usd, c.status FROM creem_commissions c JOIN pay_events e ON e.provider = 'creem' AND e.type IN ('refund.created', 'dispute.created') AND e.ref = c.sale
    WHERE c.status IN ('pending', 'approved', 'paid')`).all<{ id: string; amount_usd: number; status: string }>().catch(() => ({ results: [] as { id: string; amount_usd: number; status: string }[] }))).results || [];
  if (stale.length) await raise(db, 'creem_commission_after_refund', 'warn', `Creem keeps ${stale.length} affiliate commission(s) on refunded or disputed sales ($${stale.reduce((s, x) => s + x.amount_usd, 0).toFixed(2)})`, 'Ask Creem support to reverse them; VAXO does not pay its own part for these sales', 'creem');
  else await resolve(db, 'creem_commission_after_refund');
  const unmapped = await db.prepare(`SELECT COUNT(*) AS n FROM creem_affiliates WHERE partner_id IS NULL`).first<{ n: number }>();
  if ((unmapped?.n ?? 0) > 0) await raise(db, 'creem_affiliate_unmapped', 'info', `${unmapped!.n} Creem affiliate(s) have no VAXO partner with the same e-mail`, 'The partner must join Creem with the e-mail of their VAXO account', 'creem');
  else await resolve(db, 'creem_affiliate_unmapped');
  return { affiliates: affs.length, fetched, commissions: moved, changed: added, staleAfterRefund: stale.length };
}

/** What Creem calculated and paid per VAXO partner (for netting and for the partner's cabinet). */
export async function creemTotals(db: DB, partnerId: number) {
  await ensure(db);
  const r = await db.prepare(`SELECT COALESCE(SUM(amount_usd), 0) AS total, COALESCE(SUM(CASE WHEN status = 'paid' THEN amount_usd END), 0) AS paid,
    COALESCE(SUM(CASE WHEN status = 'approved' THEN amount_usd END), 0) AS available, COALESCE(SUM(CASE WHEN status = 'pending' THEN amount_usd END), 0) AS pending
    FROM creem_commissions WHERE partner_id = ? AND COALESCE(mode, 'prod') != 'test'`).bind(partnerId).first<{ total: number; paid: number; available: number; pending: number }>();
  return r ?? { total: 0, paid: 0, available: 0, pending: 0 };
}
