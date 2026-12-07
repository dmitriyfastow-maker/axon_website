// Coupons (Dmitry, 07.12.2026): every bonus in the ecosystem is a coupon the person sees in advance, keeps, and turns on
// when they want, like Claude's "reset" gifts. One set of rules for plans, clips and gifts; the money math is in
// audit/video-06-12/COUPONS.md.
//
//  • loyal20 — «+20% к объёму»: one coupon for every paid month from the 3rd (the paid months add up across breaks: three
//    payments in total are enough). Turned on, it adds 20% of the current plan's monthly volume until the end of the
//    current paid period. One per period. Kept 12 months. It is funded by a renewal: a partner gets 30% there, not 50%, so
//    with the whole volume used a renewal still keeps ~10–15% (Lite $8 ~10%).
//  • clip20 — «−20% на ролик»: one for a person who came by an invite link. Turned on, it takes 20% off the next clip.
//  • Loyal customers (3+ paid months) get every clip 10% cheaper without a coupon. Discounts do not add up: the larger one
//    counts. Bonus money (5% cashback of every payment) pays up to 20% of a clip on top.
import type { DB } from './partner.js';
import { MONTH_CAPS } from './allowance.js';

export const LOYAL = { from: 3, pct: 20, keepMonths: 12 };
export const CLIP_LOYAL_PCT = 10;
export const CLIP_INVITE_PCT = 20;
export const BONUS_MAX_SHARE = 0.2;

export type Coupon = { id: number; kind: 'loyal20' | 'clip20'; seq: number; at: string; expires: string; status: 'new' | 'armed' | 'used' | 'expired'; used_at: string | null; win: string | null; units: number };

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
  const invited = await db.prepare(`SELECT 1 AS x FROM referrals r JOIN leads d ON d.id = r.lead_id WHERE d.client_id = ? AND r.status NOT IN ('rejected', 'cancelled') LIMIT 1`).bind(clientId).first().catch(() => null);
  if (invited) await db.prepare(`INSERT OR IGNORE INTO coupons (client_id, kind, seq, expires) VALUES (?, 'clip20', 1, ?)`).bind(clientId, exp).run();
  await db.prepare(`UPDATE coupons SET status = 'expired' WHERE client_id = ? AND status IN ('new', 'armed') AND expires < datetime('now')`).bind(clientId).run();
  return { months };
}

export async function listCoupons(db: DB, clientId: number) {
  const { months } = await syncCoupons(db, clientId);
  const rows = (await db.prepare(`SELECT id, kind, seq, at, expires, status, used_at, win, units FROM coupons WHERE client_id = ? ORDER BY CASE status WHEN 'armed' THEN 0 WHEN 'new' THEN 1 ELSE 2 END, id DESC LIMIT 40`).bind(clientId).all<Coupon>()).results || [];
  return { months, loyalFrom: LOYAL.from, toNext: Math.max(0, LOYAL.from - months), coupons: rows.map(({ units: _u, win: _w, ...c }) => c) };
}

/** Extra volume units from a loyal20 coupon turned on in this paid period. */
export async function couponUnits(db: DB, clientId: number, winStart: string): Promise<number> {
  await ensureCoupons(db);
  return (await db.prepare(`SELECT COALESCE(SUM(units), 0) AS n FROM coupons WHERE client_id = ? AND kind = 'loyal20' AND status = 'used' AND win = ?`).bind(clientId, winStart).first<{ n: number }>().catch(() => null))?.n ?? 0;
}

export type Activate = { ok: true; kind: string; until?: string } | { ok: false; error: 'not_found' | 'used' | 'no_plan' | 'one_per_period' | 'expired_period' };

/** Turn a coupon on. loyal20 needs a paid plan with a running paid period; clip20 waits for the next clip. */
export async function activateCoupon(db: DB, clientId: number, couponId: number, plan: string, win: { start: string; end: string; expired: boolean } | null | undefined, base: number): Promise<Activate> {
  await syncCoupons(db, clientId);
  const c = await db.prepare(`SELECT id, kind, status FROM coupons WHERE id = ? AND client_id = ?`).bind(couponId, clientId).first<{ id: number; kind: string; status: string }>();
  if (!c) return { ok: false, error: 'not_found' };
  if (c.status !== 'new') return { ok: false, error: 'used' };
  if (c.kind === 'clip20') {
    if (await db.prepare(`SELECT 1 AS x FROM coupons WHERE client_id = ? AND kind = 'clip20' AND status = 'armed'`).bind(clientId).first()) return { ok: false, error: 'one_per_period' };
    await db.prepare(`UPDATE coupons SET status = 'armed' WHERE id = ?`).bind(c.id).run();
    return { ok: true, kind: c.kind };
  }
  if (plan === 'start' || !MONTH_CAPS[plan]) return { ok: false, error: 'no_plan' };
  if (!win || win.expired) return { ok: false, error: 'expired_period' };
  if (await couponUnits(db, clientId, win.start)) return { ok: false, error: 'one_per_period' };
  const units = Math.round((base > 0 ? base : MONTH_CAPS[plan]) * LOYAL.pct / 100);
  await db.prepare(`UPDATE coupons SET status = 'used', used_at = datetime('now'), win = ?, units = ? WHERE id = ? AND status = 'new'`).bind(win.start, units, c.id).run();
  return { ok: true, kind: c.kind, until: win.end };
}

export type ClipDeal = { list: number; price: number; pct: number; why: 'loyal' | 'coupon' | null; bonus: number; coupon: number | null };

/** The price of one clip for this person: the larger discount (loyal −10% or a turned-on −20% coupon), then bonus money
 *  for up to 20% of what is left. Never below the cost floor. */
export function clipDeal(list: number, o: { months: number; armed: number | null; bonusBalance: number }): ClipDeal {
  const loyal = o.months >= LOYAL.from ? CLIP_LOYAL_PCT : 0, cp = o.armed ? CLIP_INVITE_PCT : 0;
  const pct = Math.max(loyal, cp), why = pct === 0 ? null : cp >= loyal ? 'coupon' : 'loyal';
  const after = Math.round(list * (1 - pct / 100) * 100) / 100;
  const bonus = Math.max(0, Math.min(Math.floor(o.bonusBalance * 100) / 100, Math.floor(after * BONUS_MAX_SHARE * 100) / 100));
  return { list, price: Math.round((after - bonus) * 100) / 100, pct, why, bonus, coupon: why === 'coupon' ? o.armed : null };
}

export async function clipDealFor(db: DB, clientId: number, list: number): Promise<ClipDeal> {
  const { months } = await syncCoupons(db, clientId);
  const armed = (await db.prepare(`SELECT id FROM coupons WHERE client_id = ? AND kind = 'clip20' AND status = 'armed' LIMIT 1`).bind(clientId).first<{ id: number }>().catch(() => null))?.id ?? null;
  const leadIds = ((await db.prepare('SELECT id FROM leads WHERE client_id = ?').bind(clientId).all<{ id: number }>().catch(() => ({ results: [] as { id: number }[] }))).results || []).map((r) => r.id);
  const { bonusBalance } = await import('./cabinet.js');
  return clipDeal(list, { months, armed, bonusBalance: await bonusBalance(db, clientId, leadIds).catch(() => 0) });
}

/** Book the deal on a clip order: the coupon is used, the bonus money is taken (given back by `undoClipDeal`). */
export async function bookClipDeal(db: DB, clientId: number, videoId: string, d: ClipDeal) {
  if (d.coupon) await db.prepare(`UPDATE coupons SET status = 'used', used_at = datetime('now'), win = ? WHERE id = ? AND status = 'armed'`).bind('clip:' + videoId, d.coupon).run();
  if (d.bonus > 0) await db.prepare(`INSERT INTO bonuses (client_id, lead_id, kind, amount_usd, note) VALUES (?, NULL, 'spent', ?, ?)`).bind(clientId, -d.bonus, 'clip:' + videoId).run();
}

/** A clip that was not made (or not paid) gives its coupon and bonus money back. */
export async function undoClipDeal(db: DB, videoId: string) {
  await ensureCoupons(db);
  await db.prepare(`UPDATE coupons SET status = 'armed', used_at = NULL, win = NULL WHERE win = ? AND kind = 'clip20'`).bind('clip:' + videoId).run();
  await db.prepare(`DELETE FROM bonuses WHERE kind = 'spent' AND note = ?`).bind('clip:' + videoId).run();
}
