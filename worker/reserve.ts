// VAXO AI Reserve Management (owner, 30.11.2026).
//
// Every client has their own AI limit (≤ 40% of what they really paid for the period, gate.ts + allowance.ts). What they do
// not use burns at the end of their paid period. Nothing is moved between people. The saving is on OUR side: VAXO buys AI
// credit only for what will really be spent, so a burnt limit simply means a smaller next top-up.
//
// Four things are kept apart, so the same dollar is never counted twice:
//   cash        — money received from clients (payments) — it is VAXO's money from the moment it is paid;
//   AI spent    — real cost of calls (ledger, status charged), by provider;
//   provider balance — prepaid AI credit that VAXO already bought (an asset that can expire, NOT cash; it is not
//                 refundable). Only a balance someone READ in the provider's console counts as confirmed; everything after
//                 that reading is an estimate (confirmed − our own ledger + top-ups we recorded);
//   client limits — open personal limits of the periods running now: a promise of capacity, NOT money. The top-up plan
//                 covers what is likely to be spent (recent burn × horizon), never the full 40% of everyone.
// Postpaid providers (Cloudflare Workers AI) have no balance: they bill what was used, so nothing to plan.
import type { DB } from './partner.js';
import { month, poolState } from './gate.js';

export type Billing = 'prepaid' | 'postpaid';
/** Checked 30.11.2026 (sources in audit/VAXO_AI_RESERVE_MANAGEMENT.md). minTopup / expiry for Anthropic: as the Console
 *  shows it for this organisation — re-check there; the code never treats these numbers as a balance. */
export const PROVIDERS: Record<string, { name: string; billing: Billing; expiryDays: number; minTopup: number }> = {
  anthropic: { name: 'Anthropic (Claude API)', billing: 'prepaid', expiryDays: 365, minTopup: 5 },
  gemini: { name: 'Google Gemini API', billing: 'prepaid', expiryDays: 365, minTopup: 10 },
  workers_ai: { name: 'Cloudflare Workers AI', billing: 'postpaid', expiryDays: 0, minTopup: 0 },
};
export const HORIZON_DAYS = 14; // a top-up should cover about two weeks of real spending
export const SAFETY = 1.3;      // spending may grow; 30% on top of the recent pace
export const BUFFER_USD = 10;   // never let a prepaid balance fall to zero: at zero every call fails (HTTP 402 / no credit)

const ready = new WeakSet<object>();
async function ensure(db: DB) {
  if (ready.has(db as object)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS ai_balance (provider TEXT PRIMARY KEY, usd REAL NOT NULL, at TEXT NOT NULL, expires TEXT, source TEXT NOT NULL DEFAULT 'console', note TEXT)`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS ai_topup (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), provider TEXT NOT NULL, usd REAL NOT NULL, expires TEXT, note TEXT)`).run();
  ready.add(db as object);
}

export type Plan = { mode: 'postpaid' | 'unconfirmed' | 'ok' | 'topup'; available: number | null; daysLeft: number | null; topup: number; expiryRisk: boolean; why: string };

/** Pure: how much to buy now. Never counts a virtual balance as real: without a confirmed reading there is no number. */
export function planTopup(o: { billing: Billing; confirmed: number | null; spentSince: number; topupsSince: number; held: number; burnDay: number; openLimits: number; minTopup: number; expiryDays: number; horizon?: number; buffer?: number }): Plan {
  if (o.billing === 'postpaid') return { mode: 'postpaid', available: null, daysLeft: null, topup: 0, expiryRisk: false, why: 'billed after use, nothing to prepay' };
  if (o.confirmed === null) return { mode: 'unconfirmed', available: null, daysLeft: null, topup: 0, expiryRisk: false, why: 'no confirmed balance: read it in the provider console and enter it' };
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const available = o.confirmed + o.topupsSince - o.spentSince - o.held;
  // likely spending until the next check, never more than the limits people can still use (a burnt limit costs nothing)
  const likely = Math.min(o.burnDay * (o.horizon ?? HORIZON_DAYS) * SAFETY, Math.max(0, o.openLimits));
  const need = likely + (o.buffer ?? BUFFER_USD);
  let topup = Math.max(0, need - available);
  if (topup > 0) topup = Math.ceil(Math.max(topup, o.minTopup) / 5) * 5;
  // credit expires (12 months): a balance far above a year of real spending would burn on OUR side
  const expiryRisk = o.burnDay > 0 && o.expiryDays > 0 && available + topup > o.burnDay * o.expiryDays + (o.buffer ?? BUFFER_USD);
  return {
    mode: topup > 0 ? 'topup' : 'ok', available: r2(available), daysLeft: o.burnDay > 0 ? Math.floor(Math.max(0, available) / o.burnDay) : null, topup, expiryRisk,
    why: topup > 0 ? `balance ${r2(available)} < likely ${r2(likely)} + buffer` : `balance covers ~${HORIZON_DAYS} days of spending with the buffer`,
  };
}

/** The owner's reading of a provider balance (Console → Billing / AI Studio → Billing). */
export async function confirmBalance(db: DB, provider: string, usd: number, expires?: string | null, note?: string) {
  await ensure(db);
  if (!PROVIDERS[provider] || !(usd >= 0)) throw new Error('bad');
  await db.prepare(`INSERT INTO ai_balance (provider, usd, at, expires, note) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?, ?) ON CONFLICT (provider) DO UPDATE SET usd = excluded.usd, at = excluded.at, expires = excluded.expires, note = excluded.note`).bind(provider, usd, expires ?? null, note?.slice(0, 200) ?? null).run();
}
/** A real purchase of credit (made by the owner in the provider console; never by this code). */
export async function recordTopup(db: DB, provider: string, usd: number, note?: string) {
  await ensure(db);
  if (!PROVIDERS[provider] || !(usd > 0)) throw new Error('bad');
  const exp = PROVIDERS[provider].expiryDays ? new Date(Date.now() + PROVIDERS[provider].expiryDays * 864e5).toISOString() : null;
  await db.prepare('INSERT INTO ai_topup (provider, usd, expires, note) VALUES (?, ?, ?, ?)').bind(provider, usd, exp, note?.slice(0, 200) ?? null).run();
}

const iso2sql = (s: string) => s.slice(0, 19).replace('T', ' ');

export async function reserveReport(db: DB, now = new Date()) {
  await ensure(db);
  const st = await poolState(db); // also creates ledger/allot
  const m = month(now);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  // burnt this month: limits of periods that ended this month minus what was used in them
  const burnt = (await db.prepare(`WITH sp AS (SELECT client_id, COALESCE(per, month) AS per, SUM(usd) AS u FROM ledger WHERE payer = 'user' AND status = 'charged' GROUP BY client_id, COALESCE(per, month))
    SELECT COALESCE(SUM(MAX(0, a.g - COALESCE(sp.u, 0))), 0) AS b FROM allot a LEFT JOIN sp ON sp.client_id = a.client_id AND sp.per = a.month
    WHERE a.end IS NOT NULL AND a.end <= ? AND substr(a.end, 1, 7) = ?`).bind(now.toISOString(), m).first<{ b: number }>().catch(() => null))?.b ?? 0;
  const rate = (await db.prepare(`SELECT rate FROM payments WHERE currency = 'USD' ORDER BY id DESC LIMIT 1`).first<{ rate: number }>().catch(() => null))?.rate || 41.5;
  const cash = (await db.prepare(`SELECT COALESCE(SUM(CASE WHEN currency = 'USD' THEN amount ELSE amount_uah / ? END), 0) AS c FROM payments WHERE status = 'ok' AND substr(at, 1, 7) = ?`).bind(rate, m).first<{ c: number }>().catch(() => null))?.c ?? 0;
  const providers = [];
  for (const [id, p] of Object.entries(PROVIDERS)) {
    const bal = await db.prepare('SELECT usd, at, expires, note FROM ai_balance WHERE provider = ?').bind(id).first<{ usd: number; at: string; expires: string | null; note: string | null }>();
    const since = bal ? iso2sql(bal.at) : '0000';
    const spentSince = (await db.prepare(`SELECT COALESCE(SUM(usd), 0) AS s FROM ledger WHERE provider = ? AND status = 'charged' AND at >= ?`).bind(id, since).first<{ s: number }>())?.s ?? 0;
    const held = (await db.prepare(`SELECT COALESCE(SUM(est), 0) AS s FROM ledger WHERE provider = ? AND status = 'held'`).bind(id).first<{ s: number }>())?.s ?? 0;
    const topupsSince = (await db.prepare('SELECT COALESCE(SUM(usd), 0) AS s FROM ai_topup WHERE provider = ? AND at >= ?').bind(id, bal?.at ?? '0000').first<{ s: number }>())?.s ?? 0;
    const week = (await db.prepare(`SELECT COALESCE(SUM(usd), 0) AS s FROM ledger WHERE provider = ? AND status = 'charged' AND at >= datetime('now', '-7 days')`).bind(id).first<{ s: number }>())?.s ?? 0;
    const spentMonth = (await db.prepare(`SELECT COALESCE(SUM(usd), 0) AS s FROM ledger WHERE provider = ? AND status = 'charged' AND month = ?`).bind(id, m).first<{ s: number }>())?.s ?? 0;
    const plan = planTopup({ billing: p.billing, confirmed: bal ? bal.usd : null, spentSince, topupsSince, held, burnDay: week / 7, openLimits: st.openLimits, minTopup: p.minTopup, expiryDays: p.expiryDays });
    providers.push({ id, name: p.name, billing: p.billing, confirmed: bal ? { usd: bal.usd, at: bal.at, expires: bal.expires, note: bal.note } : null, estimated: plan.available, spentSinceReading: r2(spentSince), topupsSinceReading: r2(topupsSince), held: r2(held), spentMonth: r2(spentMonth), burnPerDay: r2(week / 7), plan });
  }
  return {
    month: m,
    cashReceived: r2(cash),                       // money of clients this month (approx. USD)
    aiSpentMonth: r2(st.spentUser + st.spentPlatform),
    aiSpentByClients: r2(st.spentUser), aiSpentByPlatform: r2(st.spentPlatform),
    held: r2(st.held),                            // reservations of calls running right now
    openClientLimits: r2(st.openLimits),          // capacity still promised in running periods (not money)
    activeLimits: r2(st.limits), activePeriods: st.subs,
    burntThisMonth: r2(burnt),                    // limits that ended unused this month: AI we will never have to buy
    providers,
    topupTotal: providers.reduce((a, p) => a + p.plan.topup, 0),
  };
}

/** Daily owner alert (cron): only when a confirmed prepaid balance needs a top-up or is unconfirmed while money is spent. */
export async function reserveAlert(db: DB, notify: (t: string) => Promise<void>, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const seen = await db.prepare(`SELECT value FROM settings WHERE key = 'reserve_alert_day'`).first<{ value: string }>().catch(() => null);
  if (seen?.value === day) return null;
  const r = await reserveReport(db, now);
  const lines = r.providers.filter((p) => p.plan.mode === 'topup' || (p.plan.mode === 'unconfirmed' && p.spentMonth > 1))
    .map((p) => p.plan.mode === 'topup' ? `• ${p.name}: пополнить на $${p.plan.topup} (по оценке осталось $${p.plan.available}, ~${p.plan.daysLeft ?? '—'} дн.)` : `• ${p.name}: в этом месяце потрачено $${p.spentMonth}, баланс не сверен — внесите остаток из консоли`);
  if (!lines.length) return null;
  await db.prepare(`INSERT INTO settings (key, value) VALUES ('reserve_alert_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(day).run().catch(() => {});
  await notify(`💳 ИИ-резерв VAXO\n${lines.join('\n')}\nПодробно: Штаб → /api/admin/reserve`);
  return lines.length;
}
