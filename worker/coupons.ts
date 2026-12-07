// Coupons (Dmitry, 07.12.2026): every bonus is a coupon the person sees in advance, keeps, and turns on when they want,
// like Claude's gifts. v2 (07.12 evening, Dmitry: «всё входит в тариф, ролики тоже — тратят объём; купоны за задания,
// чтобы мотивировало и мы с партнёрами зарабатывали»). Each coupon is paid for by money that already came in:
//
//  • loyal20 — «+20% к объёму»: one for every paid month from the 3rd (paid months add up across breaks). Turned on, +20% of
//    the plan's monthly volume until the end of the current paid period, one per period, kept 12 months. Funded by a
//    renewal (a partner gets 30% there, not 50%): with the whole volume used a renewal still keeps ~8–13%.
//  • friend — «Друг оплатил»: one for every friend who came by the person's invite link and whose first payment stayed 14
//    days (referrals.ts: anti-fraud, no self-referral, refunds cancel it; at most 12 a year). On a paid plan: +30% of the
//    monthly volume for the current paid period, never more AI than 25% of the friend's payment. On the Free plan: one
//    clip (8 s with sound) free. The friend's payment carries no partner commission (a client link), so it keeps ≥ 26%.
//  • A clip itself is part of every paid plan: it spends the plan volume at its real cost (videoflow.ts).
import type { DB } from './partner.js';
import { MONTH_CAPS } from './allowance.js';
import { PLAN_PRICES } from './referrals.js';

export const LOYAL = { from: 3, pct: 20, keepMonths: 12 };
export const FRIEND = { pct: 30, maxShareOfFriend: 0.25 };

export type Coupon = { id: number; kind: 'loyal20' | 'friend' | 'clip20'; seq: number; at: string; expires: string; status: 'new' | 'armed' | 'used' | 'expired'; used_at: string | null; win: string | null; units: number; ref: string | null };

export async function ensureCoupons(db: DB) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS coupons (id INTEGER PRIMARY KEY AUTOINCREMENT, client_id INTEGER NOT NULL, kind TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 1,
    at TEXT NOT NULL DEFAULT (datetime('now')), expires TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', used_at TEXT, win TEXT, units INTEGER NOT NULL DEFAULT 0, ref TEXT,
    UNIQUE (client_id, kind, seq))`).run();
}

/** Paid subscription months, summed over every paid plan invoice: a 3/6/12-month prepayment counts the months that have
 *  started. $0 invoices count only for the owner's internal test accounts. */
export async function paidMonths(db: DB, clientId: number, now = new Date()): Promise<number> {
  const rows = (await db.prepare(`SELECT i.description AS d, i.amount AS a, COALESCE(i.paid_at, i.at) AS at FROM invoices i JOIN leads l ON l.id = i.lead_id WHERE l.client_id = ? AND i.status = 'paid' AND i.description LIKE 'Vaxo %subscription%'`).bind(clientId).all<{ d: string; a: number; at: string }>().catch(() => ({ results: [] as { d: string; a: number; at: string }[] }))).results || [];
  const internal = rows.some((r) => !(r.a > 0)) && String((await db.prepare(`SELECT value FROM settings WHERE key = 'internal_client_ids'`).first<{ value: string }>().catch(() => null))?.value || '').split(',').map((x) => x.trim()).includes(String(clientId));
  let n = 0;
  for (const r of rows) {
    if (!(r.a > 0) && !internal) continue;
    if (/consent check|not to be paid/i.test(r.d)) continue;
    const months = Math.max(1, Math.min(12, Number(r.d.match(/(\d+) months from/)?.[1]) || 1));
    const paid = Date.parse(String(r.at).replace(' ', 'T') + (String(r.at).includes('Z') ? '' : 'Z'));
    const started = Number.isFinite(paid) ? Math.floor((now.getTime() - paid) / (30.44 * 864e5)) + 1 : 1;
    n += Math.max(1, Math.min(months, started));
  }
  return n;
}

const addM = (d: Date, m: number) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + m); return x; };
const sql = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

/** Give out the coupons the person has earned and mark old ones expired. Idempotent (UNIQUE client+kind+seq). */
export async function syncCoupons(db: DB, clientId: number): Promise<{ months: number }> {
  await ensureCoupons(db);
  const months = await paidMonths(db, clientId);
  const exp = sql(addM(new Date(), LOYAL.keepMonths));
  for (let s = 1; s <= months - LOYAL.from + 1; s++) await db.prepare(`INSERT OR IGNORE INTO coupons (client_id, kind, seq, expires) VALUES (?, 'loyal20', ?, ?)`).bind(clientId, s, exp).run();
  // A refunded or cancelled payment takes back the coupons it brought (the newest unused ones).
  await db.prepare(`UPDATE coupons SET status = 'expired' WHERE client_id = ? AND kind = 'loyal20' AND status = 'new' AND seq > ?`).bind(clientId, Math.max(0, months - LOYAL.from + 1)).run();
  // A friend whose first payment stayed 14 days (status credited/applied) brings one coupon; a refund later takes it back.
  const fr = (await db.prepare(`SELECT id, plan, status FROM referrals WHERE referrer_client_id = ?`).bind(clientId).all<{ id: number; plan: string | null; status: string }>().catch(() => ({ results: [] as { id: number; plan: string | null; status: string }[] }))).results || [];
  for (const f of fr) {
    if (f.status === 'credited' || f.status === 'applied') await db.prepare(`INSERT OR IGNORE INTO coupons (client_id, kind, seq, expires, ref) VALUES (?, 'friend', ?, ?, ?)`).bind(clientId, f.id, exp, f.plan || '').run();
    else if (f.status === 'cancelled') await db.prepare(`UPDATE coupons SET status = 'expired' WHERE client_id = ? AND kind = 'friend' AND seq = ? AND status IN ('new', 'armed')`).bind(clientId, f.id).run();
  }
  // v1 «−20% on a clip» coupons: clips are part of the plan now, so the discount has nothing to apply to.
  await db.prepare(`UPDATE coupons SET status = 'expired' WHERE client_id = ? AND kind = 'clip20' AND status IN ('new', 'armed')`).bind(clientId).run();
  await db.prepare(`UPDATE coupons SET status = 'expired' WHERE client_id = ? AND status IN ('new', 'armed') AND expires < datetime('now')`).bind(clientId).run();
  return { months };
}

export async function listCoupons(db: DB, clientId: number) {
  const { months } = await syncCoupons(db, clientId);
  const rows = (await db.prepare(`SELECT id, kind, seq, at, expires, status, used_at, win, units, ref FROM coupons WHERE client_id = ? AND kind != 'clip20' ORDER BY CASE status WHEN 'armed' THEN 0 WHEN 'new' THEN 1 ELSE 2 END, id DESC LIMIT 40`).bind(clientId).all<Coupon>()).results || [];
  return { months, loyalFrom: LOYAL.from, toNext: Math.max(0, LOYAL.from - months), coupons: rows.map(({ units: _u, win: _w, ref: _r, ...c }) => c) };
}

/** Extra volume units from a loyal20 coupon turned on in this paid period. */
export async function couponUnits(db: DB, clientId: number, winStart: string): Promise<number> {
  await ensureCoupons(db);
  return (await db.prepare(`SELECT COALESCE(SUM(units), 0) AS n FROM coupons WHERE client_id = ? AND kind IN ('loyal20', 'friend') AND status = 'used' AND win = ?`).bind(clientId, winStart).first<{ n: number }>().catch(() => null))?.n ?? 0;
}

export type Activate = { ok: true; kind: string; until?: string } | { ok: false; error: 'not_found' | 'used' | 'no_plan' | 'one_per_period' | 'expired_period' };

/** Turn a coupon on. loyal20 needs a paid plan with a running paid period (one per period). friend: on a paid plan +30%
 *  volume for this period (several friends' coupons may stack); on the Free plan it waits as one free clip. */
export async function activateCoupon(db: DB, clientId: number, couponId: number, plan: string, win: { start: string; end: string; expired: boolean } | null | undefined, base: number): Promise<Activate> {
  await syncCoupons(db, clientId);
  const c = await db.prepare(`SELECT id, kind, status, ref FROM coupons WHERE id = ? AND client_id = ?`).bind(couponId, clientId).first<{ id: number; kind: string; status: string; ref: string | null }>();
  if (!c) return { ok: false, error: 'not_found' };
  if (c.status !== 'new') return { ok: false, error: 'used' };
  const paid = plan !== 'start' && !!MONTH_CAPS[plan];
  if (c.kind === 'friend' && !paid) {
    await db.prepare(`UPDATE coupons SET status = 'armed' WHERE id = ?`).bind(c.id).run();
    return { ok: true, kind: 'clip' };
  }
  if (!paid) return { ok: false, error: 'no_plan' };
  if (!win || win.expired) return { ok: false, error: 'expired_period' };
  const b = base > 0 ? base : MONTH_CAPS[plan];
  let units: number;
  if (c.kind === 'friend') {
    const friendUsd = PLAN_PRICES[c.ref || ''] || 0;
    units = Math.round(Math.min(b * FRIEND.pct / 100, friendUsd > 0 ? friendUsd * FRIEND.maxShareOfFriend * 100 : b * FRIEND.pct / 100));
  } else {
    if (await db.prepare(`SELECT 1 AS x FROM coupons WHERE client_id = ? AND kind = 'loyal20' AND status = 'used' AND win = ?`).bind(clientId, win.start).first()) return { ok: false, error: 'one_per_period' };
    units = Math.round(b * LOYAL.pct / 100);
  }
  await db.prepare(`UPDATE coupons SET status = 'used', used_at = datetime('now'), win = ?, units = ? WHERE id = ? AND status = 'new'`).bind(win.start, units, c.id).run();
  return { ok: true, kind: c.kind, until: win.end };
}

/** A free clip waiting (a friend coupon turned on while on the Free plan): its id, or null. */
export async function armedClip(db: DB, clientId: number): Promise<number | null> {
  await ensureCoupons(db);
  return (await db.prepare(`SELECT id FROM coupons WHERE client_id = ? AND kind = 'friend' AND status = 'armed' ORDER BY id LIMIT 1`).bind(clientId).first<{ id: number }>().catch(() => null))?.id ?? null;
}
export const useClipCoupon = (db: DB, couponId: number, videoId: string) => db.prepare(`UPDATE coupons SET status = 'used', used_at = datetime('now'), win = ? WHERE id = ? AND status = 'armed'`).bind('clip:' + videoId, couponId).run();
/** A clip that was not made gives its coupon back. */
export async function undoClipCoupon(db: DB, videoId: string) {
  await ensureCoupons(db);
  await db.prepare(`UPDATE coupons SET status = 'armed', used_at = NULL, win = NULL WHERE win = ? AND kind = 'friend'`).bind('clip:' + videoId).run();
}
